// Separate implementations of the published measurement rules. Inputs have
// already passed the campaign checksum. Never import the primary detectors.
function middle(values) {
  // Select the upper middle element by partitioning a scratch buffer.
  const k = values.length >> 1
  let left = 0,
    right = values.length - 1
  while (left < right) {
    const pivot = values[(left + right) >> 1]
    let i = left,
      j = right
    while (i <= j) {
      while (values[i] < pivot) i++
      while (values[j] > pivot) j--
      if (i <= j) {
        const tmp = values[i]
        values[i++] = values[j]
        values[j--] = tmp
      }
    }
    if (k <= j) right = j
    else if (k >= i) left = i
    else break
  }
  return values[k]
}

export function byColumn(samples, id) {
  if (samples.length !== 273 * 256) throw Error("Incomplete power data")
  const baseline = Array.from({ length: 273 }, (_, i) =>
    middle(samples.slice(i * 256, (i + 1) * 256)),
  )
  if (!baseline.every((v) => v > 0)) throw Error("Invalid row median")
  const columns = Array.from({ length: 256 }, (_, index) => {
    let persistent = 0,
      sum = 0
    for (let t = 0; t < 273; t++) {
      const value = samples[t * 256 + index]
      if (value >= baseline[t] * 1.25) persistent++
      sum += value / baseline[t]
    }
    return { index, persistent, power: sum / 273 }
  })
  const center = middle(columns.map((c) => c.power))
  const scale = Math.max(
    0.001,
    1.4826 * middle(columns.map((c) => Math.abs(c.power - center))),
  )
  const ranked = columns.sort((a, b) => b.power - a.power)
  const passing = ranked.filter(
    (c) => c.persistent >= 164 && (c.power - center) / scale >= 8,
  )
  const best = passing[0] ?? ranked[0]
  const channel = id * 256 + best.index
  return {
    method: "persistent-1",
    channel,
    frequency: 1501.4634132385254 - channel * 0.00286102294921875,
    score: Number(((best.power - center) / scale).toFixed(2)),
    persistent: best.persistent,
    hits: passing.length,
  }
}

// Binary search a sorted copy of each later pointing. Use the original
// frequency differences for exact inclusivity at the tolerance boundaries.
function nearby(hits, frequency, tolerance, drift) {
  let lo = 0,
    hi = hits.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (frequency - hits[mid][0] > tolerance) lo = mid + 1
    else hi = mid
  }
  for (let j = lo; j < hits.length; j++) {
    const [f, d, s] = hits[j]
    if (f - frequency > tolerance) break
    if (drift === undefined || (s >= 10 && Math.abs(d - drift) <= 0.15))
      return true
  }
  return false
}
export function byFrequency(scans, id, host) {
  if (scans.length !== 6) throw Error("Expected six pointings")
  const low = 1026 + 100 * ((id - 256) % 9)
  const seeds = scans[0].hits
    .filter(
      ([f, d, s]) =>
        f >= low &&
        f < low + 100 &&
        s >= 10 &&
        Math.abs(d) >= 0.01 &&
        Math.abs(d) <= 4,
    )
    .sort((a, b) => b[2] - a[2])
  const indexed = scans.map((scan) =>
    scan.hits.slice().sort((a, b) => a[0] - b[0]),
  )
  const predicted = ([f, d], i) =>
    f + (d * (scans[i].mjd - scans[0].mjd) * 86400) / 1e6
  let tracks = seeds
  for (const i of [2, 4])
    tracks = tracks.filter((hit) =>
      nearby(indexed[i], predicted(hit, i), 0.0002, hit[1]),
    )
  const recurring = tracks.length
  for (const i of [1, 3, 5])
    tracks = tracks.filter(
      (hit) =>
        !nearby(indexed[i], hit[0], 0.0006) &&
        !nearby(indexed[i], predicted(hit, i), 0.0006),
    )
  const [frequency, drift, snr] = tracks[0] ?? seeds[0] ?? [null, null, null]
  return {
    method: "cadence-1",
    host,
    input: seeds.length,
    recurring,
    vetoed: recurring - tracks.length,
    hits: tracks.length,
    frequency,
    drift,
    snr,
  }
}
