// Fold only after the time-domain search. A catalog period is an input to this check.
export function fold(
  depths: { time: number; depth: number }[],
  period: number,
  minutes: number,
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
  const peak = bins.reduce<number>(
    (best, x, i) => (x !== null && (best < 0 || x > bins[best]!) ? i : best),
    -1,
  )
  if (peak < 0) return { bins, peak, depth: 0, cycles: 0 }
  const cycles = new Set(
    depths
      .filter((d) => Math.floor(((d.time / period) % 1) * count) === peak)
      .map((d) => Math.floor(d.time / period)),
  )
  return { bins, peak, depth: bins[peak]!, cycles: cycles.size }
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
