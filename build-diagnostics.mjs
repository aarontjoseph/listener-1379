import { readFileSync, writeFileSync } from "node:fs"
import { pathToFileURL } from "node:url"
import { section, tracks } from "./cadence.mjs"
import { bandWindows, interferenceReport } from "./interference.mjs"
import { checkedCadence, verifyBytes } from "./replay.mjs"
import { identity } from "./campaigns.mjs"

// Only compact measurements from the archived inputs belong in the client.
const archive = JSON.parse(
  readFileSync(new URL("./cadences.json", import.meta.url)),
)
const rows = []
for (let first = 256; first < 265; first++) {
  const band = []
  for (const id of bandWindows(first)) {
    const scans = section(archive, id)
    await verifyBytes(id, Buffer.from(JSON.stringify(scans)))
    band.push({ id, scans })
  }
  for (const { id, scans } of band) {
    const result = checkedCadence(scans, id)
    if (!result.hits) continue
    const report = interferenceReport(id, band)
    const lines = tracks(scans, id)
    if (
      lines.length !== result.hits ||
      report.candidates.length !== result.hits
    )
      throw Error("Unexpected retained hit count")
    rows.push({
      id,
      key: identity(id).key,
      otherSequences: report.comparisonDirections,
      hits: report.candidates.map((hit, i) => {
        const line = lines[i]
        if (
          line.freq !== hit.frequencyMHz ||
          line.drift !== hit.driftHzPerSecond ||
          line.snr !== hit.snr
        )
          throw Error("Misaligned cadence diagnostics")
        const { any, control } = hit.sensitivity.find(
          (s) => s.toleranceHz === 600,
        )
        const r = line.residuals
        const round = (x) => Number(x.toFixed(2))
        return {
          frequencyMHz: line.freq,
          driftHzPerSecond: line.drift,
          snr: line.snr,
          matchesWithin600Hz: any,
          controlMatchesWithin600Hz: control,
          controlMatchesWithin100Hz: hit.sensitivity.find(
            (s) => s.toleranceHz === 100,
          ).control,
          controlMatchesWithin10Hz: hit.sensitivity.find(
            (s) => s.toleranceHz === 10,
          ).control,
          nearbyMedian: hit.nearbyMedian,
          rmsHz: r
            ? {
                listed: round(r.listed),
                stationary: round(r.stationary),
                reversed: round(r.reversed),
                ambiguous: r.ambiguous,
              }
            : null,
        }
      }),
    })
  }
}
const file = new URL("./radio-diagnostics.json", import.meta.url)
const output =
  JSON.stringify(
    rows.sort((a, b) => a.id - b.id),
    null,
    2,
  ) + "\n"
if (
  process.argv[1] &&
  process.argv[2] === "--write" &&
  pathToFileURL(process.argv[1]).href === import.meta.url
)
  writeFileSync(file, output)
else if (readFileSync(file, "utf8").replaceAll("\r\n", "\n") !== output)
  throw Error(
    "Radio diagnostics differ from archived data. Check the inputs and run node build-diagnostics.mjs --write.",
  )
