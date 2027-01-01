import diagnostics from "./radio-diagnostics.json" with { type: "json" }
import comparison from "./grid-comparison.json" with { type: "json" }
import { count, width } from "./science.mjs"

export const byId = new Map(diagnostics.map((row) => [row.id, row]))

function gridCounts(channel: number) {
  const i = comparison.recordings[0].grid.findIndex(
    (g) => g.channel === channel,
  )
  if (i < 0) return
  const other = comparison.recordings.slice(1).map((r) => r.grid[i])
  if (
    other.length !== 2 ||
    other.some(
      (g) =>
        g?.channel !== channel ||
        g.passed.length !== comparison.offsets.length ||
        !g.passed.every((v) => typeof v === "boolean"),
    )
  )
    return
  return other.map((g) => g.passed.filter(Boolean).length)
}

export function gridContext(channel: number) {
  const counts = gridCounts(channel)
  if (!counts) return
  const [target, control] = counts
  return (
    "At this frequency, HIP 28267 passed " +
    target +
    "/4 band placements and its off-target pointing passed " +
    control +
    "/4 using the first 232 rows. Different epoch and sampling. These are not controls for HIP 35136. Check interference before interpreting recurrence."
  )
}

// Shared by private AI review filters and browser/CPU stop rules. It never
// changes the detector, credit, verification claims or the original flag.
export function archiveMatch(
  id: number,
  result: { hits: number; channel?: number },
): "quiet" | "matched" | "unmatched" | "unknown" {
  if (!result.hits) return "quiet"
  if (id < count) {
    const peak = result.channel
    if (peak === undefined || Math.floor(peak / width) !== id) return "unknown"
    const counts = gridCounts(peak)
    if (!counts) return "unknown"
    return counts.some((n) => n > 0) ? "matched" : "unmatched"
  }
  const row = byId.get(id)
  if (!row || row.hits.length !== result.hits) return "unknown"
  return row.hits.some((h) => h.controlMatchesWithin10Hz === 0)
    ? "unmatched"
    : "matched"
}

// A qualifying hit may differ from the headline peak for this window.
export function wideControlHits(id: number, result: { hits: number }) {
  const row = byId.get(id)
  if (id < count || !row || row.hits.length !== result.hits) return []
  return row.hits.filter((hit) => hit.controlMatchesWithin100Hz === 0)
}

const controlOrder = ["no-control-100", "unmatched", "matched", "unknown"] as const
export function controlReason(id: number, result?: { hits: number; channel?: number }) {
  if (!result || !result.hits) return "unknown"
  if (wideControlHits(id, result).length) return "no-control-100"
  const match = archiveMatch(id, result)
  return match === "quiet" ? "unknown" : match
}

// Stable ordering keeps the usual fewest-checks / oldest-first tie break.
// These tiers describe comparisons, never a probability or a detection.
export function prioritizeControls(
  ids: number[],
  results: ReadonlyMap<number, { hits: number; channel?: number }>,
) {
  return ids.map(id => ({ id, tier: controlOrder.indexOf(controlReason(id, results.get(id))) }))
    .sort((a, b) => a.tier - b.tier)
    .map(row => row.id)
}

// A control-filtered map must rank the qualifying hit itself. Require the
// archived headline measurement to agree before joining diagnostic rows.
export function widePeak(id: number, result: {
  hits: number; snr: number | null; frequency: number | null; drift: number | null
}) {
  const row = byId.get(id)
  if (!row?.hits.length || row.hits.length !== result.hits) return
  const top = row.hits.reduce((a, b) => b.snr > a.snr ? b : a)
  if (top.snr !== result.snr || top.frequencyMHz !== result.frequency ||
      top.driftHzPerSecond !== result.drift) return
  const eligible = wideControlHits(id, result)
  if (!eligible.length) return
  const best = eligible.reduce((a, b) => b.snr > a.snr ? b : a)
  return {
    id, snr: best.snr, frequencyMHz: best.frequencyMHz,
    controls600: best.controlMatchesWithin600Hz,
  }
}

// A stricter follow-up selection for cadence data only. Keep the standard
// 10 Hz archive label unchanged for reports, scoring and default comparisons.
export function matchesRepeat(
  filter: "matched" | "unmatched" | "unknown" | "no-control-100",
  id: number,
  result: { hits: number; channel?: number },
) {
  if (filter !== "no-control-100") return archiveMatch(id, result) === filter
  return wideControlHits(id, result).length > 0
}
