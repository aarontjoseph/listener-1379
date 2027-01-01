import {
  archive,
  compare,
  hostFor,
  rangeFor,
  targets,
  total,
} from "./cadence.mjs"
import hashes from "./window-hashes.json" with { type: "json" }
import { same } from "./replay.mjs"

export const archiveReportLimit = 1024 * 1024

// Compare with a freshly completed nine-band survey. File contents never
// choose an observation, URL, or the measurements displayed to the pilot.
export function checkArchive(text, reports) {
  if (new TextEncoder().encode(text).length > archiveReportLimit)
    throw Error("Choose a full comparison up to 1 MiB.")
  let rows
  try {
    rows = JSON.parse(text)
  } catch {
    throw Error("Could not read the comparison JSON.")
  }
  if (!Array.isArray(rows) || rows.length !== reports.length)
    throw Error("Expected a full comparison with " + reports.length + " windows containing retained hits.")
  const mismatch = reports.find((r, i) => !same(r, rows[i]))
  if (mismatch)
    throw Error("Comparison differs at window " + mismatch.window + ". Check the measurements, order and release.")
  const hits = reports.reduce((n, r) => n + r.candidates.length, 0)
  return "Reproduced " + hits + " retained hits in " + reports.length + " windows from all nine bands."
}

const halfWidthHz = 600
const offsetsHz = [
  -15000, -12000, -9000, -6000, -3000, 0, 3000, 6000, 9000, 12000, 15000,
]

export function bandWindows(id) {
  if (!Number.isInteger(id) || id < 256 || id >= total)
    throw Error("Choose a cadence window.")
  const start = 256 + ((id - 256) % 9)
  return targets.map((_, i) => start + i * 9)
}

// Give every eligible first-pointing hit perfect repeats. Control lists
// stay intact, so even these ideal tracks can fail the off-target check.
export function recoveryReport(band) {
  const expected = bandWindows(band[0]?.id)
  if (
    band.length !== expected.length ||
    band.some((row, i) => row.id !== expected[i])
  )
    throw Error("Expected a complete band in catalog order.")
  const windows = band.map(({ id, scans }) => {
    const first = scans[0]
    const observed = compare(scans, id)
    const ideal = scans.map((scan, i) => {
      if (i !== 2 && i !== 4) return scan
      const seconds = (scan.mjd - first.mjd) * 86400
      return {
        ...scan,
        hits: first.hits.map(([f, drift, snr]) => [
          f + (drift * seconds) / 1e6,
          drift,
          snr,
        ]),
      }
    })
    const simulated = compare(ideal, id)
    // Negative control: give each first hit an exact off-target match.
    const contaminated = ideal.slice()
    contaminated[1] = { ...ideal[1], hits: first.hits }
    const leaked = compare(contaminated, id).hits
    if (
      leaked ||
      simulated.recurring !== observed.input ||
      simulated.hits < observed.hits
    )
      throw Error("Recovery check failed.")
    return {
      window: id + 1,
      sha256: hashes[id],
      host: observed.host,
      input: observed.input,
      observedRepeats: observed.recurring,
      observedRetained: observed.hits,
      idealVetoed: simulated.vetoed,
      idealRetained: simulated.hits,
      contaminatedRetained: leaked,
    }
  })
  const lowMHz = rangeFor(expected[0])
  return {
    method: "cadence-ideal-repeat-1",
    source: archive,
    lowMHz,
    highMHz: lowMHz + 100,
    limitations:
      "Synthetic repeats of archived hits. Tests the control veto conditional on the first hit list, not telescope sensitivity, signal origin or life.",
    windows,
  }
}

// Match integer Hz at the archive's six-decimal MHz precision. Count a
// direction once per band even if several rows or pointings match.
export function surroundings(frequencyMHz, others) {
  const hz = Math.round(frequencyMHz * 1e6)
  const buckets = offsetsHz.map((offsetHz) => ({ offsetHz, hosts: new Set() }))
  const matches = []
  for (const { id, scans } of others) {
    const host = hostFor(id)
    for (const [index, scan] of scans.entries()) {
      let nearest,
        rows = 0
      for (const [frequency, drift, snr] of scan.hits) {
        const deltaHz = Math.round(frequency * 1e6) - hz
        if (Math.abs(deltaHz) > 15600) continue
        const bucket = buckets[Math.round(deltaHz / 3000) + 5]
        if (Math.abs(deltaHz - bucket.offsetHz) > halfWidthHz) continue
        bucket.hosts.add(host)
        if (bucket.offsetHz !== 0) continue
        rows++
        if (!nearest || Math.abs(deltaHz) < Math.abs(nearest.deltaHz))
          nearest = {
            frequencyMHz: frequency,
            deltaHz,
            driftHzPerSecond: drift,
            snr,
          }
      }
      if (nearest)
        matches.push({
          host,
          window: id + 1,
          pointing: index + 1,
          role: index % 2 ? "control" : "target",
          mjd: scan.mjd,
          rows,
          nearest,
        })
    }
  }
  const nearby = buckets
    .filter((b) => b.offsetHz !== 0)
    .map((b) => ({ offsetHz: b.offsetHz, directions: b.hosts.size }))
  const ordered = nearby.map((b) => b.directions).sort((a, b) => a - b)
  return {
    frequencyMHz,
    sensitivity: [10, 100, halfWidthHz].map((toleranceHz) => {
      const within = matches.filter(
        (m) => Math.abs(m.nearest.deltaHz) <= toleranceHz,
      )
      const count = (rows) => new Set(rows.map((m) => m.host)).size
      return {
        toleranceHz,
        any: count(within),
        target: count(within.filter((m) => m.role === "target")),
        control: count(within.filter((m) => m.role === "control")),
      }
    }),
    nearbyMedian: (ordered[4] + ordered[5]) / 2,
    nearby,
    matches,
  }
}

export function interferenceReport(id, band) {
  const ids = bandWindows(id)
  if (
    band.length !== ids.length ||
    band.some((row, i) => row.id !== ids[i] || row.scans.length !== 6)
  )
    throw Error("Incomplete or misaligned comparison band.")
  const source = band.find((row) => row.id === id)
  const others = band.filter((row) => row !== source)
  const retained = []
  const measurement = compare(source.scans, id, retained)
  return {
    schema: "listener-interference-1",
    archive,
    host: hostFor(id),
    window: id + 1,
    startMHz: rangeFor(id),
    halfWidthHz,
    comparisonDirections: others.length,
    inputs: ids.map((w) => ({
      window: w + 1,
      host: hostFor(w),
      sha256: hashes[w],
    })),
    measurement,
    candidates: retained.map(([frequency, drift, snr]) => ({
      driftHzPerSecond: drift,
      snr,
      ...surroundings(frequency, others),
    })),
    limitations:
      "Observed frequencies only. Different epochs, no motion correction or statistical significance. A match can be interference or chance. A missing match cannot establish a celestial source.",
  }
}
