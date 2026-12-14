import { dimming, fold, photometry } from "./dimming"

export type Transit = {
  summary: string
  bins: (number | null)[]
  peak: number
  url: string
  tic: number
  minutes: number
  host: string
  count: number
  period: number
  depth: number
  cycles: number
  planet: string
}
export async function analyzeLight(
  host: keyof typeof photometry,
): Promise<Transit> {
  const p = photometry[host]
  const { default: curve } =
    host === "HD 39091"
      ? await import("./tess-261136679.json")
      : await import("./tess-410153553.json")
  if (curve.host !== host || curve.tic !== p.tic)
    throw Error("Wrong TESS target")
  const { dips, depths } = dimming(curve, p.minutes)
  const result = fold(depths, p.period, p.minutes)
  return {
    ...p,
    ...result,
    host,
    url: curve.url,
    count: curve.time.length,
    summary:
      "TESS sector 1 · " +
      dips.length +
      " isolated " +
      (dips.length === 1 ? "dip" : "dips") +
      " above the screening threshold. Folding at the known " +
      p.planet +
      " period of " +
      p.period +
      " days gives a peak median contrast of " +
      Math.round(result.depth) +
      " ppm across " +
      result.cycles +
      " sampled cycles. Planet transit benchmark only.",
  }
}

export function Eclipse({ report: r }: { report: Transit }) {
  const low = Math.min(0, ...r.bins.map((n) => n ?? 0)),
    span = Math.max(1, r.depth - low)
  const y = (n: number) => 12 + (65 * (n - low)) / span
  return (
    <div className="eclipse">
      <small>TESS · SECTOR 1</small>
      <h2>{r.planet} · Dimming</h2>
      <svg
        viewBox="0 0 260 96"
        role="img"
        aria-label={
          "Phase-folded dip contrast. Largest median dip " +
          Math.round(r.depth) +
          " parts per million."
        }
      >
        <line
          x1="4"
          x2="256"
          y1={y(0)}
          y2={y(0)}
          stroke="#66879d"
          strokeDasharray="2 3"
        />
        {r.bins.map((v, i) =>
          v === null ? null : (
            <circle
              key={i}
              cx={5 + (250 * (i + 0.5)) / r.bins.length}
              cy={y(v)}
              r={i === r.peak ? 3.4 : 1.7}
              fill={i === r.peak ? "#ffbd54" : "#77ebdc"}
            >
              <title>{Math.round(v)} ppm</title>
            </circle>
          ),
        )}
        <text x="4" y="93" fontSize="9" fill="#aabfd4">
          0
        </text>
        <text x="130" y="93" textAnchor="middle" fontSize="9" fill="#aabfd4">
          Orbital phase
        </text>
        <text x="256" y="93" textAnchor="end" fontSize="9" fill="#aabfd4">
          1
        </text>
      </svg>
      <p>{r.summary}</p>
      <details>
        <summary>How the curve was measured</summary>
        <p>
          {r.count.toLocaleString()} quality-filtered measurements. Each dot is
          the median local contrast for a phase bin. Lower dots mean deeper
          dips. We compare {r.minutes}-minute intervals with their surroundings
          and flag isolated dips above five robust deviations. The period comes
          from the planet catalog. Stellar activity and instrumental effects can
          mimic dimming.
        </p>
        <a href={r.url} rel="noreferrer" target="_blank">
          MAST · TIC {r.tic} · FITS ↗
        </a>
      </details>
    </div>
  )
}
