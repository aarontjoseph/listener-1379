// Runs against a new in-memory database on an OS-assigned loopback port only.
import { strict as assert } from "node:assert"
import { once } from "node:events"
import { compare } from "./cadence.mjs"
process.env.LISTENER_DB = ":memory:"
const { server } = await import("./server.mjs")
server.listen(0, "127.0.0.1")
await once(server, "listening")
const base = "http://127.0.0.1:" + server.address().port + "/api/"
try {
  const submit = (path, body, cookie = "") =>
    fetch(base + path, {
      method: "POST",
      headers: { cookie, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  const pilots = await Promise.all(
    Array.from({ length: 24 }, async () => {
      const res = await submit("pilot", {})
      await res.json()
      return res.headers.get("set-cookie").split(";")[0]
    }),
  )
  for (let start = 256; start < 400; start += pilots.length) {
    await Promise.all(
      pilots.map(async (cookie, i) => {
        const id = start + i
        const claim = await submit("claim", { id, probe: "Benchmark" }, cookie)
        assert.equal((await claim.json()).id, id)
        const data = await (await fetch(base + "cadence/" + id)).json()
        const result = compare(data, id)
        const res = await submit("submit", { id, result }, cookie)
        assert.equal((await res.json()).points, 10)
      }),
    )
  }
  const first = await fetch(base + "state")
  const tag = first.headers.get("etag")
  assert.ok(tag)
  const body = await first.text()
  const state = JSON.parse(body)
  assert.equal(state.runs.length, 144)
  assert.equal(state.leaderboard.length, pilots.length)
  assert.equal(state.active.length, 0)
  const sampled = await fetch(base + "state", {
    headers: { cookie: pilots[0], "If-None-Match": tag },
  })
  assert.equal(sampled.status, 200)
  assert.ok((await sampled.json()).player)
  const elapsed = []
  const start = performance.now()
  await Promise.all(
    Array.from({ length: 40 }, async () => {
      for (let i = 0; i < 25; i++) {
        const t = performance.now()
        const r = await fetch(base + "state", {
          headers: { "If-None-Match": tag },
        })
        assert.equal(r.status, 304)
        elapsed.push(performance.now() - t)
      }
    }),
  )
  const seconds = (performance.now() - start) / 1000
  elapsed.sort((a, b) => a - b)
  console.log({
    submissions: state.runs.length,
    concurrentReaders: 40,
    unchangedPolls: elapsed.length,
    snapshotBytes: Buffer.byteLength(body),
    perSecond: Math.round(elapsed.length / seconds),
    p95ms: Math.ceil(elapsed[Math.ceil(elapsed.length * 0.95) - 1]),
  })
  const update = await submit("claim", { id: 1, probe: "Benchmark" }, pilots[0])
  assert.equal((await update.json()).id, 1)
  const changed = await fetch(base + "state", {
    headers: { "If-None-Match": tag },
  })
  assert.equal(changed.status, 200)
  assert.equal((await changed.json()).active.length, 1)
} finally {
  server.close()
}
