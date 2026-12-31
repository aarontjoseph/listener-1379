import radioStars from "./radio-stars.json" with { type: "json" }
export const archive = "https://zenodo.org/records/7600403"
export const targets = ["51 Peg", "Gl 49", ...radioStars.map((s) => s.hostname)]
export const total = 256 + 9 * targets.length
export function hostFor(id) {
  return id < 256 ? "HIP 35136" : targets[Math.floor((id - 256) / 9)]
}
// Local log summaries supply a shortlist only. Resolve measurements from
// the current network before attempting to reserve any window.
export function fleetFlags(packet) {
  const { uniqueWindows, firstPassWindows, repeatedWindows, flaggedWindows,
    flagsWithoutLoggedRepeat: flags } = packet
  const check = ok => { if (!ok) throw Error("Invalid fleet summary") }
  check(packet.schema === "listener-fleet-summary-1" && Array.isArray(flags))
  for (const n of [uniqueWindows, firstPassWindows, repeatedWindows, flaggedWindows])
    check(Number.isInteger(n) && n >= 0 && n <= total)
  check(firstPassWindows <= uniqueWindows && flaggedWindows <= uniqueWindows &&
    uniqueWindows <= firstPassWindows + repeatedWindows &&
    flags.length === flaggedWindows - repeatedWindows)
  const selected = new Map()
  let previous = 0
  for (const { window, host, hits } of flags) {
    check(Number.isInteger(window) && window > previous && window <= total &&
      host === hostFor(window - 1) && Number.isSafeInteger(hits) && hits > 0)
    previous = window
    selected.set(window - 1, hits)
  }
  return selected
}
export function radioPlan(hosts) {
  const names = new Set(hosts)
  const selected = [hostFor(0), ...targets].filter(name => names.has(name))
  if (!selected.length || selected.length !== names.size)
    throw Error("Unknown or empty radio selection.")
  return { schema: "listener-radio-targets-1", hosts: selected }
}
export function parseRadioPlan(text) {
  const value = JSON.parse(text)
  if (!Array.isArray(value?.hosts) || Object.keys(value).length !== 2)
    throw Error("Invalid radio plan.")
  const { schema, hosts } = radioPlan(value.hosts)
  if (value.schema !== schema || hosts.length !== value.hosts.length ||
      hosts.some((host, i) => host !== value.hosts[i]))
    throw Error("Invalid radio plan.")
  return new Set(hosts)
}
// Count a band once, even if multiple pilots are checking it.
export function nextPrimary(occupied, host, range = { start: 0, end: total }, allowed) {
  const used = new Map()
  const free = new Map()
  for (let id = range.start; id < range.end; id++) {
    const name = hostFor(id)
    if (allowed && !allowed.has(name)) continue
    if (host !== undefined && host !== name) continue
    if (occupied.has(id)) used.set(name, (used.get(name) || 0) + 1)
    else if (!free.has(name)) free.set(name, id)
  }
  let best,
    fewest = Infinity
  for (const [name, id] of free) {
    const assigned = used.get(name) || 0
    if (assigned < fewest) {
      best = id
      fewest = assigned
    }
  }
  return best
}
export function rangeFor(id) {
  return 1026 + 100 * ((id - 256) % 9)
}
export function windowLabel(id) {
  return (
    hostFor(id) + " · " + rangeFor(id) + "–" + (rangeFor(id) + 100) + " MHz"
  )
}
export function section(collections, id) {
  if (!Number.isInteger(id) || id < 256 || id >= total)
    throw Error("Invalid cadence")
  const low = rangeFor(id)
  // Include padding for drift estimates and control checks on either side of a window.
  return collections[Math.floor((id - 256) / 9)].map((scan) => ({
    ...scan,
    hits: scan.hits.filter(([f]) => f >= low - 0.02 && f < low + 100.02),
  }))
}
// Test eligibility in the original MHz coordinates, before rounding offsets
// for display. A control hit inside both veto intervals counts only once.
function repeats([f, d, s], predicted, drift) {
  return Math.abs(f - predicted) <= 0.0002 &&
    Math.abs(d - drift) <= 0.15 && s >= 10
}
function vetoes([f], predicted, freq) {
  return Math.abs(f - predicted) <= 0.0006 || Math.abs(f - freq) <= 0.0006
}
export function compare(scans, id, retained) {
  const low = rangeFor(id)
  let input = 0,
    recurring = 0,
    vetoed = 0,
    hits = 0,
    peak = null,
    top = null
  for (const hit of scans[0].hits) {
    const [freq, drift, snr] = hit
    if (
      freq < low ||
      freq >= low + 100 ||
      snr < 10 ||
      Math.abs(drift) < 0.01 ||
      Math.abs(drift) > 4
    )
      continue
    input++
    if (!top || snr > top[2]) top = hit
    const predicted = (i) =>
      freq + (drift * (scans[i].mjd - scans[0].mjd) * 86400) / 1e6
    const repeated = [2, 4].every((i) =>
      scans[i].hits.some((hit) => repeats(hit, predicted(i), drift)),
    )
    if (!repeated) continue
    recurring++
    if (
      [1, 3, 5].some((i) =>
        scans[i].hits.some((hit) => vetoes(hit, predicted(i), freq)),
      )
    ) {
      vetoed++
      continue
    }
    retained?.push(hit)
    hits++
    if (!peak || snr > peak[2]) peak = hit
  }
  const [frequency, drift, snr] = peak || top || [null, null, null]
  return {
    method: "cadence-1",
    host: hostFor(id),
    input,
    recurring,
    vetoed,
    hits,
    frequency,
    drift,
    snr,
  }
}
export function describe(id, r) {
  return (
    windowLabel(id) +
    " · " +
    r.input +
    " initial hits, " +
    r.recurring +
    " repeated across three pointings, " +
    r.vetoed +
    " rejected by control observations. " +
    r.hits +
    " remain." +
    (r.frequency === null
      ? ""
      : (r.hits ? " Strongest remaining" : " Strongest initial") +
        " hit " +
        r.frequency +
        " MHz · S/N " +
        r.snr.toFixed(1) +
        " · " +
        r.drift +
        " Hz/s.")
  )
}
export function tracks(scans, id) {
  const retained = []
  const result = compare(scans, id, retained)
  if (!retained.length && result.frequency !== null)
    retained.push([result.frequency, result.drift, result.snr])
  return retained.map(([freq, drift, snr]) => {
    const offsets = scans.map((scan, i) => {
      const expected = drift * (scan.mjd - scans[0].mjd) * 86400
      const predicted = freq + expected / 1e6
      const neighbors = scan.hits
        .map((hit) => ({
          hz: (hit[0] - freq) * 1e6, drift: hit[1], snr: hit[2],
          qualifies: !i
            ? hit[0] === freq && hit[1] === drift && hit[2] === snr
            : i % 2 ? vetoes(hit, predicted, freq) : repeats(hit, predicted, drift),
        }))
        .filter(
          (hit) =>
            Math.abs(hit.hz) <= 2000 || Math.abs(hit.hz - expected) <= 2000,
        )
      const nearest = neighbors
        .filter(
          (hit) =>
            i % 2 || (Math.abs(hit.drift - drift) <= 0.15 && hit.snr >= 10),
        )
        .sort(
          (a, b) => Math.abs(a.hz - expected) - Math.abs(b.hz - expected),
        )[0]
      const matches = neighbors.filter((hit) => hit.qualifies).length
      return { expected, nearest, neighbors, matches }
    })
    const inconsistent = offsets
      .filter((_, i) => i === 2 || i === 4)
      .some(
        (row) =>
          row.nearest &&
          row.nearest.hz * row.expected < 0 &&
          Math.abs(row.nearest.hz) > 3,
      )
    // Hold the chosen associations fixed across all three diagnostic predictions.
    const later = [offsets[2], offsets[4]]
    const rms = (scale) =>
      Math.sqrt(
        later.reduce(
          (sum, row) => sum + (row.nearest.hz - scale * row.expected) ** 2,
          0,
        ) / later.length,
      )
    const residuals =
      result.hits && later.every((r) => r.matches)
        ? {
            listed: rms(1),
            reversed: rms(-1),
            stationary: rms(0),
            ambiguous: later.some((row) => row.matches > 1),
          }
        : null
    return { freq, drift, snr, offsets, inconsistent, residuals }
  })
}
