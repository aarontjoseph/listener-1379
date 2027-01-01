import { readFileSync, statSync } from "node:fs"
import { section } from "./cadence.mjs"
import { checkedCadence, same, verifyBytes } from "./replay.mjs"
import {
  bandWindows,
  archiveReportLimit,
  checkArchive,
  interferenceReport,
  recoveryReport,
} from "./interference.mjs"

const input = JSON.parse(
  readFileSync(new URL("./cadences.json", import.meta.url)),
)
const single = process.argv[2] === "--verify-single"
const verify = single || process.argv[2] === "--verify"
function readComparison() {
  try {
    if (process.argv.length !== 4) throw Error()
    const file = statSync(process.argv[3])
    if (!file.isFile() || file.size > archiveReportLimit) throw Error()
    const text = readFileSync(process.argv[3], "utf8")
    if (!single) return { text }
    // Only a numeric window can select data from the bundled catalog.
    // A single report must never pass as a complete nine-band audit.
    const report = JSON.parse(text)
    const simulation = report?.method === "cadence-ideal-repeat-1"
    const window = simulation ? report.windows?.[0]?.window : report?.window
    if (!Number.isInteger(window)) throw Error()
    bandWindows(window - 1)
    return { report, simulation, id: window - 1 }
  } catch {
    console.error(single
      ? "Choose one Archive window or ideal repeat JSON report up to 1 MiB."
      : "Choose one full comparison JSON file up to 1 MiB.")
    process.exit(1)
  }
}
const supplied = verify ? readComparison() : undefined
const recovery = process.argv[2] === "--recovery" || supplied?.simulation
const arg = verify ? undefined : process.argv[recovery ? 3 : 2]
const selected = arg === undefined ? supplied?.id : Number(arg) - 1
const reports = []
for (const start of selected === undefined
  ? Array.from({ length: 9 }, (_, i) => 256 + i)
  : [selected]) {
  const band = []
  for (const id of bandWindows(start)) {
    const scans = section(input, id)
    await verifyBytes(id, Buffer.from(JSON.stringify(scans)))
    checkedCadence(scans, id)
    band.push({ id, scans })
  }
  if (recovery) {
    reports.push(recoveryReport(band))
    continue
  }
  for (const { id } of band) {
    if (selected !== undefined && id !== selected) continue
    const report = interferenceReport(id, band)
    if (selected !== undefined || report.candidates.length) reports.push(report)
  }
}
if (!recovery) reports.sort((a, b) => a.window - b.window)
if (single) {
  const [fresh] = reports
  if (!same(fresh, supplied.report)) {
    console.error("Report differs from the bundled Archive observations.")
    process.exitCode = 1
  } else if (recovery) {
    const rejected = fresh.windows.reduce((n, row) => n + row.idealVetoed, 0)
    console.log(JSON.stringify({
      method: fresh.method, lowMHz: fresh.lowMHz, highMHz: fresh.highMHz,
      windows: fresh.windows.length, simulatedRepeatsRejected: rejected,
    }))
  } else {
    console.log(JSON.stringify({
      schema: fresh.schema, window: fresh.window, host: fresh.host,
      retainedHits: fresh.candidates.length, comparisonDirections: fresh.comparisonDirections,
    }))
  }
} else if (verify) {
  try {
    console.log(checkArchive(supplied.text, reports))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
} else console.log(JSON.stringify(reports, null, 2))
