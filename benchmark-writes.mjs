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

async function benchmark(label, instances, windows, concurrency) {
  const caches = Array.from({ length: instances }, () => ({}))
  let raw = JSON.stringify({
    pilots,
    sessions,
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
          cookie: "__Host-listener=" + cookie(i),
        },
      })
      const res = await shared(
        store,
        req,
        action,
        refs,
        "127.0.0.1",
        caches[i % instances],
      )
      if (res.status === 409) {
        retries++
        await delay(100)
        continue
      }
      assert.equal(res.status, 200)
      assert.equal(res.headers.get("set-cookie"), null)
      timings.push(performance.now() - start)
      return res.json()
    }
    throw Error("Contention retry limit reached")
  }
  const start = performance.now()
  for (let base = 0; base < windows; base += concurrency) {
    const group = Array.from(
      { length: Math.min(concurrency, windows - base) },
      (_, i) => base + i,
    )
    const leases = await Promise.all(
      group.map((i) => send(i, "claim", { next: true, probe: "Bench" })),
    )
    assert.equal(new Set(leases.map((l) => l.id)).size, group.length)
    await Promise.all(
      group.map(async (i, j) => {
        const { player, id, expires } = leases[j]
        assert.equal(player, pilots[i].name)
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
console.log(
  "Synthetic overlapping requests, 2 ms write delay. No deployment, cold starts, quota or real network measurements.",
)
