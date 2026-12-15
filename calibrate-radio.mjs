import { slice } from "./data.mjs"
import { count } from "./science.mjs"
import { calibrate, summarize } from "./calibration.mjs"
const arg = process.argv[2]
if (arg !== undefined && (!/^[1-9]\d*$/.test(arg) || Number(arg) > count))
  throw Error("Specify a displayed window from 1 to 256, or omit to run all.")
const reports = []
for (let id = 0; id < count; id++) {
  if (arg && id !== Number(arg) - 1) continue
  reports.push(await calibrate(slice(id).buffer, id))
}
const totals = summarize(reports)
console.table(totals)
const background = reports.flatMap((r) => r.intervalHits)
const extra = reports.flatMap((r) =>
  r.intervalHits.filter((h) => !r.control.includes(h.channel)),
)
console.log(
  "Interval crossings before injection",
  background.length,
  "additional channels",
  extra.length,
)
console.log(
  "Windows with additional channels",
  reports
    .filter((r) => r.intervalHits.some((h) => !r.control.includes(h.channel)))
    .map((r) => r.window),
)
if (arg) console.log(JSON.stringify(reports[0]))
else
  console.log(
    "Already flagged positions excluded:",
    4 * count - totals[0].attempts,
  )
