import { hostFor, total } from "./cadence.mjs"

function check(ok) {
  if (!ok) throw Error("Invalid worker report")
}

// Each invocation has one stream. Check its receipts before merging them.
// The stream carries no identity, so count coverage by window, never by pilot.
function mergeLogs(streams) {
  const workers = { finished: 0, drained: 0, cancelled: 0, failed: 0, incomplete: 0 }
  const windows = new Map()
  let count = 0
  for (const text of streams) {
    const seen = new Set()
    let end, first = 0
    check(++count <= 256)
    const lines = text.trim().split(/\r?\n/)
    for (const line of lines) {
      check(!end && line.length <= 4096)
      let row
      try { row = JSON.parse(line) } catch { throw Error("Invalid worker report") }
      check(row?.version === 1)
      const { event, window, host, points, hits } = row
      if (event === "validated") {
        check(Number.isInteger(window) && window >= 1 && window <= total &&
          !seen.has(window) && host === hostFor(window - 1) &&
          Number.isSafeInteger(hits) && hits >= 0 &&
          (points === 10 || (points === 25 && hits > 0)) &&
          typeof row.stoppedOnFlag === "boolean" &&
          (!row.stoppedOnFlag || (hits > 0 && points === 10)))
        seen.add(window)
        if (points === 10) first++
        const entry = windows.get(window) ?? { window, host, hits, firstPass: false, repeat: false }
        check(entry.hits === hits)
        if (points === 10) entry.firstPass = true
        else entry.repeat = true
        windows.set(window, entry)
      } else if (["finished", "drained", "cancelled", "failed"].includes(event)) {
        check(row.validatedWindows === seen.size && row.firstPasses === first &&
          row.repeatChecks === seen.size - first && points === first * 10 + (seen.size - first) * 25)
        end = event
      } else if (event === "watch") {
        check(Number.isInteger(row.excludedWindows) && row.excludedWindows >= 0 &&
          row.excludedWindows <= total && row.pollSeconds === 60)
      } else if (event === "observation-limit") {
        check(Number.isSafeInteger(row.observationBudget) && row.observationBudget > 0 &&
          Number.isSafeInteger(row.chargedBytes) && row.chargedBytes >= 0)
      } else if (event === "registry") check(typeof row.partial === "boolean")
      else check(event === "busy")
    }
    workers[end ?? "incomplete"]++
  }
  check(count > 0)
  const rows = [...windows.values()].sort((a, b) => a.window - b.window)
  const flags = rows.filter(row => row.hits > 0)
  const summary = {
    schema: "listener-fleet-summary-1",
    source: "Local worker logs only. Confirm flags and credits in the research registry.",
    streams: workers,
    uniqueWindows: rows.length,
    firstPassWindows: rows.filter(row => row.firstPass).length,
    repeatedWindows: rows.filter(row => row.repeat).length,
    flaggedWindows: flags.length,
    flagsWithoutLoggedRepeat: flags.filter(row => !row.repeat).map(
      ({ window, host, hits }) => ({ window, host, hits }),
    ),
  }
  return { summary, rows }
}

export function fleetReport(streams) {
  return mergeLogs(streams).summary
}

// Parse the entire selection before touching observation data. A receipt
// carries a hit count, not enough information to authenticate a measurement.
export async function replayFleet(streams, read) {
  const { summary, rows } = mergeLogs(streams)
  const mismatches = []
  for (const row of rows) {
    const result = await read(row.window - 1)
    if (result.hits !== row.hits) mismatches.push(row.window)
  }
  return { summary, mismatches }
}

// The portable summary contains only flags awaiting a repeat. While the
// raw receipts are available, check quiet and already repeated windows too.
// Logs have no identity, so duplicates cannot establish distinct credit.
export function inspectFleet(streams, runs) {
  const { summary, rows } = mergeLogs(streams)
  const history = new Map()
  for (const run of runs) {
    const key = run.id + 1
    const known = history.get(key) ?? { hits: run.result.hits }
    if (known.hits !== run.result.hits) known.conflict = true
    if (run.points === 10) known.firstPass = true
    if (run.points === 25) known.repeat = true
    history.set(key, known)
  }
  const issues = []
  for (const row of rows) {
    const known = history.get(row.window)
    const reason = !known ? "Window missing"
      : known.conflict || known.hits !== row.hits ? "Hit count differs"
      : row.firstPass && !known.firstPass ? "First pass missing"
      : row.repeat && !known.repeat ? "Repeat missing"
      : null
    if (reason) issues.push({ window: row.window, host: row.host, reason })
  }
  // Keep only the minimum inputs needed for an optional browser replay.
  const receipts = rows.map(({ window, hits }) => ({ window, hits }))
  return { summary, issues, receipts }
}
