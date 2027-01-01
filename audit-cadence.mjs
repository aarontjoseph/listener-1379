import { readFileSync, statSync } from "node:fs"
import { section } from "./cadence.mjs"
import { verifyBytes } from "./replay.mjs"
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
const recovery = process.argv[2] === "--recovery"
const verify = process.argv[2] === "--verify"
const arg = verify ? undefined : process.argv[recovery ? 3 : 2]
const selected = arg === undefined ? undefined : Number(arg) - 1
const reports = []
for (const start of selected === undefined
  ? Array.from({ length: 9 }, (_, i) => 256 + i)
  : [selected]) {
  const band = []
  for (const id of bandWindows(start)) {
    const scans = section(input, id)
    await verifyBytes(id, Buffer.from(JSON.stringify(scans)))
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
if (verify) {
  let text
  try {
    if (process.argv.length !== 4) throw Error()
    const file = statSync(process.argv[3])
    if (!file.isFile() || file.size > archiveReportLimit) throw Error()
    text = readFileSync(process.argv[3], "utf8")
  } catch {
    console.error("Choose one full comparison JSON file up to 1 MiB.")
    process.exitCode = 1
  }
  if (text !== undefined) {
    try {
      console.log(checkArchive(text, reports))
    } catch (error) {
      console.error(error.message)
      process.exitCode = 1
    }
  }
} else console.log(JSON.stringify(reports, null, 2))
