import { manifest, identity } from "./campaigns.mjs"
import { count, width, rows, mhz, source } from "./science.mjs"
import { same, verifyBytes } from "./replay.mjs"

export function tracePacket(id, channel, trace) {
  if (
    !Number.isInteger(id) ||
    id < 0 ||
    id >= count ||
    !Number.isInteger(channel) ||
    Math.floor(channel / width) !== id
  )
    throw Error("Invalid trace channel")
  return {
    schema: "listener-channel-trace-1",
    ...identity(id),
    source,
    window: id + 1,
    channel,
    frequencyMHz: mhz(channel),
    description:
      "Zero-based rows. Baseline is the upper median of 256 powers. Bright means power / baseline >= 1.25. No source identification.",
    trace,
  }
}

export const traceBytes = width * rows * 4
export async function verifyTrace(packet, buffer) {
  const { channel, window, trace, ...meta } = packet
  const id = window - 1
  if (
    !(buffer instanceof ArrayBuffer) ||
    buffer.byteLength !== traceBytes ||
    !Array.isArray(trace) ||
    trace.length !== rows ||
    !same({ ...meta, channel, window, trace: [] }, tracePacket(id, channel, []))
  )
    throw Error("Invalid trace metadata")
  await verifyBytes(id, buffer)
  // Independent of the plot's typed-array calculation. Decode each
  // little-endian integration explicitly and sort ordinary numbers.
  const data = new DataView(buffer)
  let brightRows = 0
  for (let row = 0; row < rows; row++) {
    const values = Array.from({ length: width }, (_, i) =>
      data.getFloat32(4 * (row * width + i), true),
    )
    const power = values[channel % width]
    const baseline = values.sort((a, b) => a - b)[width / 2]
    const ratio = power / baseline
    const bright = ratio >= 1.25
    if (!same(trace[row], { row, power, baseline, ratio, bright }))
      throw Error("Trace mismatch")
    if (bright) brightRows++
  }
  return { window, channel, verifiedRows: rows, brightRows }
}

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

// Registry repeat plans carry measurements, never scheduling authority.
// Live pilot history determines which of these windows can be claimed.
export function registryFlags(packet) {
  return new Map(
    prepareRegistry(packet)
      .filter((_, i) => packet.results[i].measurement.hits > 0)
      .map(({ id, matches }) => [id, matches]),
  )
}

// Each export is a snapshot, not a list of independent pilots. A repeat
// appearing in two snapshots must never count as two independent checks.
export function mergeRegistries(inputs) {
  if (!Array.isArray(inputs) || !inputs.length || inputs.length > 32)
    throw Error("Invalid file count")
  const { windows } = manifest()
  const unique = new Map()
  let overlaps = 0
  for (const input of inputs) {
    prepareRegistry(input)
    for (const { id, measurement, repeatChecks } of input.results) {
      const prior = unique.get(id)
      if (prior) {
        if (!same(prior.measurement, measurement))
          throw Error("Conflicting measurements")
        overlaps++
        prior.repeatChecks = Math.max(prior.repeatChecks, repeatChecks)
      } else
        unique.set(id, {
          ...windows[id],
          measurement: project(windows[id], measurement),
          repeatChecks,
        })
    }
  }
  const packet = registry([])
  packet.results = [...unique.values()].sort((a, b) => a.id - b.id)
  return { packet, overlaps, files: inputs.length }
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
