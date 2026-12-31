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
export const wiseHeader =
  "designation,w3mpro,w4mpro,w3sigmpro,w4sigmpro,cc_flags,ph_qual,w3sat,w4sat"
export const wiseExample =
  wiseHeader + "\nJ081824.16-123806.1,4.082,3.696,0.015,0.021,0000,BBAA,0,0"
export function screenInfrared(csv: string) {
  // This narrow format accepts the documented numeric/flag columns only.
  const cells = (line: string) =>
    line.split(",", 12).map((v) =>
      v
        .trim()
        .replace(/^"([^"]*)"$/, "$1")
        .trim(),
    )
  if (csv.length > 1048576) throw Error("Choose a CSV up to 1 MiB.")
  const [first, ...lines] = csv.trim().split(/\r?\n/)
  if (!lines.length || lines.length > 5000)
    throw Error("Provide 1 to 5,000 source rows.")
  const header = cells(first).map((k) => k.toLowerCase())
  const columns = wiseHeader.split(",")
  const indices = columns.map((k) => header.indexOf(k))
  if (
    new Set(header).size !== header.length ||
    indices.includes(-1) ||
    header.some((k) => !columns.includes(k) && k !== "ra" && k !== "dec")
  )
    throw Error(
      "Use the listed columns once each. Only ra and dec are optional extras.",
    )
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  const rows = lines.map((line) => {
    const values = cells(line)
    if (values.length !== header.length)
      throw Error("Inconsistent CSV row length.")
    const row = indices.map((i) => values[i])
    if (seen.has(row[0])) duplicates.add(row[0])
    seen.add(row[0])
    return row
  })
  const excluded = {
    designation: 0,
    duplicate: 0,
    flags: 0,
    saturation: 0,
    photometry: 0,
  }
  const numeric = (s: string) =>
    /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s) ? Number(s) : NaN
  const sources = []
  for (const [designation, w3, w4, u3, u4, flags, quality, s3, s4] of rows) {
    if (!/^J\d{6}\.\d{2}[+-]\d{6}\.\d$/.test(designation)) {
      excluded.designation++
      continue
    }
    if (duplicates.has(designation)) {
      excluded.duplicate++
      continue
    }
    if (flags !== "0000" || !/^[A-Z]{2}AA$/.test(quality)) {
      excluded.flags++
      continue
    }
    if (numeric(s3) !== 0 || numeric(s4) !== 0) {
      excluded.saturation++
      continue
    }
    const [w3mpro, w4mpro, w3sigmpro, w4sigmpro] = [w3, w4, u3, u4].map(numeric)
    const c = color(w3mpro, w4mpro, w3sigmpro, w4sigmpro)
    const lower = c.value - 3 * c.error
    const upper = c.value + 3 * c.error
    const minRatio = 10 ** (0.4 * lower)
    const maxRatio = 10 ** (0.4 * upper)
    if (
      !(w3sigmpro > 0 && w4sigmpro > 0) ||
      !(minRatio > 0 && Number.isFinite(maxRatio))
    ) {
      excluded.photometry++
      continue
    }
    sources.push({
      designation,
      w3mpro,
      w4mpro,
      w3sigmpro,
      w4sigmpro,
      cc_flags: flags,
      ph_qual: quality,
      w3sat: 0,
      w4sat: 0,
      colorMag: c.value,
      errorMag: c.error,
      lowerMag: lower,
      upperMag: upper,
      relativeRatio: c.relative,
      minRatio,
      maxRatio,
    })
  }
  sources.sort(
    (a, b) =>
      b.lowerMag - a.lowerMag || (a.designation < b.designation ? -1 : 1),
  )
  return {
    method: "afterglow-color-1",
    inputRows: rows.length,
    excluded,
    sources,
    redAcrossRange: sources.filter((s) => s.lowerMag > 0).length,
    limits:
      "Three independent-error units either side of W3 minus W4. No stellar model, origin inference or contamination correction.",
  }
}
// Var(W3 − W4) = u3² + u4² − 2ρu3u4. Positive errors make the
// lower endpoint monotone in ρ. Evaluate the extrema without squaring.
export function infraredSensitivity(report: ReturnType<typeof screenInfrared>) {
  const sources = report.sources.map((s, i) => {
    const minLowerMag = s.colorMag - 3 * (s.w3sigmpro + s.w4sigmpro)
    const maxLowerMag = s.colorMag - 3 * Math.abs(s.w3sigmpro - s.w4sigmpro)
    return {
      ...s, independentRank: i + 1, minLowerMag, maxLowerMag,
      positive: minLowerMag > 0 ? "always" : maxLowerMag > 0 ? "sometimes" : "never",
    }
  }).sort((a, b) => b.minLowerMag - a.minLowerMag ||
    (a.designation < b.designation ? -1 : 1))
  const always = sources.filter(s => s.positive === "always").length
  const sometimes = sources.filter(s => s.positive === "sometimes").length
  return {
    method: "afterglow-correlation-1",
    baseline: report.method,
    limits: "Strictly positive W3 minus W4 lower bound at three error units. " +
      "Minimum at correlation -1, maximum at +1. Hypothetical correlations only. " +
      "No systematic error model, photosphere fit or significance claim.",
    always, sometimes, never: sources.length - always - sometimes,
    sources,
  }
}
export const originalOrbit = Object.freeze({
  object: "1I",
  solution: 16,
  epochJD: 2458080.5,
  source: "https://ssd-api.jpl.nasa.gov/sbdb.api?sstr=1I&full-prec=true",
  e: 1.201133796102373,
  eError: 0.000021064,
  qAU: 0.2559115812959116,
  qErrorAU: 0.0000066635,
})
function radius(e: number, q: number, theta: number) {
  return (q * (1 + e)) / (1 + e * Math.cos(theta))
}
export function trajectory(e: number, q: number) {
  if (!Number.isFinite(e) || !Number.isFinite(q) || e < 0 || q <= 0)
    throw Error("Invalid orbit")
  const bound = e < 1
  const a = e === 1 ? null : q / (1 - e)
  const track = []
  for (let i = -180; i <= 180; i++) {
    const theta = (i * Math.PI) / 180,
      r = radius(e, q, theta)
    if (r > 0 && r < 4) track.push([r * Math.cos(theta), r * Math.sin(theta)])
  }
  return { track, a, bound }
}

export function orbitChecks(angleDeg: number) {
  if (!Number.isInteger(angleDeg) || Math.abs(angleDeg) > 120)
    throw Error("Choose a whole angle from −120 to 120 degrees.")
  const theta = (angleDeg * Math.PI) / 180
  const { e, qAU, eError, qErrorAU } = originalOrbit
  function sample(e: number, qAU: number) {
    const r = radius(e, qAU, theta)
    return {
      e,
      qAU,
      inverseAxisPerAU: (1 - e) / qAU,
      radiusAU: r,
      xAU: r * Math.cos(theta),
      yAU: r * Math.sin(theta),
    }
  }
  const checks = [1, 3].map((multiplier) => {
    const corners = [-1, 1].flatMap((i) =>
      [-1, 1].map((j) =>
        sample(e + i * multiplier * eError, qAU + j * multiplier * qErrorAU),
      ),
    )
    const range = (key: "inverseAxisPerAU" | "radiusAU" | "e") => {
      const values = corners.map((c) => c[key])
      return [Math.min(...values), Math.max(...values)]
    }
    return {
      multiplier,
      corners,
      eccentricity: range("e"),
      inverseAxisPerAU: range("inverseAxisPerAU"),
      radiusAU: range("radiusAU"),
    }
  })
  return {
    method: "drifter-geometry-1",
    input: originalOrbit,
    angleDeg,
    nominal: sample(e, qAU),
    hypothetical: [sample(1, qAU), sample(0.75, qAU)],
    checks,
    limits:
      "Two-body geometry at a common angle from perihelion. Independent parameter bounds without covariance or perturbations. No time prediction or origin inference.",
  }
}
export const orbitReportLimit = 32 * 1024
export function reproduceOrbit(text: string) {
  if (new TextEncoder().encode(text).length > orbitReportLimit) throw Error("Report too large")
  const saved = JSON.parse(text)
  const expected = orbitChecks(saved?.angleDeg)
  // Trigonometric functions can differ slightly across browser engines.
  // Keep source fields and discrete inputs exact. Compare every derived
  // coordinate and range against the locally recomputed values.
  function matches(actual: unknown, ref: unknown, derived = false): boolean {
    if (ref === actual) return true
    if (typeof ref === "number")
      return derived && typeof actual === "number" && Math.abs(actual - ref) <= 1e-12
    if (!ref || !actual || typeof ref !== "object" || typeof actual !== "object" ||
        Array.isArray(ref) !== Array.isArray(actual)) return false
    return Object.keys(ref).length === Object.keys(actual).length &&
      Object.entries(ref).every(([key, value]) => Object.hasOwn(actual, key) &&
        matches((actual as Record<string, unknown>)[key], value,
          derived || ["radiusAU", "xAU", "yAU"].includes(key)))
  }
  if (!matches(saved, expected)) throw Error("Orbit report differs")
  checkOrbitGeometry(expected)
  return expected
}
// Reconstruct the reciprocal radius from the half-angle identity, without
// calling the forward conic sampler. Check the direction separately.
export function checkOrbitGeometry(report: ReturnType<typeof orbitChecks>) {
  const theta = report.angleDeg * Math.PI / 180
  const c2 = Math.cos(theta / 2) ** 2
  const s2 = Math.sin(theta / 2) ** 2
  const points = [report.nominal, ...report.hypothetical,
    ...report.checks.flatMap(check => check.corners)]
  for (const p of points) {
    const r = 1 / (c2 / p.qAU + s2 * p.inverseAxisPerAU / (1 + p.e))
    if (!(r > 0 && Math.abs(r - p.radiusAU) <= 1e-12 &&
        Math.abs(Math.hypot(p.xAU, p.yAU) - r) <= 1e-12 &&
        Math.abs(Math.atan2(p.yAU, p.xAU) - theta) <= 1e-12))
      throw Error("Orbit geometry mismatch")
  }
}
export function reproduceOrbitBatch(texts: readonly string[]) {
  if (!texts.length || texts.length > 241) throw Error("Choose 1 to 241 reports")
  const rows = new Map<number, number>()
  for (const text of texts) {
    const report = reproduceOrbit(text)
    rows.set(report.angleDeg, report.nominal.radiusAU)
  }
  const angles = [...rows.keys()].sort((a, b) => a - b)
  return {
    method: "drifter-geometry-1",
    solution: originalOrbit.solution,
    duplicates: texts.length - angles.length,
    anglesDeg: angles,
    oppositePairs: angles.filter(angle => angle > 0 && rows.has(-angle)).length,
    nominalRadiusRangeAU: [Math.min(...rows.values()), Math.max(...rows.values())],
    limits: "Same JPL solution at different angles. No independent observations or timing information.",
  }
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
// Retest only original crossings, recomputing the baseline and MAD each time.
export function pulseOmissions(data: Float32Array) {
  const means = timeSeries(data)
  const hits = pulse(means).hits.map((sample) => ({
    sample,
    below: [] as number[],
    flat: [] as number[],
  }))
  if (!hits.length) return hits
  for (let block = 0; block < 8; block++) {
    const reduced = means.map((mean, t) => {
      let removed = 0
      for (let c = 0; c < 32; c++) removed += data[t * 256 + block * 32 + c]
      return (mean * 256 - removed) / 224
    })
    const check = pulse(reduced)
    for (const row of hits) {
      if (check.flat) row.flat.push(block + 1)
      else if (!check.hits.includes(row.sample)) row.below.push(block + 1)
    }
  }
  return hits
}
export function simultaneousPulses(series: { id: number; values: number[] }[]) {
  if (!series.length) throw Error("No windows selected")
  const bySample = new Map<number, number[]>()
  const windows = series.map(({ id, values }, i) => {
    if (
      !Number.isInteger(id) ||
      id < 0 ||
      id >= 256 ||
      values.length !== 273 ||
      (i > 0 && id !== series[i - 1].id + 1)
    )
      throw Error("Expected consecutive GBT windows of 273 samples")
    const { hits, score, flat } = pulse(values)
    for (const index of hits) {
      if (!bySample.has(index)) bySample.set(index, [])
      bySample.get(index)!.push(id + 1)
    }
    return { window: id + 1, score, flat, hits }
  })
  const events = Array.from(bySample, ([sample, windows]) => ({
    sample,
    windows,
  })).sort((a, b) => a.sample - b.sample)
  return {
    windows,
    events,
    shared: events.filter((e) => e.windows.length > 1).length,
  }
}
export function gpuAgrees(reference: number[], output: number[] | null) {
  return (
    output !== null &&
    output.length === reference.length &&
    output.every(
      (v, i) =>
        Number.isFinite(v) &&
        Math.abs(v - reference[i]) <=
          Math.max(Math.abs(reference[i]) * 1e-5, 1e-10),
    ) &&
    pulse(output).hits.join() === pulse(reference).hits.join()
  )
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
