import { count, width, rows, mhz } from "./science.mjs"

export const intervalMethod = "interval-1"
export const span = 91,
  minimum = 73

// Count bright rows in every possible interval. Keep one best interval
// per channel, choosing the earliest when several counts tie.
export function intervals(samples, id, record = false) {
  if (
    !Number.isInteger(id) ||
    id < 0 ||
    id >= count ||
    !(samples instanceof Float32Array) ||
    samples.length !== rows * width ||
    !samples.every(Number.isFinite)
  )
    throw Error("Invalid interval input")
  const ring = new Uint8Array(span * width)
  const mask = record ? new Uint8Array(rows * width) : null
  const current = new Uint16Array(width),
    best = new Uint16Array(width),
    starts = new Uint16Array(width)
  for (let t = 0; t < rows; t++) {
    const row = samples.subarray(t * width, (t + 1) * width)
    const baseline = row.slice().sort()[width / 2]
    if (!(baseline > 0)) throw Error("Invalid baseline")
    const offset = (t % span) * width
    for (let c = 0; c < width; c++) {
      const bright = Number(row[c] >= 1.25 * baseline)
      if (mask) mask[t * width + c] = bright
      current[c] += bright - ring[offset + c]
      ring[offset + c] = bright
      if (t >= span - 1 && current[c] > best[c]) {
        best[c] = current[c]
        starts[c] = t - span + 1
      }
    }
  }
  const hits = []
  for (let c = 0; c < width; c++)
    if (best[c] >= minimum) {
      const channel = id * width + c
      const trace = mask
        ? Array.from({ length: rows }, (_, t) => mask[t * width + c]).join("")
        : undefined
      hits.push({
        channel,
        frequency: mhz(channel),
        first: starts[c] + 1,
        last: starts[c] + span,
        bright: best[c],
        trace,
      })
    }
  return hits
}
