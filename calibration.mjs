import { width, rows, count, method, crossings, sha } from "./science.mjs"
import { verifyBytes } from "./replay.mjs"
import { intervals, intervalMethod } from "./interval.mjs"

export const version = "injection-1"
export const levels = [10, 25, 50, 100]
export const durations = [rows, Math.floor(rows / 2)]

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
  const channels = Array.from(
    { length: 4 },
    (_, i) => id * width + i * 64 + ((id * 37 + 17) % 64),
  )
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
  return {
    version,
    method,
    sourceSha256: sha,
    windowSha256: hash,
    ...simulate(new Float32Array(bytes), id),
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
