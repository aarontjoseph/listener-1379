// Run the actual volunteer CLI in isolated processes on one computer.
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { once } from "node:events"
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { fileURLToPath } from "node:url"
import { registry } from "./registry.mjs"
import { fleetReport } from "./fleet-report.mjs"
import { inspectFleet, replayFleet } from "./fleet-summary.mjs"
import { offlineReader } from "./radio-audit.mjs"
import { hostFor, total } from "./cadence.mjs"
import { count } from "./science.mjs"
import { archiveMatch, wideControlHits } from "./radio-review.ts"

process.chdir(fileURLToPath(new URL(".", import.meta.url)))
process.env.LISTENER_DB = ":memory:"
process.env.HOST = "127.0.0.1"
delete process.env.SECURE_COOKIE
const { server } = await import("./server.mjs")
const directory = mkdtempSync(join(tmpdir(), "listener-fleet-"))
const processes = 4
const previousCounts = Array(processes).fill(0)
const streams = []
const windows = total - count
const run = promisify(execFile)
try {
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const origin = "http://127.0.0.1:" + server.address().port
  const started = performance.now()
  async function preview(firstOnly = false, fleet, prioritize = false, budget) {
    const { stdout } = await run(process.execPath, ["worker.mjs", "--plan"], {
      windowsHide: true,
      timeout: 15000,
      env: {
        LISTENER_ORIGIN: origin,
        WORKER_SESSION: join(directory, "pilot-0.session"),
        CAMPAIGN: "cadence-v1",
        VERIFY: fleet ? "1" : "priority",
        CONTROL_PRIORITY: prioritize ? "1" : "0",
        ...(fleet ? { VERIFY_FLEET: fleet } : {}),
        FIRST_REPEAT_ONLY: firstOnly ? "1" : "0",
        PROBES: "3",
        WINDOWS: String(windows),
        ...(budget ? { OBSERVATION_BYTES: String(budget) } : {}),
      },
    })
    return JSON.parse(stdout)
  }
  // Measure response bodies from actual local workers, independently of
  // the estimator. Keep only byte counts for the first pass.
  const payloads = new Map()
  function recordSize(req, res) {
    const match = /^\/api\/cadence\/(\d+)$/.exec(req.url)
    if (!match) return
    const end = res.end
    res.end = function (body, ...args) {
      const number = Number(match[1]) + 1
      payloads.set(number, (payloads.get(number) ?? 0) + Buffer.byteLength(body))
      return end.call(this, body, ...args)
    }
  }
  server.prependListener("request", recordSize)
  const initial = await preview()
  const capped = await preview(false, undefined, false, initial.forecast.observationBytes - 1)
  assert.equal(capped.withinBudget, windows - 1)
  assert.equal(capped.firstOverBudget.shortByBytes, 1)
  assert.deepEqual(capped.budgetedFirstWave, capped.budgetedWindows.slice(0, 3))
  assert.equal(payloads.size, 0)
  assert.equal(initial.systems.length, windows / 9)
  assert.ok(initial.systems.every((s) => s.measured === 0 && s.firstPasses === 9))
  assert.equal(initial.firstPasses, windows)
  assert.equal(initial.launchableNow, 3)
  assert.deepEqual(initial.firstWave.map((r) => r.window), [257, 266, 275])
  assert.equal(new Set(initial.firstWave.map((r) => r.host)).size, 3)
  assert.ok(initial.firstWave.every((r) => r.task === "first pass"))
  assert.deepEqual(readdirSync(directory), [])
  async function phase(verify, filter = "all", selection, firstOnly = false, fleet, followTeams = false) {
    const outcomes = await Promise.allSettled(
      Array.from({ length: processes }, (_, i) =>
        run(process.execPath, ["worker.mjs", "--jsonl"], {
          windowsHide: true,
          timeout: 90000,
          // Do not inherit the volunteer's server, session path or provider secrets.
          env: {
            LISTENER_ORIGIN: origin,
            WORKER_SESSION: join(directory, "pilot-" + i + ".session"),
            TEAM_CODE: "Fleet-" + i,
            PROBES: "3",
            WINDOWS: String(windows / processes),
            OBSERVATION_BYTES: String(initial.forecast.observationBytes),
            VERIFY: verify ? "1" : "0",
            FIRST_REPEAT_ONLY: firstOnly ? "1" : "0",
            VERIFY_FILTER: filter,
            ...(followTeams ? {
              VERIFY_TEAM: "Fleet-" + ((i + 1) % processes),
              CONTROL_PRIORITY: "1",
            } : {}),
            ...(selection ? { VERIFY_REGISTRY: selection } : {}),
            ...(fleet ? { VERIFY_FLEET: fleet } : {}),
            CAMPAIGN: "cadence-v1",
          },
        }),
      ),
    )
    assert.ok(
      outcomes.every((o) => o.status === "fulfilled"),
      "A local CPU worker failed.",
    )
    const reports = outcomes.map(({ value }) => {
      streams.push(value.stdout)
      const rows = value.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line))
      const end = rows.pop()
      assert.equal(end.event, "finished")
      const receipts = rows.filter(r => r.event === "validated")
      const first = receipts.filter(r => r.points === 10).length
      assert.deepEqual(end, {
        version: 1, event: "finished", validatedWindows: receipts.length,
        firstPasses: first, repeatChecks: receipts.length - first,
        points: receipts.reduce((sum, r) => sum + r.points, 0),
      })
      return receipts
    })
    const response = await fetch(origin + "/api/state", { redirect: "error" })
    assert.ok(response.ok)
    const { runs, active, leaderboard } = await response.json()
    assert.equal(active.length, 0)
    assert.equal(leaderboard.length, processes)
    for (const [i, receipts] of reports.entries()) {
      const actual = runs.filter(r => r.team === "FLEET-" + i)
      const fresh = actual.slice(previousCounts[i])
      previousCounts[i] = actual.length
      assert.equal(receipts.length, fresh.length)
      for (const row of fresh) {
        assert.deepEqual(receipts.find(r => r.window === row.id + 1), {
          version: 1, event: "validated", window: row.id + 1,
          host: hostFor(row.id), points: row.points, hits: row.result.hits,
          stoppedOnFlag: false,
        })
      }
    }
    assert.ok(runs.every((r) => r.id >= count && r.id < total))
    assert.equal(new Set(runs.map((r) => r.probe)).size, runs.length)
    return runs
  }
  const first = await phase(false)
  server.off("request", recordSize)
  assert.equal(payloads.size, windows)
  const measuredBytes = [...payloads.values()].reduce((a, b) => a + b, 0)
  assert.equal(initial.forecast.observationBytes, measuredBytes)
  const predicted = [...capped.budgetedWindows, capped.firstOverBudget]
  assert.equal(new Set(predicted.map(row => row.window)).size, windows)
  for (const row of predicted)
    assert.equal(row.observationBytes, payloads.get(row.window))
  assert.equal(capped.budgetedBytes, measuredBytes - payloads.get(capped.firstOverBudget.window))
  for (const system of initial.forecast.systems) {
    assert.equal(system.firstPassWindows.length, 9)
    assert.equal(system.repeatWindows.length, 0)
    assert.equal(system.observationBytes,
      system.firstPassWindows.reduce((n, window) => n + payloads.get(window), 0))
  }
  assert.equal(first.length, windows)
  assert.equal(new Set(first.map((r) => r.id)).size, windows)
  assert.ok(first.every((r) => r.points === 10))
  const teams = new Map(first.map((r) => [r.player, r.team]))
  assert.equal(teams.size, processes)
  assert.equal(new Set(teams.values()).size, processes)
  for (const player of teams.keys())
    assert.equal(
      first.filter((r) => r.player === player).length,
      windows / processes,
    )
  const flags = first.filter((r) => r.result.hits).length
  assert.equal(fleetReport(streams).flagsWithoutLoggedRepeat.length, flags)
  const fleetFile = join(directory, "fleet.json")
  writeFileSync(fleetFile, JSON.stringify(fleetReport(streams)), { flag: "wx" })
  assert.ok(flags > 0)
  const repeats = await preview()
  const eligible = first.filter((r) => r.result.hits && r.team !== "FLEET-0")
  const prioritized = await preview(false, undefined, true)
  const expectedOrder = ["no-control-100", "unmatched", "matched", "unknown"]
  const expectedWindows = new Map(eligible.map(r => [
    r.id + 1,
    wideControlHits(r.id, r.result).length ? "no-control-100" : archiveMatch(r.id, r.result),
  ]))
  let previous = -1
  for (const { window, reason } of prioritized.controlForecast) {
    assert.equal(expectedWindows.get(window), reason)
    expectedWindows.delete(window)
    const current = expectedOrder.indexOf(reason)
    assert.ok(current >= 0 && current >= previous)
    previous = current
  }
  assert.equal(expectedWindows.size, 0)
  assert.deepEqual(prioritized.firstWave.map(r => r.controlReason),
    prioritized.controlForecast.slice(0, 3).map(r => r.reason))
  assert.ok(repeats.systems.every((s) => s.measured === 9 && !s.firstPasses))
  assert.equal(repeats.systems.reduce((n, s) => n + s.flagged, 0), flags)
  assert.equal(repeats.systems.reduce((n, s) => n + s.repeatChecks, 0), eligible.length)
  const waveSize = Math.min(3, eligible.length)
  assert.equal(repeats.repeatChecks, eligible.length)
  assert.equal(repeats.firstWave.length, waveSize)
  assert.equal(new Set(repeats.firstWave.map((r) => r.window)).size, waveSize)
  for (const { window, task } of repeats.firstWave) {
    assert.equal(task, "repeat")
    const row = first.find((r) => r.id === window - 1)
    assert.ok(row.result.hits)
    assert.notEqual(row.team, "FLEET-0")
  }
  const unmatched = first.filter(
    (r) => archiveMatch(r.id, r.result) === "unmatched",
  )
  assert.ok(unmatched.length > 2)
  const shortlist = unmatched.slice(0, 2)
  const selection = join(directory, "selected.json")
  writeFileSync(selection, JSON.stringify(registry(shortlist)), {
    flag: "wx",
    mode: 0o600,
  })
  const exclusive = await phase(true, "all", selection, true)
  assert.equal(fleetReport(streams).flagsWithoutLoggedRepeat.length, flags - shortlist.length)
  assert.equal(exclusive.length, windows + shortlist.length)
  for (const row of registry(exclusive).results)
    assert.equal(row.repeatChecks, shortlist.some((r) => r.id === row.id) ? 1 : 0)
  const strictPreview = await preview(true)
  assert.equal(strictPreview.firstRepeatOnly, true)
  assert.equal(strictPreview.repeatChecks,
    eligible.filter((r) => !shortlist.some((s) => s.id === r.id)).length)
  const selected = await phase(true, "all", selection)
  assert.equal(selected.length, windows + 3 * shortlist.length)
  for (const row of registry(selected).results)
    assert.equal(
      row.repeatChecks,
      shortlist.some((r) => r.id === row.id) ? 3 : 0,
    )
  // Each process follows the next team in a ring. A teammate's prior
  // verification cannot move credit away from the original observer.
  const followed = await phase(true, "unmatched", undefined, true, undefined, true)
  const outstanding = unmatched.filter(r => !shortlist.some(s => s.id === r.id))
  const handoffs = followed.filter(r => r.points === 25 && outstanding.some(s => s.id === r.id))
  assert.equal(followed.length - selected.length, outstanding.length)
  assert.equal(handoffs.length, outstanding.length)
  for (const row of outstanding) {
    const checks = handoffs.filter(r => r.id === row.id)
    assert.equal(checks.length, 1)
    const index = Number(row.team.slice("FLEET-".length))
    assert.equal(checks[0].team, "FLEET-" + ((index + processes - 1) % processes))
  }
  const selective = await phase(true, "unmatched")
  assert.equal(selective.length, windows + 3 * unmatched.length)
  for (const row of registry(selective).results)
    assert.equal(
      row.repeatChecks,
      unmatched.some((r) => r.id === row.id) ? 3 : 0,
    )
  // The original report is now stale. Only outstanding first repeats from
  // that report can be assigned, even as multiple workers compete for them.
  assert.equal((await preview(true, fleetFile)).repeatChecks,
    (await preview(true)).repeatChecks)
  const firstChecks = await phase(true, "all", undefined, true, fleetFile)
  assert.equal((await preview(true, fleetFile)).launchableNow, 0)
  for (const row of registry(firstChecks).results)
    assert.equal(
      row.repeatChecks,
      unmatched.some((r) => r.id === row.id) ? 3 : row.measurement.hits ? 1 : 0,
    )
  assert.equal((await preview(true)).launchableNow, 0)
  const final = await phase(true)
  const report = fleetReport(streams)
  const audit = inspectFleet(streams, final)
  assert.deepEqual(audit.summary, report)
  assert.deepEqual(audit.issues, [])
  assert.equal(audit.receipts.length, windows)
  const read = offlineReader()
  const replayed = new Set()
  const replay = await replayFleet(streams, async id => {
    assert.ok(!replayed.has(id))
    replayed.add(id)
    return read(id)
  })
  assert.deepEqual(replay, { summary: report, mismatches: [] })
  assert.equal(replayed.size, windows)
  const missing = final.find(row => row.points === 25).id
  const incomplete = final.filter(row => row.id !== missing || row.points !== 25)
  assert.deepEqual(inspectFleet(streams, incomplete).issues, [
    { window: missing + 1, host: hostFor(missing), reason: "Repeat missing" },
  ])
  assert.equal(report.streams.finished, streams.length)
  assert.equal(report.firstPassWindows, windows)
  assert.equal(report.uniqueWindows, windows)
  assert.equal(report.repeatedWindows, flags)
  assert.deepEqual(report.flagsWithoutLoggedRepeat, [])
  assert.ok(
    final.every((r) => teams.has(r.player) && teams.get(r.player) === r.team),
  )
  const snapshot = registry(final)
  assert.equal(snapshot.results.length, windows)
  for (const row of snapshot.results)
    assert.equal(row.repeatChecks, row.measurement.hits ? 3 : 0)
  assert.equal(final.length, windows + 3 * flags)
  const finished = await preview()
  assert.equal(finished.session, "resumed")
  assert.equal(finished.eligibleWithinLimit, 0)
  assert.equal(finished.next, null)
  assert.deepEqual(finished.firstWave, [])
  assert.equal(finished.systems.reduce((n, s) => n + s.repeated, 0), flags)
  assert.ok(finished.systems.every((s) =>
    !s.activeFirstPasses && !s.activeRepeatProbes && !s.repeatChecks
  ))
  console.log(
    JSON.stringify({
      processes,
      probesPerProcess: 3,
      firstPassObservationBytes: measuredBytes,
      firstPasses: windows,
      replayedWindows: replayed.size,
      flaggedWindows: flags,
      unmatchedWindows: unmatched.length,
      exclusiveRegistryChecks: exclusive.length - windows,
      exclusiveRemainingChecks: firstChecks.length - selective.length,
      registryChecks: selected.length - windows,
      teamFirstRepeats: handoffs.length,
      filteredChecks: selective.length - followed.length,
      repeatChecks: final.length - windows,
      remainingLeases: 0,
      elapsedMs: Math.round(performance.now() - started),
    }),
  )
  console.log(
    "Local process simulation only. Repeat checks use the same archived observations.",
  )
} finally {
  server.close()
  server.closeAllConnections()
  rmSync(directory, { recursive: true, force: true })
}
