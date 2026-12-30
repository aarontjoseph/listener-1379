import { identity } from "./campaigns.mjs"
import { band, source, sha, count } from "./science.mjs"
import { pulseOmissions, simultaneousPulses, timeSeries } from "./methods.ts"
import { same, verifyBytes } from "./replay.mjs"

export const pulseReportLimit = 512 * 1024

export function pulseReport(windows) {
  const result = simultaneousPulses(windows)
  return {
    method: "lighthouse-1",
    omissionMethod: "pulse-omission-1",
    omissionUnits:
      "Blocks 1 to 8 each contain 32 consecutive channels in stored order. Below lists omissions losing the crossing. Flat lists unassessable omissions.",
    source,
    sourceSha256: sha,
    units:
      "One-based frequency windows, zero-based time samples. Scores are robust deviations from median mean power.",
    threshold: 8,
    scale: 1.4826,
    limitations:
      "Same recording. No dispersion correction. Shared crossings can reflect interference, gain changes or glitches.",
    ...result,
    windows: result.windows.map((row, i) => ({
      ...row,
      band: band(windows[i].id),
      sha256: identity(windows[i].id).windowSha256,
      gpuVerified: windows[i].gpuVerified,
      means: windows[i].values,
      omissions: windows[i].omissions,
    })),
  }
}

// Check the entire range before allowing any reads. Only numeric IDs
// select observations. File-supplied locations are never followed.
export function readPulseReport(text) {
  if (new TextEncoder().encode(text).length > pulseReportLimit) throw Error()
  const report = JSON.parse(text)
  const rows = report?.windows
  if (!Array.isArray(rows) || ![1, 2, 4, 8, 16].includes(rows.length)) throw Error()
  const windows = rows.map((row, i) => {
    const n = row?.window
    if (!Number.isInteger(n) || n < 1 || n > count || n !== rows[0].window + i ||
        typeof row.gpuVerified !== "boolean" || !Array.isArray(row.omissions) ||
        !Array.isArray(row.means) || row.means.length !== 273 || !row.means.every(Number.isFinite))
      throw Error()
    return { id: n - 1, values: row.means, gpuVerified: row.gpuVerified, omissions: row.omissions }
  })
  if (!same(pulseReport(windows), report)) throw Error()
  return report
}

export async function reproducePulses(text, read, signal) {
  const report = readPulseReport(text)
  const windows = []
  for (const row of report.windows) {
    signal?.throwIfAborted()
    const id = row.window - 1
    const bytes = await read(id)
    signal?.throwIfAborted()
    await verifyBytes(id, bytes)
    const data = new Float32Array(bytes)
    windows.push({ id, values: timeSeries(data), omissions: pulseOmissions(data), gpuVerified: false })
  }
  signal?.throwIfAborted()
  // A participant's GPU execution cannot be established from a JSON file.
  // Compare all scientific fields and leave local device claims unset.
  for (const row of report.windows) row.gpuVerified = false
  if (!same(pulseReport(windows), report)) throw Error()
  return windows
}
