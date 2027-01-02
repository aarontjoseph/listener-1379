// Fold only after the time-domain search. A catalog period is an input to this check.
export function fold(
  depths: { time: number; depth: number }[],
  period: number,
  minutes: number,
  fixed?: number,
) {
  if (
    !(period > 0) ||
    !Number.isFinite(period) ||
    !Number.isFinite(minutes) ||
    minutes < 10
  )
    throw Error("Invalid reference period or duration")
  const count = Math.min(
    500,
    Math.max(12, Math.round((period * 1440 * 2) / minutes)),
  )
  const groups = Array.from({ length: count }, () => [] as number[])
  for (const d of depths)
    groups[Math.floor(((d.time / period) % 1) * count)].push(d.depth)
  const bins = groups.map((g) => (g.length >= 3 ? median(g) : null))
  if (
    fixed !== undefined &&
    (!Number.isInteger(fixed) || fixed < 0 || fixed >= count)
  )
    throw Error("Invalid reference phase")
  const peak =
    fixed ??
    bins.reduce<number>(
      (best, x, i) => (x !== null && (best < 0 || x > bins[best]!) ? i : best),
      -1,
    )
  if (peak < 0 || bins[peak] === null)
    return { bins, peak: -1, depth: 0, cycles: 0 }
  const cycles = new Set(
    depths
      .filter((d) => Math.floor(((d.time / period) % 1) * count) === peak)
      .map((d) => Math.floor(d.time / period)),
  )
  return { bins, peak, depth: bins[peak]!, cycles: cycles.size }
}

// Compare with a fresh phase search without changing the fixed-phase test.
// As in fold(), the first deepest sampled bin wins a tie.
export function phaseComparison(bins: (number | null)[], reference: number) {
  const fixed = bins[reference]
  if (!Number.isInteger(reference) || fixed == null || !Number.isFinite(fixed))
    return null
  let strongest = -1, depth = -Infinity, ties = 0, sampled = 0
  for (const [index, value] of bins.entries()) {
    if (value === null) continue
    if (!Number.isFinite(value)) return null
    sampled++
    if (value > depth) {
      strongest = index
      depth = value
      ties = 1
    } else if (value === depth) ties++
  }
  const distance = Math.abs(strongest - reference)
  return {
    strongest, ties, sampled, depthPpm: depth, gainPpm: depth - fixed,
    separationBins: Math.min(distance, bins.length - distance),
  }
}

// Compare pooled phase bins, not individual visits. Each unordered pair of
// opposite phases occurs once. Folding the index modulo half the grid also
// wraps the exclusion zone around both the reference and its control.
export function phaseBackground(bins: readonly (number | null)[], reference: number) {
  const half = bins.length / 2
  const excludedRadius = 5
  if (!Number.isInteger(half) || !Number.isInteger(reference) ||
      reference < 0 || reference >= bins.length ||
      bins.some(value => value !== null && !Number.isFinite(value))) return null
  const opposite = (reference + half) % bins.length
  const a = bins[reference], b = bins[opposite]
  if (a == null || b == null) return null
  const referenceGapPpm = Math.abs(a - b)
  if (!Number.isFinite(referenceGapPpm)) return null
  const alternatives = []
  let missing = 0
  for (let i = 0; i < half; i++) {
    const offset = Math.abs(i - reference % half)
    if (Math.min(offset, half - offset) <= excludedRadius) continue
    const left = bins[i], right = bins[i + half]
    if (left == null || right == null) {
      missing++
      continue
    }
    const gap = Math.abs(left - right)
    if (!Number.isFinite(gap)) return null
    alternatives.push(gap)
  }
  if (!alternatives.length) return null
  return {
    excludedRadius, referenceGapPpm, compared: alternatives.length, missing,
    atLeastReference: alternatives.filter(gap => gap >= referenceGapPpm).length,
    medianGapPpm: median(alternatives),
    maxGapPpm: Math.max(...alternatives),
  }
}

// Sector 1 supplies only the phase index. A strong dip in one follow-up
// cannot compensate for a weak or reversed contrast in the other.
export function repeatedContrast(
  a: readonly (number | null)[],
  b: readonly (number | null)[],
  reference: number,
) {
  const half = a.length / 2
  const excludedRadius = 5
  if (a.length !== b.length || !Number.isInteger(half) ||
      !Number.isInteger(reference) || reference < 0 || reference >= a.length ||
      [a, b].some(row => row.some(v => v !== null && !Number.isFinite(v)))) return null
  function contrast(i: number) {
    const j = (i + half) % a.length
    const x = a[i], y = a[j], u = b[i], v = b[j]
    if (x == null || y == null || u == null || v == null) return null
    return Math.min(x - y, u - v)
  }
  const minimumPpm = contrast(reference)
  if (minimumPpm === null || !Number.isFinite(minimumPpm)) return null
  let compared = 0, missing = 0, atLeastReference = 0
  // Signed contrasts give the two orientations of a pair different meanings.
  for (let i = 0; i < a.length; i++) {
    const offset = Math.abs(i % half - reference % half)
    if (Math.min(offset, half - offset) <= excludedRadius) continue
    const value = contrast(i)
    if (value === null) { missing++; continue }
    if (!Number.isFinite(value)) return null
    compared++
    if (value >= minimumPpm) atLeastReference++
  }
  return compared ? { minimumPpm, compared, missing, atLeastReference, excludedRadius } : null
}

// Pair each reference visit with the following half-orbit, even across phase zero.
export function pairedVisits(
  depths: { time: number; depth: number }[],
  period: number,
  count: number,
  phase: number,
) {
  if (
    !Number.isFinite(period) ||
    period <= 0 ||
    !Number.isSafeInteger(count) ||
    count < 2 ||
    count % 2 ||
    !Number.isInteger(phase) ||
    phase < 0 ||
    phase >= count
  )
    throw Error("Invalid phase grid")
  const visits = new Map<number, [number[], number[]]>()
  for (const { time, depth } of depths) {
    const orbit = time / period
    const offset = Math.floor((orbit % 1) * count) - phase
    if (offset !== 0 && Math.abs(offset) !== count / 2) continue
    const cycle = Math.floor(orbit) - Number(offset < 0)
    if (!visits.has(cycle)) visits.set(cycle, [[], []])
    visits.get(cycle)![offset === 0 ? 0 : 1].push(depth)
  }
  const pairs = []
  for (const [cycle, [ref, control]] of visits) {
    if (ref.length < 3 || control.length < 3) continue
    const reference = median(ref),
      opposite = median(control)
    pairs.push({ cycle, reference, opposite, difference: reference - opposite })
  }
  return {
    pairs,
    deeper: pairs.filter((p) => p.difference > 0).length,
    contrast: pairs.length ? median(pairs.map((p) => p.difference)) : null,
  }
}

// Sensitivity of the fixed-phase comparison, derived from the existing
// tess-phase-2 pairs. Omit a full pair, never an individual flux sample.
export function visitSensitivity(pairs: ReturnType<typeof pairedVisits>["pairs"]) {
  if (pairs.length < 2 || pairs.some((p) =>
    !Number.isSafeInteger(p.cycle) || !Number.isFinite(p.reference) ||
    !Number.isFinite(p.opposite) || !Number.isFinite(p.difference) ||
    p.difference !== p.reference - p.opposite
  )) return null
  const ordered = [...pairs].sort((a, b) => a.difference - b.difference)
  // Removing a value at or before the new upper middle shifts its index
  // by one in the original sorted array. This also handles tied values.
  const middle = Math.floor((ordered.length - 1) / 2)
  const low = ordered[middle].difference
  const high = ordered[middle + 1].difference
  return {
    low,
    high,
    omissions: pairs.map((p) => ({
      ...p,
      remainingMedian: p.difference <= low ? high : low,
    })),
  }
}

type Observation = LightCurve & {
  host: string
  tic: number
  sector: number
  sha: string
  url: string
}
export function compareSectors(
  host: keyof typeof photometry,
  curves: Observation[],
) {
  const p = photometry[host]
  if (curves.length !== 3) throw Error("Missing TESS sector")
  let phase: number | undefined
  return curves.map((curve, i) => {
    if (
      curve.host !== host ||
      curve.tic !== p.tic ||
      curve.sector !== [1, 27, 28][i] ||
      (i > 0 && !(curve.time[0] > curves[i - 1].time.at(-1)!))
    )
      throw Error("Unexpected TESS target or sector")
    const { dips, depths } = dimming(curve, p.minutes)
    const folded = fold(depths, p.period, p.minutes, phase)
    if (folded.peak < 0)
      throw Error("Insufficient measurements at the reference phase")
    phase = folded.peak
    const control = (phase + folded.bins.length / 2) % folded.bins.length
    if (!Number.isInteger(control))
      throw Error("Half-orbit control needs even bins")
    return {
      ...folded,
      sector: curve.sector,
      sha: curve.sha,
      url: curve.url,
      count: curve.time.length,
      dips: dips.length,
      control,
      opposite: folded.bins[control],
      visits: pairedVisits(depths, p.period, folded.bins.length, phase),
    }
  })
}
export type LightCurve = { time: number[]; flux: number[] }
export type Dip = { time: number; depth: number; score: number }
export const photometry = {
  "HD 39091": {
    tic: 261136679,
    minutes: 150,
    planet: "π Men c",
    period: 6.267823,
  },
  "LHS 3844": {
    tic: 410153553,
    minutes: 30,
    planet: "LHS 3844 b",
    period: 0.462929709,
  },
}
export function hasLightCurve(host: string): host is keyof typeof photometry {
  return Object.hasOwn(photometry, host)
}
function median(v: number[]) {
  const sorted = v.slice().sort((a, b) => a - b)
  return sorted[Math.floor(v.length / 2)]
}
// Window centers are sampled at the original two-minute cadence. Skip gaps.
export function dimming({ time, flux }: LightCurve, minutes: number) {
  const n = time.length,
    width = minutes / 1440
  if (n !== flux.length || !Number.isFinite(minutes) || minutes < 10)
    throw Error("Invalid curve or duration")
  const prefix = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) {
    if (
      !(flux[i] > 0) ||
      !Number.isFinite(flux[i]) ||
      !Number.isFinite(time[i]) ||
      (i > 0 && time[i] <= time[i - 1])
    )
      throw Error("Invalid sample")
    prefix[i + 1] = prefix[i] + flux[i]
  }
  const bounds = [-2, -1, -0.5, 0.5, 1, 2],
    index = bounds.map(() => 0)
  const depths: { time: number; depth: number }[] = []
  for (const t of time) {
    for (let j = 0; j < bounds.length; j++)
      while (index[j] < n && time[index[j]] < t + width * bounds[j]) index[j]++
    function mean(k: number) {
      const a = index[k],
        b = index[k + 1]
      return b - a >= (minutes / 2) * 0.8
        ? (prefix[b] - prefix[a]) / (b - a)
        : NaN
    }
    const base = (mean(0) + mean(4)) / 2,
      depth = (1 - mean(2) / base) * 1e6
    if (Number.isFinite(depth)) depths.push({ time: t, depth })
  }
  const dips: Dip[] = []
  if (!depths.length) return { dips, depths }
  const center = median(depths.map((d) => d.depth))
  const sigma = Math.max(
    1,
    1.4826 * median(depths.map((d) => Math.abs(d.depth - center))),
  )
  for (const d of depths.slice().sort((a, b) => b.depth - a.depth)) {
    const score = (d.depth - center) / sigma
    if (score < 5) break
    if (d.depth > 0 && !dips.some((p) => Math.abs(p.time - d.time) < 2 * width))
      dips.push({ ...d, score })
  }
  dips.sort((a, b) => a.time - b.time)
  return { dips, depths }
}
