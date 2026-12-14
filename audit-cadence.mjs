import { readFileSync } from "node:fs"
import { section } from "./cadence.mjs"
import { verifyBytes } from "./replay.mjs"
import { bandWindows, interferenceReport } from "./interference.mjs"

const input = JSON.parse(
  readFileSync(new URL("./cadences.json", import.meta.url)),
)
const selected =
  process.argv[2] === undefined ? undefined : Number(process.argv[2]) - 1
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
  for (const { id } of band) {
    if (selected !== undefined && id !== selected) continue
    const report = interferenceReport(id, band)
    if (selected !== undefined || report.candidates.length) reports.push(report)
  }
}
console.log(
  JSON.stringify(
    reports.sort((a, b) => a.window - b.window),
    null,
    2,
  ),
)
