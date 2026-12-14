import test from "node:test"
import assert from "node:assert/strict"
import { PGlite } from "@electric-sql/pglite"
import { readFileSync } from "node:fs"
import references from "./.generated/references.json" with { type: "json" }
import { respond } from "./hosted.mjs"
import { shared } from "./shared.mjs"
import { replay } from "./replay.mjs"
import { community } from "./community.mjs"
import { Readable } from "node:stream"

function localPilot(store) {
  let cookie = ""
  const host = "127.0.0.1:5190"
  return async (action, body) => {
    const req = Object.assign(
      Readable.from(body ? [JSON.stringify(body)] : []),
      {
        method: body ? "POST" : "GET",
        url: "/community/" + action,
        headers: {
          cookie,
          host,
          origin: "http://" + host,
          "content-type": "application/json",
        },
        socket: {
          localPort: 5190,
          localAddress: "127.0.0.1",
          remoteAddress: "127.0.0.1",
        },
      },
    )
    return community(
      req,
      {
        setHeader(name, value) {
          if (name === "Set-Cookie") cookie = value.split(";")[0]
        },
      },
      (data) => data,
      (url, options) =>
        shared(
          store,
          new Request(url, options),
          new URL(url).pathname.slice(5),
          references,
          "127.0.0.1",
        ),
    )
  }
}
test("atomic shared store retries collisions and never returns pilot credentials", async () => {
  let state = null,
    version = 0
  const store = {
    async getWithMetadata() {
      return state
        ? { etag: String(version), data: structuredClone(state) }
        : null
    },
    async setJSON(key, data, opts) {
      if (state ? opts.onlyIfMatch !== String(version) : !opts.onlyIfNew)
        return { modified: false }
      state = structuredClone(data)
      version++
      return { modified: true }
    },
  }
  function client() {
    let cookie = ""
    return async (action, data) => {
      const request = new Request("https://listener.test/api/" + action, {
        method: data ? "POST" : "GET",
        body: JSON.stringify(data),
        headers: {
          "Content-Type": "application/json",
          cookie,
          origin: "https://listener.test",
        },
      })
      const res = await shared(store, request, action, references, "127.0.0.1")
      cookie = res.headers.get("set-cookie")?.split(";")[0] || cookie
      return res.json()
    }
  }
  const a = client(),
    b = client()
  await a("account", {
    name: "Observer",
    register: true,
    password: "test-only-secret",
  })
  await b("pilot", {})
  const claim = (c) => c("claim", { id: 262, probe: "Glider" })
  const pair = await Promise.all([claim(a), claim(b)])
  assert.equal(pair.filter((r) => r.id === 262).length, 1)
  const winner = pair[0].error ? b : a,
    other = pair[0].error ? a : b
  assert.ok((await winner("submit", { id: 262, result: {} })).error)
  const record = { id: 262, result: references[262].measurement }
  assert.equal((await winner("submit", record)).points, 10)
  assert.equal(
    (await other("claim", { probe: "Probe", next: true, verify: true })).id,
    262,
  )
  assert.equal((await other("submit", record)).points, 25)
  const data = await b("state")
  assert.equal(data.active.length, 0)
  assert.doesNotMatch(JSON.stringify(data), /password|hash|token|salt|secret/)
  assert.equal((await a("evidence/262")).submissions.length, 2)
  const bytes = Uint8Array.from(readFileSync("dist/api/cadence/262")).buffer
  assert.equal(
    (await replay(await a("evidence/262"), bytes)).method,
    "cadence-1",
  )
  const jobs = await Promise.all(
    [1, 2, 3].map(() => a("claim", { probe: "V", host: "51 Peg" })),
  )
  assert.equal(new Set(jobs.map((r) => r.id)).size, 3)
  assert.ok((await a("claim", { probe: "V", host: "51 Peg" })).error)
  const relay = localPilot(store)
  const { player } = await relay("pilot", {})
  assert.match(player, /^Pilot-/)
  assert.equal((await relay("state")).player, player)
  assert.equal(
    (
      await relay("claim", {
        host: "51 Peg",
        probe: "Relay",
        next: true,
        verify: true,
      })
    ).id,
    262,
  )
  assert.equal((await relay("submit", record)).points, 25)
  assert.equal((await relay("evidence/262")).submissions.length, 3)
  assert.equal((await relay("claim", { id: 0, probe: "Relay" })).id, 0)
  assert.equal(
    (await relay("submit", { id: 0, result: references[0].measurement }))
      .points,
    10,
  )
  assert.equal(
    (await a("state")).leaderboard.find((row) => row.player === player).points,
    35,
  )
  await relay("logout", {})
  assert.equal((await relay("state")).player, "")
})
test("Postgres beta preserves identities, exclusive leases, expiry and verification", async (t) => {
  const db = new PGlite()
  await db.exec(
    "CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;",
  )
  t.after(() => db.close())
  await db.exec(readFileSync("postgres.sql", "utf8"))
  assert.equal(
    (
      await db.query(
        "SELECT COUNT(*)::int n FROM pg_tables WHERE schemaname='listener' AND rowsecurity",
      )
    ).rows[0].n,
    7,
  )
  await db.exec("SET ROLE anon")
  await assert.rejects(
    db.query("SELECT * FROM listener.pilots"),
    /permission denied/,
  )
  await db.exec("RESET ROLE")
  const rows = (
    await db.query("SELECT id,host FROM listener.windows ORDER BY id")
  ).rows
  assert.deepEqual(
    rows,
    references.map(({ id, host }) => ({ id, host })),
  )
  const origin = "https://listener.test"
  function client() {
    let cookie = ""
    return async (action, data) => {
      const request = new Request(origin + "/api/" + action, {
        method: data ? "POST" : "GET",
        body: JSON.stringify(data),
        headers: { "Content-Type": "application/json", cookie, origin },
      })
      const reply = await respond(db, request, action, references, "127.0.0.1")
      cookie = reply.headers.get("set-cookie")?.split(";")[0] || cookie
      return reply.json()
    }
  }
  const a = client(),
    b = client()
  const credential = { name: "Alpha", password: "only-for-test" }
  assert.equal(
    (await a("account", { ...credential, register: true })).player,
    "Alpha",
  )
  await a("logout", {})
  assert.ok(
    (await a("account", { ...credential, password: "incorrect-test" })).error,
  )
  assert.equal((await a("account", credential)).player, "Alpha")
  await a("team", { team: "team1" })
  const job = { probe: "test", id: 262 }
  assert.equal((await a("claim", job)).id, 262)
  assert.ok((await b("claim", job)).error)
  assert.equal((await a("claim", { probe: "test", host: "51 Peg" })).id, 256)
  await a("stop", { id: 256 })
  assert.ok((await a("submit", { id: 262, result: {} })).error)
  const record = { id: 262, result: references[262].measurement }
  assert.equal((await a("submit", record)).points, 10)
  assert.ok((await a("claim", job)).error)
  assert.equal(
    (await b("claim", { probe: "test", verify: true, next: true })).id,
    262,
  )
  assert.equal((await b("submit", record)).points, 25)
  const state = await a("state")
  assert.equal(state.team, "TEAM1")
  assert.equal(state.runs[0].team, "TEAM1")
  assert.equal(state.leaderboard[0].points, 25)
  assert.equal((await b("evidence/262")).submissions.length, 2)
  assert.equal((await a("claim", { probe: "test", next: true })).id, 0)
  await db.query("UPDATE listener.reservations SET expires=0")
  assert.ok(
    (await a("submit", { id: 0, result: references[0].measurement })).error,
  )
  assert.equal((await b("claim", { probe: "test", next: true })).id, 0)
  assert.equal(
    (await b("submit", { id: 0, result: references[0].measurement })).points,
    10,
  )
})
