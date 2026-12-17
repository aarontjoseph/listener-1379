// Simulate compare-and-swap contention locally. Never contact a deployed store.
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { setTimeout as delay } from "node:timers/promises"
import { shared } from "./shared.mjs"
import refs from "./.generated/references.json" with { type: "json" }

const participants = 5000
const cookie = (i) => i.toString(16).padStart(48, "0")
const pilots = Array.from({ length: participants }, (_, i) => ({
  name: "Bench-" + i,
  team: "T" + (i % 25),
}))
const sessions = pilots.map(({ name }, i) => ({
  player: name,
  expires: Date.now() + 3600000,
  token: createHash("sha256").update(cookie(i)).digest("hex"),
}))

async function benchmark(
  label,
  instances,
  windows,
  concurrency,
  guests = false,
) {
  const caches = Array.from({ length: instances }, () => ({}))
  const identities = new Map()
  const existing = guests ? participants - windows : participants
  let raw = JSON.stringify({
    pilots: pilots.slice(0, existing),
    sessions: sessions.slice(0, existing),
    runs: [],
    active: [],
    limits: [],
    reviews: [],
  })
  let version = 0,
    reads = 0,
    conflicts = 0,
    bytes = 0,
    retries = 0
  const store = {
    async getWithMetadata(key, opts) {
      assert.equal(key, "network")
      assert.equal(opts.consistency, "strong")
      reads++
      bytes += Buffer.byteLength(raw)
      return { etag: String(version), data: JSON.parse(raw) }
    },
    async setJSON(key, data, opts) {
      const next = JSON.stringify(data)
      bytes += Buffer.byteLength(next)
      await delay(2)
      if (opts.onlyIfMatch !== String(version)) {
        conflicts++
        return { modified: false }
      }
      version++
      raw = next
      return { modified: true }
    },
  }
  const timings = []
  async function send(i, action, body) {
    const start = performance.now()
    for (let n = 0; n < 4; n++) {
      const req = new Request("https://benchmark.invalid/api/" + action, {
        method: "POST",
        body: JSON.stringify(body),
        headers: {
          "content-type": "application/json",
          cookie: guests
            ? (identities.get(i)?.cookie ?? "")
            : "__Host-listener=" + cookie(i),
        },
      })
      const res = await shared(
        store,
        req,
        action,
        refs,
        "192.0.2." + (1 + Math.floor(i / 32)),
        caches[i % instances],
      )
      if (res.status === 409) {
        assert.equal(res.headers.get("set-cookie"), null)
        retries++
        await delay(100)
        continue
      }
      assert.equal(res.status, 200)
      const issued = res.headers.get("set-cookie")
      const reply = await res.json()
      if (action === "pilot") {
        assert.ok(issued)
        identities.set(i, {
          player: reply.player,
          cookie: issued.split(";")[0],
        })
      } else assert.equal(issued, null)
      timings.push(performance.now() - start)
      return reply
    }
    throw Error("Contention retry limit reached")
  }
  const start = performance.now()
  for (let base = 0; base < windows; base += concurrency) {
    const group = Array.from(
      { length: Math.min(concurrency, windows - base) },
      (_, i) => base + i,
    )
    if (guests) await Promise.all(group.map((i) => send(i, "pilot", {})))
    const leases = await Promise.all(
      group.map((i) => send(i, "claim", { next: true, probe: "Bench" })),
    )
    assert.equal(new Set(leases.map((l) => l.id)).size, group.length)
    await Promise.all(
      group.map(async (i, j) => {
        const { player, id, expires } = leases[j]
        assert.equal(player, guests ? identities.get(i).player : pilots[i].name)
        assert.ok(Number.isInteger(id))
        assert.ok(Number.isSafeInteger(expires))
        const receipt = await send(i, "submit", {
          id,
          expires,
          probe: "Bench",
          result: refs[id].measurement,
        })
        assert.equal(receipt.points, 10)
      }),
    )
  }
  const state = JSON.parse(raw)
  assert.equal(state.pilots.length, participants)
  assert.equal(state.sessions.length, participants)
  assert.equal(new Set(state.sessions.map((s) => s.token)).size, participants)
  assert.equal(new Set(state.pilots.map((p) => p.name)).size, participants)
  assert.equal(state.active.length, 0)
  assert.equal(state.runs.length, windows)
  assert.equal(new Set(state.runs.map((r) => r.id)).size, windows)
  assert.equal(new Set(state.runs.map((r) => r.player)).size, windows)
  assert.ok(state.runs.every((r) => r.points === 10))
  timings.sort((a, b) => a - b)
  console.log({
    label,
    windows,
    concurrency,
    participants,
    reads,
    commits: version,
    conflicts,
    retries,
    storeMB: +(bytes / 1e6).toFixed(1),
    elapsedMs: Math.round(performance.now() - start),
    p95ms: Math.round(timings[Math.ceil(timings.length * 0.95) - 1]),
  })
}
await benchmark("individual writes", 0, 32, 32)
await benchmark("one warm instance", 1, 32, 32)
await benchmark("four warm instances", 4, 400, 64)
await benchmark("guest arrival through validated submission", 4, 128, 128, true)
console.log(
  "Synthetic overlapping requests, 2 ms write delay. No deployment, cold starts, quota or real network measurements.",
)
