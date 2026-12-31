// In-process only. No network I/O, user accounts, paid calls or production writes.
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { setTimeout as delay } from "node:timers/promises"
import { shared } from "./shared.mjs"
import refs from "./.generated/references.json" with { type: "json" }

const participants = 5000,
  concurrency = 50
const pilots = Array.from({ length: participants }, (_, i) => ({
  name: "Bench-" + i,
  team: "T" + (i % 25),
}))
const cookie = (i) => i.toString(16).padStart(48, "0")
const sessions = pilots.map(({ name }, i) => ({
  player: name,
  expires: Date.now() + 3600000,
  token: createHash("sha256").update(cookie(i)).digest("hex"),
}))
const runs = refs.map(({ id, measurement }) => ({
  id,
  player: pilots[id].name,
  probe: "Simulated",
  team: pilots[id].team,
  at: Date.now(),
  points: 10,
  result: measurement,
}))
const raw = JSON.stringify({
  pilots,
  sessions,
  runs,
  limits: [],
  reviews: [],
  active: [],
})
let transfers = 0,
  reads = 0
const store = {
  async getWithMetadata(key, opts) {
    assert.equal(key, "network")
    assert.equal(opts.consistency, "strong")
    reads++
    if (opts.etag === "benchmark-version")
      return { etag: opts.etag, data: null }
    transfers++
    return { etag: "benchmark-version", data: JSON.parse(raw) }
  },
  async setJSON() {
    throw Error("Unexpected write")
  },
}
const cache = {}
function poll(i, tag, view, cursor) {
  const request = new Request("https://benchmark.invalid/api/state", {
    headers: {
      ...(cursor ? { "X-Listener-Runs": cursor } : {}),
      cookie: "__Host-listener=" + cookie(i),
      "If-None-Match": tag || "",
    },
  })
  return shared(store, request, "state", refs, "127.0.0.1", view)
}
const tags = []
async function bench(label, count, view, repeat) {
  const start = performance.now()
  const before = transfers
  const initialReads = reads
  const times = []
  let bytes = 0
  await Promise.all(
    Array.from({ length: concurrency }, async (_, lane) => {
      for (let i = lane; i < count; i += concurrency) {
        const t = performance.now()
        const res = await poll(i, repeat ? tags[i] : "", view)
        assert.equal(res.status, repeat ? 304 : 200)
        if (!repeat) {
          tags[i] = res.headers.get("etag")
          const data = await res.text()
          bytes += Buffer.byteLength(data)
          assert.ok(
            data.startsWith(
              '{"player":"' +
                pilots[i].name +
                '","team":"' +
                pilots[i].team +
                '"',
            ),
          )
          if (i === 0) {
            const state = JSON.parse(data)
            assert.equal(state.runs.length, refs.length)
            assert.equal(state.leaderboard.length, refs.length)
            assert.doesNotMatch(data, /token|password|hash|sessions/)
          }
        }
        times.push(performance.now() - t)
      }
    }),
  )
  times.sort((a, b) => a - b)
  const ms = performance.now() - start
  console.log({
    label,
    requests: count,
    storeReads: reads - initialReads,
    bodyTransfers: transfers - before,
    responseBytes: bytes,
    elapsedMs: Math.round(ms),
    p95ms: +times[Math.ceil(0.95 * count) - 1].toFixed(2),
  })
}
console.log({
  participants,
  concurrency,
  windows: refs.length,
  storeBytes: Buffer.byteLength(raw),
})
const warm = await poll(0, "", cache)
await warm.arrayBuffer()
await bench("first per pilot", participants, cache, false)
await bench("unchanged, no projection reuse", 100, undefined, true)
await bench("unchanged, conditional reads", participants, cache, true)
assert.equal(transfers, 101)
assert.equal(reads, 101 + 2 * Math.ceil(participants / concurrency))
const prefix = await (await poll(0, "", cache, "start")).json()
const full = await (await poll(0, "", cache)).text()
const delta = await (await poll(0, "", cache, prefix.cursor)).text()
const appended = await (
  await poll(0, "", cache, [...cache.view.prefixes.keys()].at(-2))
).text()
if (process.argv.includes("--staggered")) {
  // One visible-tab polling interval. Spread requests over four independent
  // warm instances instead of issuing each group on the same event loop turn.
  const instances = Array.from({ length: 4 }, () => ({}))
  await Promise.all(
    instances.map(async (view, i) => {
      const res = await poll(i, "", view, "start")
      assert.equal((await res.json()).cursor, prefix.cursor)
    }),
  )
  const start = performance.now(),
    before = reads,
    initial = transfers
  await Promise.all(
    Array.from({ length: participants }, async (_, i) => {
      await delay(
        Math.max(0, (18000 * i) / participants - (performance.now() - start)),
      )
      const response = await poll(i, tags[i], instances[i % instances.length])
      assert.equal(response.status, 304)
    }),
  )
  assert.equal(transfers, initial)
  console.log({
    label: "unchanged, staggered over 18 seconds",
    requests: participants,
    instances: instances.length,
    storeReads: reads - before,
    bodyTransfers: transfers - initial,
    elapsedMs: Math.round(performance.now() - start),
  })
}
assert.equal(JSON.parse(appended).runs.length, 1)
assert.equal(JSON.parse(delta).runs.length, 0)
console.log({
  fullBytes: Buffer.byteLength(full),
  noNewRunsBytes: Buffer.byteLength(delta),
  oneNewRunBytes: Buffer.byteLength(appended),
})
const reviewed = JSON.parse(raw)
reviewed.reviews = runs.map(({ id, player, at }) => ({
  id, player, at, provider: "Ollama", model: "simulated", followup: "Instrument check",
}))
const viewStore = {
  async getWithMetadata() { return { data: reviewed, etag: "reviewed" } },
}
async function comparePoll(worker, reviewCursor) {
  const request = new Request("https://benchmark.invalid/api/state", {
    headers: {
      "X-Listener-Runs": prefix.cursor,
      ...(reviewCursor ? { "X-Listener-Reviews": reviewCursor } : {}),
      ...(worker ? { "X-Listener-View": "worker" } : {}),
    },
  })
  const response = await shared(viewStore, request, "state", refs, "127.0.0.1")
  assert.equal(response.status, 200)
  return response.text()
}
const browserPoll = await comparePoll(false)
const workerPoll = await comparePoll(true)
const { reviews, ...scheduling } = JSON.parse(browserPoll)
assert.equal(reviews.length, runs.length)
assert.deepEqual(JSON.parse(workerPoll), scheduling)
const initial = JSON.parse(await comparePoll(false, "start"))
assert.deepEqual(initial.reviews, reviews)
const resumed = await comparePoll(false, initial.reviewCursor)
assert.deepEqual(JSON.parse(resumed), { ...initial, reviews: null })
console.log({
  label: "No new runs with one follow-up per window",
  reviews: reviews.length,
  browserBytes: Buffer.byteLength(browserPoll),
  resumedBrowserBytes: Buffer.byteLength(resumed),
  workerBytes: Buffer.byteLength(workerPoll),
})
console.log(
  "Simulation excludes network latency, storage billing and function cold starts.",
)
