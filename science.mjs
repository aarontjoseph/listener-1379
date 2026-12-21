export const source =
  "https://raw.githubusercontent.com/UCBerkeleySETI/breakthrough/9fbb457da1c1404495927c2527542b25d788a616/GBT/filterbank_tutorial/blc04_guppi_57563_69862_HIP35136_0011.gpuspec.0002.fil"
export const sha =
  "d0b41cf5d38b4128cf569f8c3d7d053ca923c7f5a1537a534b4a475e348dc688"
export const method = "persistent-1",
  width = 256,
  rows = 273,
  count = 256
export const mhz = (channel) =>
  1501.4634132385254 - channel * 0.00286102294921875
export const band = (id) =>
  [mhz((id + 1) * width - 1), mhz(id * width)]
    .map((f) => f.toFixed(3))
    .join(" – ") + " MHz"
function median(array) {
  return array.slice().sort()[array.length >> 1]
}
export function analyze(samples, id) {
  return screen(samples, id)
}
// Calibration needs every threshold crossing, including those below the peak.
export function crossings(samples, id) {
  const channels = []
  const details = []
  const result = screen(samples, id, (channel, score, persistent) => {
    channels.push(channel)
    details.push({
      channel,
      frequency: mhz(channel),
      score: +score.toFixed(2),
      persistent,
    })
  })
  return { channels, result, details }
}
// Retain subthreshold values for comparison across shifted bands.
export function channelProfile(samples) {
  const measurements = []
  screen(samples, 0, undefined, (c, score, persistent, qualifies) => {
    measurements[c] = { score: +score.toFixed(2), persistent, qualifies }
  })
  return measurements
}
function screen(samples, id, onHit, onChannel) {
  if (samples.length !== width * rows) throw Error("Incomplete observation")
  const powers = new Float64Array(width),
    above = new Uint16Array(width)
  for (let i = 0; i < rows; i++) {
    const row = samples.subarray(i * width, (i + 1) * width)
    const base = median(row)
    if (!(base > 0)) throw Error("Invalid baseline")
    for (let c = 0; c < width; c++) {
      const ratio = row[c] / base
      powers[c] += ratio / rows
      if (ratio >= 1.25) above[c]++
    }
  }
  const center = median(powers),
    mad = median(powers.map((x) => Math.abs(x - center)))
  const scores = powers.map((v) => (v - center) / Math.max(1.4826 * mad, 0.001))
  let peak = 0,
    hits = 0
  for (let c = 0; c < width; c++) {
    const qualifies = above[c] >= rows * 0.6 && scores[c] >= 8
    onChannel?.(c, scores[c], above[c], qualifies)
    if (qualifies) {
      hits++
      onHit?.(id * width + c, scores[c], above[c])
    }
    if (
      (qualifies || !hits) &&
      ((hits === 1 && qualifies) || scores[c] > scores[peak])
    )
      peak = c
  }
  const channel = id * width + peak
  return {
    method,
    channel,
    frequency: mhz(channel),
    score: +scores[peak].toFixed(2),
    persistent: above[peak],
    hits,
  }
}
// Diagnostic only. Keep the immutable persistent-1 score contract.
export function channelTrace(samples, id, channel) {
  if (
    !Number.isInteger(id) ||
    id < 0 ||
    id >= count ||
    !Number.isInteger(channel) ||
    Math.floor(channel / width) !== id ||
    !(samples instanceof Float32Array) ||
    samples.length !== rows * width ||
    !samples.every(Number.isFinite)
  )
    throw Error("Invalid channel trace")
  return Array.from({ length: rows }, (_, row) => {
    const values = samples.subarray(row * width, (row + 1) * width)
    const baseline = median(values)
    if (!(baseline > 0)) throw Error("Invalid baseline")
    const power = values[channel % width]
    const ratio = power / baseline
    return { row, power, baseline, ratio, bright: ratio >= 1.25 }
  })
}
export function stability(samples, channel) {
  return peakTiming(samples, channel).thirds
}
export function peakTiming(samples, channel) {
  if (samples.length !== width * rows) throw Error("Incomplete observation")
  if (!Number.isInteger(channel) || channel < 0 || channel >= width * count)
    throw Error("Invalid peak channel")
  const thirds = [0, 0, 0]
  let runs = 0,
    streak = 0,
    longest = 0,
    startRow = null
  for (let t = 0; t < rows; t++) {
    const row = samples.subarray(t * width, (t + 1) * width)
    const base = median(row)
    if (!(base > 0)) throw Error("Invalid baseline")
    if (row[channel % width] / base >= 1.25) {
      thirds[Math.floor(t / 91)]++
      if (!streak) runs++
      streak++
      if (streak > longest) {
        longest = streak
        startRow = t - streak + 1
      }
    } else streak = 0
  }
  return { thirds, runs, longest, startRow, onGrid: channel % 1024 === 512 }
}
// Descriptive pattern measured in this release, never a scoring or veto rule.
const gridNote =
  "This peak lies on a repeating grid (channel 512 plus multiples of 1,024). It includes 62 of 63 flagged window peaks in this recording. Check for instrumental effects."
export function describeTiming({ runs, longest, startRow, onGrid }) {
  if (!runs) return "No peak samples reached the power threshold."
  const span =
    longest === 1
      ? "row " + startRow
      : "rows " + startRow + "–" + (startRow + longest - 1)
  return (
    runs +
    (runs === 1 ? " interval" : " intervals") +
    " at or above 1.25× the row median. Longest stretch · " +
    longest +
    (longest === 1 ? " sample" : " samples") +
    " (" +
    span +
    ", zero-based)." +
    (onGrid ? " " + gridNote : "")
  )
}
export function timingContext({ thirds, runs, longest, startRow, onGrid }) {
  return {
    aboveThresholdByThird: thirds,
    archiveGrid: onGrid ? gridNote : undefined,
    peakIntervals: {
      threshold: "at least 1.25 times each row median",
      runs,
      longestSamples: longest,
      firstLongestStartRowZeroBased: startRow,
    },
  }
}
