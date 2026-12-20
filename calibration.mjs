import {
  width,
  rows,
  count,
  method,
  crossings,
  sha,
  channelProfile,
  mhz,
} from "./science.mjs"
import { verifyBytes } from "./replay.mjs"
import { intervals, intervalMethod, minimum, span } from "./interval.mjs"

export const version = "injection-1"
export const levels = [10, 25, 50, 100]
export const durations = [rows, Math.floor(rows / 2)]
export const timingVersion = "onset-1"

// Grid positions begin at zero-based windows 2, 6, ... 254.
export const gridIds = Array.from({ length: count / 4 }, (_, i) => 2 + 4 * i)
export async function gridCheck(id, previous, current) {
  if (!gridIds.includes(id)) throw Error("Expected a grid window.")
  const hashes = await Promise.all([
    verifyBytes(id - 1, previous),
    verifyBytes(id, current),
  ])
  const before = new Float32Array(previous)
  const original = new Float32Array(current)
  const band = new Float32Array(rows * width)
  const channel = id * width
  const comparisons = [0, 64, 128, 192].map((offset) => {
    // Shift within each integration separately. Wrapping across time
    // would change the baseline and the sample being measured.
    for (let t = 0; t < rows; t++) {
      const start = t * width
      const end = start + width
      band.set(before.subarray(end - offset, end), start)
      band.set(original.subarray(start, end - offset), start + offset)
    }
    const profile = channelProfile(band)
    const neighbors = []
    for (let i = 1; i < 64; i++)
      if (profile[offset + i].qualifies) neighbors.push(channel + i)
    return {
      offset,
      firstChannel: channel - offset,
      ...profile[offset],
      neighbors,
    }
  })
  return {
    version: "grid-shift-1",
    method,
    sourceSha256: sha,
    window: id + 1,
    inputHashes: hashes,
    channel,
    frequencyMHz: mhz(channel),
    comparisons,
  }
}

function positions(id) {
  return Array.from(
    { length: 4 },
    (_, i) => id * width + i * 64 + ((id * 37 + 17) % 64),
  )
}

// Raising one sample can move the row's upper median only as far as
// the next order statistic. Round the planted power as in a float32 copy.
export function plantedBright(value, median, next, percent) {
  const planted = Math.fround(value + (median * percent) / 100)
  const updated =
    value <= median ? Math.min(next, Math.max(median, planted)) : median
  return Number(planted >= 1.25 * updated)
}

export function timing(samples, id) {
  const control = crossings(samples, id)
  const existing = intervals(samples, id)
  const channels = positions(id).filter(
    (c) =>
      !control.channels.includes(c) &&
      !existing.some((hit) => hit.channel === c),
  )
  const baseline = Array.from({ length: rows }, (_, t) => {
    const row = samples.slice(t * width, (t + 1) * width).sort()
    return [row[width / 2], row[width / 2 + 1]]
  })
  const duration = durations[1],
    starts = rows - duration + 1
  const trials = []
  for (const channel of channels) {
    const values = baseline.map(
      (_, t) => samples[t * width + (channel % width)],
    )
    const original = values.map((v, i) => Number(v >= 1.25 * baseline[i][0]))
    for (const percent of levels) {
      const added = values.map((v, i) =>
        plantedBright(v, baseline[i][0], baseline[i][1], percent),
      )
      const sums = new Uint16Array(rows + 1)
      let trace = ""
      for (let start = 0; start < starts; start++) {
        let found = false
        for (let t = 0; t < rows; t++) {
          sums[t + 1] =
            sums[t] +
            (t >= start && t < start + duration ? added[t] : original[t])
          if (t + 1 >= span && sums[t + 1] - sums[t + 1 - span] >= minimum) {
            found = true
            break
          }
        }
        trace += found ? "1" : "0"
      }
      trials.push({ channel, percent, trace })
    }
  }
  return {
    version: timingVersion,
    method: intervalMethod,
    window: id + 1,
    duration,
    starts,
    channels,
    trials,
  }
}

export function summarizeTiming(reports) {
  return levels.map((percent) => {
    let positions = 0,
      always = 0,
      sometimes = 0,
      recovered = 0
    const counts = Array(rows - durations[1] + 1).fill(0)
    for (const report of reports)
      for (const trial of report.trials) {
        if (trial.percent !== percent) continue
        positions++
        if (!trial.trace.includes("0")) always++
        else if (trial.trace.includes("1")) sometimes++
        for (let i = 0; i < counts.length; i++)
          if (trial.trace[i] === "1") {
            counts[i]++
            recovered++
          }
      }
    return {
      percent,
      positions,
      always,
      sometimes,
      never: positions - always - sometimes,
      recovered,
      attempts: counts.length * positions,
      counts,
    }
  })
}

export function simulate(samples, id) {
  if (
    !Number.isInteger(id) ||
    id < 0 ||
    id >= count ||
    !(samples instanceof Float32Array) ||
    samples.length !== width * rows ||
    !samples.every(Number.isFinite)
  )
    throw Error("Invalid calibration input")
  const control = crossings(samples, id)
  const intervalHits = intervals(samples, id, true)
  const medians = Array.from(
    { length: rows },
    (_, t) => samples.slice(t * width, (t + 1) * width).sort()[width / 2],
  )
  // Rotate the offset once per window, sampling each channel position
  // equally over the archive. Never substitute a quieter position.
  const channels = positions(id)
  const trials = []
  for (const channel of channels) {
    if (control.channels.includes(channel)) continue
    for (const duration of durations)
      for (const percent of levels) {
        const injected = samples.slice()
        for (let t = 0; t < duration; t++) {
          injected[t * width + (channel % width)] +=
            (medians[t] * percent) / 100
        }
        const measured = crossings(injected, id)
        const recovered = measured.channels.includes(channel)
        const interval = intervalHits.some((hit) => hit.channel === channel)
          ? null
          : intervals(injected, id).some((hit) => hit.channel === channel)
        trials.push({
          interval,
          channel,
          duration,
          percent,
          recovered,
          strongest: recovered && measured.result.channel === channel,
        })
      }
  }
  return {
    window: id + 1,
    channels,
    control: control.channels,
    originalHits: control.details,
    intervalHits,
    intervalMethod,
    trials,
  }
}

export async function calibrate(bytes, id) {
  const hash = await verifyBytes(id, bytes)
  const samples = new Float32Array(bytes)
  return {
    version,
    method,
    sourceSha256: sha,
    windowSha256: hash,
    ...simulate(samples, id),
    timing: timing(samples, id),
  }
}

export function summarize(reports) {
  const totals = durations.flatMap((duration) =>
    levels.map((percent) => ({
      duration,
      percent,
      attempts: 0,
      recovered: 0,
      strongest: 0,
      paired: 0,
      persistentFound: 0,
      intervalFound: 0,
      either: 0,
    })),
  )
  for (const report of reports)
    for (const trial of report.trials) {
      const row = totals.find(
        (r) => r.duration === trial.duration && r.percent === trial.percent,
      )
      row.attempts++
      if (trial.recovered) row.recovered++
      if (trial.strongest) row.strongest++
      if (typeof trial.interval === "boolean") {
        row.paired++
        if (trial.recovered) row.persistentFound++
        if (trial.interval) row.intervalFound++
        if (trial.interval || trial.recovered) row.either++
      }
    }
  return totals
}
