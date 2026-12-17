import { manifest } from "./campaigns.mjs"
import { count } from "./science.mjs"
import { same } from "./replay.mjs"

// Check the entire file before permitting even the first observation request.
export function prepareRegistry({ results, ...header }) {
  const { windows } = manifest()
  if (
    !same({ ...header, results: [] }, registry([])) ||
    !Array.isArray(results) ||
    !results.length ||
    results.length > windows.length
  )
    throw Error("Invalid registry")
  let last = -1
  return results.map((row) => {
    const { id, repeatChecks } = row
    if (
      !Number.isInteger(id) ||
      id <= last ||
      id >= windows.length ||
      !Number.isInteger(repeatChecks) ||
      repeatChecks < 0 ||
      repeatChecks > 3
    )
      throw Error("Invalid row")
    last = id
    const measurement = project(windows[id], row.measurement)
    if (
      (!measurement.hits && repeatChecks) ||
      !same(row, { ...windows[id], measurement, repeatChecks })
    )
      throw Error("Invalid record")
    return {
      id,
      power: id < count,
      matches: (actual) => same(measurement, actual),
    }
  })
}

// Rebuild labels from release metadata. Never copy arbitrary run properties.
function project(window, result) {
  const power = window.id < count
  const method = power ? "persistent-1" : "cadence-1"
  const fields = power
    ? ["channel", "frequency", "score", "persistent", "hits"]
    : ["input", "recurring", "vetoed", "hits", "frequency", "drift", "snr"]
  const measurement = power ? { method } : { method, host: window.host }
  if (
    result?.method !== method ||
    (!power && result.host !== window.host) ||
    !Number.isSafeInteger(result.hits) ||
    result.hits < 0
  )
    throw Error("Invalid result for window " + window.window)
  for (const field of fields) {
    const value = result[field]
    if (
      !Number.isFinite(value) &&
      !(
        value === null &&
        !power &&
        ["frequency", "drift", "snr"].includes(field)
      )
    )
      throw Error("Invalid measurement for window " + window.window)
    measurement[field] = value
  }
  return measurement
}

export function registry(runs) {
  const { campaigns, windows } = manifest()
  const groups = new Map()
  for (const { id, player, points, result } of runs) {
    if (
      !Number.isInteger(id) ||
      !windows[id] ||
      typeof player !== "string" ||
      !player
    )
      throw Error("Invalid network record.")
    const measurement = project(windows[id], result)
    const group = groups.get(id) ?? { measurement, pilots: new Set(), first: 0 }
    if (
      JSON.stringify(group.measurement) !== JSON.stringify(measurement) ||
      group.pilots.has(player) ||
      group.pilots.size >= 4 ||
      ![10, 25].includes(points)
    )
      throw Error("Conflicting submissions for window " + (id + 1))
    group.pilots.add(player)
    if (points === 10) group.first++
    groups.set(id, group)
  }
  const results = []
  for (const window of windows) {
    const group = groups.get(window.id)
    if (!group) continue
    if (group.first !== 1 || (group.pilots.size > 1 && !group.measurement.hits))
      throw Error("Invalid verification history for window " + window.window)
    results.push({
      ...window,
      measurement: group.measurement,
      repeatChecks: group.pilots.size - 1,
    })
  }
  return {
    schema: "listener-registry-1",
    campaigns,
    caution:
      "Checks repeat the same archived observation. A flag does not identify the signal source.",
    results,
  }
}
