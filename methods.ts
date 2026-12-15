export type Band = {
  centralwavelng: number
  bandwidth: number
  plntransdep: number
  plntransdeperr1: number
}
function median(values: number[]) {
  const a = values.slice().sort((x, y) => x - y)
  if (!a.length) throw Error("No valid samples")
  return (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2
}
export function spectrum(data: Band[]) {
  function band(lo: number, hi: number) {
    const points = data.filter(
      (d) => d.centralwavelng >= lo && d.centralwavelng < hi,
    )
    if (!points.length) throw Error("Missing reference band")
    return median(points.map((d) => d.plntransdep)) * 1e4
  }
  const left = band(4.05, 4.15),
    right = band(4.5, 4.6),
    center = band(4.25, 4.35)
  return { left, right, center, difference: center - (left + right) / 2 }
}
// Widths and centers are expressed in nm to keep the interval edges exact.
export function spectralChecks(data: Band[]) {
  if (
    data.some(
      (p, i) =>
        !Number.isFinite(p.centralwavelng) ||
        (i > 0 && p.centralwavelng <= data[i - 1].centralwavelng) ||
        !Number.isFinite(p.plntransdep) ||
        !Number.isFinite(p.plntransdeperr1) ||
        p.plntransdeperr1 <= 0,
    )
  )
    throw Error("Invalid wavelength, depth or uncertainty")
  function weighted(points: Band[]) {
    let weight = 0,
      depth = 0,
      wavelength = 0
    for (const p of points) {
      const w = 1 / (p.plntransdeperr1 * 10000) ** 2
      weight += w
      depth += w * p.plntransdep * 10000
      wavelength += w * p.centralwavelng
    }
    return {
      depthPpm: depth / weight,
      wavelengthUm: wavelength / weight,
      errorPpm: 1 / Math.sqrt(weight),
    }
  }
  function contrast(groups: Band[][]) {
    const [left, feature, right] = groups.map(weighted)
    const t =
      (feature.wavelengthUm - left.wavelengthUm) /
      (right.wavelengthUm - left.wavelengthUm)
    const baseline = (1 - t) * left.depthPpm + t * right.depthPpm
    return {
      contrastPpm: feature.depthPpm - baseline,
      errorPpm: Math.hypot(
        feature.errorPpm,
        (1 - t) * left.errorPpm,
        t * right.errorPpm,
      ),
    }
  }
  return [60, 100, 140].map((widthNm) => {
    const bands = [4100, 4300, 4550].map((center) => {
      const lowUm = (center - widthNm / 2) / 1000,
        highUm = (center + widthNm / 2) / 1000
      const points = data.filter(
        (p) => p.centralwavelng >= lowUm && p.centralwavelng < highUm,
      )
      if (points.length < 2) throw Error("Need at least two samples per band")
      return { lowUm, highUm, points }
    })
    const groups = bands.map((b) => b.points)
    const omissions = groups.flat().map((p) => ({
      omittedUm: p.centralwavelng,
      contrastPpm: contrast(groups.map((g) => g.filter((q) => q !== p)))
        .contrastPpm,
    }))
    const values = omissions.map((o) => o.contrastPpm)
    return {
      widthNm,
      bands: bands.map(({ points, ...bounds }) => ({
        ...bounds,
        count: points.length,
        ...weighted(points),
      })),
      ...contrast(groups),
      omissions,
      minPpm: Math.min(...values),
      maxPpm: Math.max(...values),
    }
  })
}
export function color(w3: number, w4: number, u3: number, u4: number) {
  return {
    value: w3 - w4,
    error: Math.hypot(u3, u4),
    relative: 10 ** (0.4 * (w3 - w4)),
  }
}
export function trajectory(e: number, q: number) {
  if (!Number.isFinite(e) || !Number.isFinite(q) || e < 0 || q <= 0)
    throw Error("Invalid orbit")
  const bound = e < 1
  const a = e === 1 ? null : q / (1 - e)
  const track = []
  for (let i = -180; i <= 180; i++) {
    const theta = (i * Math.PI) / 180,
      r = (q * (1 + e)) / (1 + e * Math.cos(theta))
    if (r > 0 && r < 4) track.push([r * Math.cos(theta), r * Math.sin(theta)])
  }
  return { track, a, bound }
}
export function pulse(values: number[]) {
  if (values.length < 8 || !values.every(Number.isFinite))
    throw Error("Provide at least eight finite measurements.")
  const middle = median(values),
    mad = median(values.map((v) => Math.abs(v - middle)))
  if (!mad) return { score: 0, hits: [], flat: true }
  const score = values.map((v) => (v - middle) / (1.4826 * mad))
  const hits = score.flatMap((v, i) => (v >= 8 ? [i] : []))
  return { score: Math.max(...score), hits, flat: false }
}
export function timeSeries(data: Float32Array) {
  if (data.length !== 256 * 273) throw Error("Incomplete GBT slice.")
  const means = []
  for (let i = 0; i < 273; i++) {
    let sum = 0
    for (let j = 0; j < 256; j++) sum += data[i * 256 + j]
    means.push(sum / 256)
  }
  return means
}
export function coincidences(
  rows: { host: string; frequency: number }[],
  hz: number,
) {
  return rows.map((row) => ({
    ...row,
    others: [
      ...new Set(
        rows
          .filter(
            (r) =>
              r.host !== row.host &&
              Math.abs(r.frequency - row.frequency) * 1e6 <= hz,
          )
          .map((r) => r.host),
      ),
    ],
  }))
}
