import { identity } from "./campaigns.mjs"
import { band, source, sha, count } from "./science.mjs"
import { pulseOmissions, simultaneousPulses, timeSeries } from "./methods.ts"
import { same, verifyBytes } from "./replay.mjs"

export const pulseReportLimit = 512 * 1024
export const pulseBatchLimit = 4 * 1024 * 1024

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

function collectReports(texts) {
  if (!texts.length || texts.length > count) throw Error()
  let bytes = 0, duplicates = 0
  const rows = new Map()
  const alreadyShared = new Set()
  for (const text of texts) {
    bytes += new TextEncoder().encode(text).length
    if (bytes > pulseBatchLimit) throw Error()
    const report = readPulseReport(text)
    for (const event of report.events)
      if (event.windows.length > 1) alreadyShared.add(event.sample)
    for (const row of report.windows) {
      // The submitting device cannot be verified. Different GPU settings
      // are compatible only when every measurement and omission agrees.
      row.gpuVerified = false
      const previous = rows.get(row.window)
      if (previous) {
        if (!same(previous, row)) throw Error()
        duplicates++
      } else rows.set(row.window, row)
    }
  }
  const numbers = [...rows.keys()].sort((a, b) => a - b)
  return { numbers, duplicates, rows, alreadyShared }
}

export function previewPulses(texts) {
  const { numbers, duplicates } = collectReports(texts)
  return { numbers, duplicates }
}

export async function reproducePulseBatch(texts, read, signal) {
  const { numbers, duplicates, rows, alreadyShared } = collectReports(texts)
  const windows = []
  const bySample = new Map()
  for (const number of numbers) {
    signal?.throwIfAborted()
    const id = number - 1
    const bytes = await read(id)
    signal?.throwIfAborted()
    await verifyBytes(id, bytes)
    const data = new Float32Array(bytes)
    const window = { id, values: timeSeries(data), omissions: pulseOmissions(data), gpuVerified: false }
    const measured = pulseReport([window]).windows[0]
    if (!same(measured, rows.get(number))) throw Error()
    windows.push(window)
    for (const sample of measured.hits) {
      if (!bySample.has(sample)) bySample.set(sample, [])
      bySample.get(sample).push(number)
    }
  }
  signal?.throwIfAborted()
  const events = Array.from(bySample, ([sample, windows]) => ({ sample, windows }))
    .sort((a, b) => a.sample - b.sample)
  const shared = events.filter(event => event.windows.length > 1)
  const summary = {
    method: "lighthouse-batch-1", sourceSha256: sha, reports: texts.length,
    windows: numbers, duplicates, events, shared: shared.length,
    sharedOnlyAfterMerge: shared.filter(e => !alreadyShared.has(e.sample)).map(e => e.sample),
    gpuExecutionVerified: false,
  }
  return { windows, summary }
}

export async function reproducePulses(text, read, signal) {
  return (await reproducePulseBatch([text], read, signal)).windows
}
