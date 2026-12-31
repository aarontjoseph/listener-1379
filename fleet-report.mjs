import { openSync, statSync, fstatSync, readSync, closeSync } from "node:fs"
import { pathToFileURL } from "node:url"
import { hostFor, total } from "./cadence.mjs"

function check(ok) {
  if (!ok) throw Error("Invalid worker report")
}

// Each invocation has one stream. Check its receipts before merging them.
// The stream carries no identity, so count coverage by window, never by pilot.
export function fleetReport(streams) {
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
  return {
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
}

function* logs(files) {
  check(files.length > 0 && files.length <= 256)
  for (const file of files) {
    check(statSync(file).isFile())
    const fd = openSync(file, "r")
    try {
      const stat = fstatSync(fd)
      check(stat.isFile() && stat.size > 0 && stat.size <= 1024 * 1024)
      const bytes = Buffer.alloc(stat.size)
      let offset = 0
      while (offset < bytes.length) {
        const n = readSync(fd, bytes, offset, bytes.length - offset)
        check(n > 0)
        offset += n
      }
      // Windows PowerShell redirects native output to UTF-16LE by default.
      const encoding = bytes[0] === 255 && bytes[1] === 254 ? "utf-16le" : "utf-8"
      yield new TextDecoder(encoding, { fatal: true }).decode(bytes)
    } finally {
      closeSync(fd)
    }
  }
}

// A summary is a shortlist, never evidence. The worker still has to find a
// live flag, win an exclusive repeat lease and recompute the measurement.
export function fleetSelection(file, inScope) {
  try {
    const [text] = logs([file])
    const packet = JSON.parse(text)
    const { uniqueWindows, firstPassWindows, repeatedWindows, flaggedWindows,
      flagsWithoutLoggedRepeat: flags } = packet
    check(packet.schema === "listener-fleet-summary-1" && Array.isArray(flags))
    for (const n of [uniqueWindows, firstPassWindows, repeatedWindows, flaggedWindows])
      check(Number.isInteger(n) && n >= 0 && n <= total)
    check(firstPassWindows <= uniqueWindows && flaggedWindows <= uniqueWindows &&
      uniqueWindows <= firstPassWindows + repeatedWindows &&
      flags.length === flaggedWindows - repeatedWindows)
    const selected = new Map()
    let previous = 0
    for (const { window, host, hits } of flags) {
      check(Number.isInteger(window) && window > previous && window <= total &&
        host === hostFor(window - 1) && Number.isSafeInteger(hits) && hits > 0)
      previous = window
      if (inScope(window - 1))
        selected.set(window - 1, result => result?.hits === hits)
    }
    return selected
  } catch {
    throw Error("Invalid VERIFY_FLEET. Use a fleet-report.mjs summary up to 1 MiB.")
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const report = fleetReport(logs(process.argv.slice(2)))
    console.log(JSON.stringify(report, null, 2))
    const { failed, cancelled, incomplete } = report.streams
    if (failed || cancelled || incomplete) process.exitCode = 2
  } catch {
    console.error("Use 1–256 compatible worker --jsonl files up to 1 MiB each. Check for partial lines, conflicting hits or incorrect totals.")
    process.exitCode = 1
  }
}
