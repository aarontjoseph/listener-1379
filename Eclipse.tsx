import { useState } from "react"
import { compareSectors, photometry, hasLightCurve, visitSensitivity, phaseComparison, phaseBackground, repeatedContrast } from "./dimming"
import { same } from "./replay.mjs"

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
  observations?: ReturnType<typeof compareSectors>
}
export async function analyzeLight(
  host: keyof typeof photometry,
): Promise<Transit> {
  const p = photometry[host]
  const files =
    host === "HD 39091"
      ? await Promise.all([
          import("./tess-261136679.json"),
          import("./tess-261136679-s27.json"),
          import("./tess-261136679-s28.json"),
        ])
      : await Promise.all([
          import("./tess-410153553.json"),
          import("./tess-410153553-s27.json"),
          import("./tess-410153553-s28.json"),
        ])
  const observations = compareSectors(
    host,
    files.map((f) => f.default),
  )
  const [result, second, third] = observations
  return {
    ...p,
    ...result,
    host,
    observations,
    summary: `At the known ${p.planet} period of ${p.period} days, the deepest phase bin in TESS sector 1 measured ${Math.round(result.depth)} ppm. The same phase measured ${Math.round(second.depth)} and ${Math.round(third.depth)} ppm in sectors 27 and 28. Known transit benchmark only.`,
  }
}

function packet(report: Transit) {
  return {
    method: "tess-phase-2",
    tic: report.tic,
    host: report.host,
    periodDays: report.period,
    durationMinutes: report.minutes,
    unit: "ppm",
    observations: report.observations,
  }
}

async function replay(data: ReturnType<typeof packet>) {
  if (
    data?.method !== "tess-phase-2" ||
    typeof data.host !== "string" ||
    !hasLightCurve(data.host)
  )
    throw Error("Unknown TESS comparison")
  // Only the bundled catalog can select observations. Never use file URLs.
  const fresh = await analyzeLight(data.host)
  if (!same(packet(fresh), data)) throw Error("Comparison differs")
  return fresh
}

function runPacket(reports: Transit[]) {
  return { method: "listener-tess-run-1", systems: reports.map(packet) }
}

export async function verifyComparison(file: File): Promise<Transit[]> {
  if (!file.size || file.size > 1024 * 1024) throw Error("Invalid file size")
  const data = JSON.parse(await file.text())
  if (data?.method !== "listener-tess-run-1") return [await replay(data)]
  if (
    !Array.isArray(data.systems) ||
    !data.systems.length ||
    data.systems.length > Object.keys(photometry).length
  )
    throw Error("Invalid run size")
  const reports: Transit[] = []
  for (const item of data.systems) {
    if (reports.some((r) => r.host === item?.host))
      throw Error("Duplicate system")
    reports.push(await replay(item))
  }
  if (!same(runPacket(reports), data)) throw Error("Unexpected run fields")
  return reports
}

export async function verifiedRun(reports: Transit[]) {
  return runPacket(await Promise.all(reports.map((r) => replay(packet(r)))))
}

async function saveComparison(report: Transit) {
  const fresh = await replay(packet(report))
  const a = document.createElement("a")
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(packet(fresh), null, 2)], {
      type: "application/json",
    }),
  )
  a.download = "tess-phase-" + fresh.tic + ".json"
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
function VisitCheck({ pairs }: {
  pairs: ReturnType<typeof compareSectors>[number]["visits"]["pairs"]
}) {
  const [index, select] = useState(0)
  const check = visitSensitivity(pairs)
  if (!check) return null
  const row = check.omissions[index] ?? check.omissions[0]
  return (
    <details>
      <summary>Omit one paired visit</summary>
      <p>
        Leaving out each pair in turn gives median differences from{" "}
        {Math.round(check.low)} to {Math.round(check.high)} ppm.
        This tests sensitivity to a single visit at fixed phase.
        The range is not a confidence interval.
      </p>
      <label>
        Orbit cycle{" "}
        <select
          aria-label="Omit orbit cycle"
          value={index}
          onChange={(event) => select(Number(event.target.value))}
        >
          {check.omissions.map((pair, i) => (
            <option key={pair.cycle} value={i}>
              {pair.cycle} · {Math.round(pair.difference)} ppm
            </option>
          ))}
        </select>
      </label>
      <p role="status" aria-label="Omitted visit comparison">
        Cycle {row.cycle} · Reference {Math.round(row.reference)} ppm ·
        Opposite {Math.round(row.opposite)} ppm · Difference {Math.round(row.difference)} ppm.
        {" "}Without this pair, the median is {Math.round(row.remainingMedian)} ppm
        across {pairs.length - 1} {pairs.length === 2 ? "pair" : "pairs"}.
      </p>
      <p>Saved measurements and downloads keep every pair.</p>
    </details>
  )
}
function PhaseBackground({ bins, peak }: Pick<Transit, "bins" | "peak">) {
  const check = phaseBackground(bins, peak)
  if (!check) return <p>Insufficient data for other half-orbit comparisons.</p>
  const rows = [
    { label: "Reference", value: check.referenceGapPpm, color: "#ffbd54" },
    { label: "Other median", value: check.medianGapPpm, color: "#77ebdc" },
    { label: "Other largest", value: check.maxGapPpm, color: "#77ebdc" },
  ]
  const scale = Math.max(check.referenceGapPpm, check.maxGapPpm) || 1
  return (
    <section aria-label="Half-orbit background">
      <strong>Absolute differences · ppm</strong>
      <svg viewBox="0 0 265 66" role="img"
        aria-label={rows.map(row => row.label + " " + row.value.toFixed(1) + " ppm").join(", ")}>
        {rows.map(({ label, value, color }, i) => (
          <g key={label} transform={`translate(0 ${i * 21})`}>
            <text x="5" y="15" fill="#c5d8eb" fontSize="10">{label}</text>
            <rect x="86" y="7" width={122 * value / scale} height="8" fill={color} />
            <text x="259" y="15" textAnchor="end" fill={color} fontSize="10">{value.toFixed(1)}</text>
          </g>
        ))}
      </svg>
      <p>
        {check.atLeastReference} of {check.compared} other half-orbit pairs have
        an absolute difference at least as large as the reference.
        {check.missing > 0 && " Incomplete pairs skipped · " + check.missing + "."}
      </p>
      <p>
        Each pair compares pooled phase bins. We exclude the reference, its
        opposite and five bins on either side of both. Sampling varies and nearby
        bins share data. These counts cannot establish significance.
      </p>
    </section>
  )
}
export const transitGuidance = "This benchmark checks a known transit. Sector 1 selected the deepest phase bin at the published period. Sectors 27 and 28 use that same bin. Compare the depths with half-orbit controls and paired visits. Contrast is reference minus control in ppm. The range shows how the upper median varies when omitting one complete pair at a time at fixed phase. Do not interpret it as a confidence interval. The sector peak comparison shows the first deepest bin and its gain over the fixed bin. Bin separation alone cannot establish a timing change. Half-orbit background compares absolute differences of pooled opposite bins excluding five bins around each reference and control. FollowUpContrast uses the smaller signed reference minus control difference in sectors 27 and 28. It counts other phases meeting that threshold in both sectors with the same exclusions and both orientations. Counts are descriptive, not significance estimates. Consider phase selection bias and sparse coverage. No biosignature or radio evidence. "
function followUpContrast(t: Transit) {
  const [first, a, b] = t.observations ?? []
  if (first?.sector !== 1 || a?.sector !== 27 || b?.sector !== 28 ||
      first.peak !== a.peak || first.peak !== b.peak ||
      first.bins.length !== a.bins.length) return null
  return repeatedContrast(a.bins, b.bins, first.peak)
}
// Send only reproducible measurements, never a locally stored summary or URL.
export function transitMetrics(t: Transit) {
  return {
    method: "tess-phase-2",
    tic: t.tic,
    planet: t.planet,
    periodDays: t.period,
    durationMinutes: t.minutes,
    followUpContrast: followUpContrast(t),
    observations: t.observations?.map((o) => {
      const sensitivity = visitSensitivity(o.visits.pairs)
      return {
        sector: o.sector,
        phaseBin: o.peak,
        sectorPeakComparison: phaseComparison(o.bins, o.peak),
        halfOrbitBackground: phaseBackground(o.bins, o.peak),
        binCount: o.bins.length,
        depthPpm: o.depth,
        oppositePpm: o.opposite,
        cycles: o.cycles,
        pairedVisits: o.visits.pairs.length,
        deeperVisits: o.visits.deeper,
        medianContrastPpm: o.visits.contrast,
        omitOnePairMedianRangePpm: sensitivity
          ? [sensitivity.low, sensitivity.high]
          : null,
      }
    }),
  }
}

type EclipseProps = {
  report: Transit
  ReviewPanel?: React.ComponentType<{ input: string }>
}
export function Eclipse(props: EclipseProps) {
  return <Comparison key={props.report.host} {...props} />
}
function Comparison({ report, ReviewPanel }: EclipseProps) {
  const [selected, select] = useState(0)
  const [update, set] = useState<Transit | null>(null)
  const [message, status] = useState("")
  const r = update ?? report
  const active = r.observations?.[selected]
  const view = active ?? r
  const comparison = active && phaseComparison(active.bins, active.peak)
  const repeat = followUpContrast(r)
  const [showPeak, setShowPeak] = useState(false)
  const values = (r.observations ?? [r]).flatMap((c) =>
    c.bins.map((n) => n ?? 0),
  )
  const low = Math.min(0, ...values),
    span = Math.max(1, Math.max(...values) - low)
  const y = (n: number) => 12 + (65 * (n - low)) / span
  return (
    <div className="eclipse">
      <small>TESS · SECTOR {active?.sector ?? 1}</small>
      <h2>{r.planet} · Dimming</h2>
      {r.observations && (
        <div className="tabs">
          {r.observations.map((s, i) => (
            <button
              key={s.sector}
              aria-pressed={selected === i}
              className={selected === i ? "active" : ""}
              onClick={() => select(i)}
            >
              Sector {s.sector}
            </button>
          ))}
        </div>
      )}
      <svg
        viewBox="0 0 260 96"
        role="img"
        aria-label={
          "Phase-folded dip contrast. Reference phase " +
          Math.round(view.depth) +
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
        {view.bins.map((v, i) =>
          v === null ? null : (
            <circle
              key={i}
              cx={5 + (250 * (i + 0.5)) / view.bins.length}
              cy={y(v)}
              r={i === view.peak || i === active?.control ? 3.4 : 1.7}
              fill={
                i === view.peak
                  ? "#ffbd54"
                  : i === active?.control
                    ? "#e0acff"
                    : "#77ebdc"
              }
            >
              <title>{Math.round(v)} ppm</title>
            </circle>
          ),
        )}
        {showPeak && comparison && (
          <circle
            cx={5 + (250 * (comparison.strongest + 0.5)) / view.bins.length}
            cy={y(comparison.depthPpm)}
            r={5.5}
            fill="none"
            stroke="white"
            strokeWidth={1.2}
          />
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
      {active && (
        <>
          <p role="status">
            Reference phase · {Math.round(active.depth)} ppm over{" "}
            {active.cycles} sampled cycles. Half an orbit later ·{" "}
            {active.opposite === null
              ? "insufficient data"
              : Math.round(active.opposite) + " ppm"}
            .
          </p>
          <p>
            Amber marks the phase chosen in sector 1. Violet marks the opposite
            phase. All sectors use the same scale.
          </p>
          {comparison && (
            <>
              <button aria-pressed={showPeak} onClick={() => setShowPeak(!showPeak)}>
                {showPeak ? "Hide phase comparison" : "Compare deepest phase"}
              </button>
              {showPeak && (
                <div role="region" aria-label="Phase comparison">
                  <p>
                    The white ring marks the deepest of {comparison.sampled} sampled
                    bins. Bin {comparison.strongest} · {Math.round(comparison.depthPpm)} ppm.
                    {comparison.ties > 1 && " First of " + comparison.ties + " tied bins."}
                  </p>
                  <p>
                    {comparison.separationBins === 0
                      ? "The deepest bin matches the reference."
                      : "Reference bin " + active.peak + " is " + comparison.separationBins +
                        (comparison.separationBins === 1 ? " bin" : " bins") +
                        " away around the orbit. Selecting the deepest bin adds " +
                        comparison.gainPpm.toFixed(1) + " ppm."}
                    {" "}Choosing a new peak favors deeper dips. The benchmark keeps
                    the phase from sector 1. Bin separation alone cannot establish
                    a transit timing change.
                  </p>
                  <PhaseBackground bins={active.bins} peak={active.peak} />
                  {repeat && (
                    <section aria-label="Repeat across sectors 27 and 28">
                      <strong>Does the dip repeat?</strong>
                      <p>
                        {repeat.minimumPpm > 0
                          ? "The reference dip was deeper than its control in both follow-up sectors."
                          : "The reference dip did not exceed its control in both follow-up sectors."}
                        {" "}The smaller signed difference was {repeat.minimumPpm.toFixed(1)} ppm.
                      </p>
                      <p>
                        {repeat.atLeastReference} of {repeat.compared} other phases reached that
                        difference in both sectors. We use the phase from sector 1 and exclude
                        it, its control and five bins on each side. Both directions of each
                        pair count separately. These comparisons share data and cannot establish significance.
                        {repeat.missing > 0 && " Skipped phases with missing data · " + repeat.missing}
                      </p>
                    </section>
                  )}
                </div>
              )}
            </>
          )}
          {active.visits && (
            <p>
              {active.visits.contrast === null
                ? "No complete orbit pairs."
                : `The reference dip was deeper in ${active.visits.deeper} of ${active.visits.pairs.length} paired visits. Median difference · ${Math.round(active.visits.contrast)} ppm.`}
            </p>
          )}
          {active.visits && <VisitCheck key={active.sector} pairs={active.visits.pairs} />}
        </>
      )}
      <p>{r.summary}</p>
      {ReviewPanel && active && (
        <ReviewPanel key={active.sector} input={
          "Focus on the selected TESS sector in comparison with the other two. Explain one uncertainty and one follow-up observation in 80 words. No life probabilities. " +
          transitGuidance +
          JSON.stringify({ selectedSector: active.sector, ...transitMetrics(r) })
        } />
      )}
      {active && r.observations?.every((o) => o.visits) ? (
        <button
          disabled={message === "Checking…"}
          onClick={async () => {
            status("Checking…")
            try {
              await saveComparison(r)
              status("")
            } catch {
              status("Could not reproduce these measurements. Run Eclipse again in Research lab before sharing.")
            }
          }}
        >
          Download three sectors · JSON
        </button>
      ) : (
        <button
          disabled={message === "Loading…"}
          onClick={async () => {
            if (!hasLightCurve(r.host)) return
            status("Loading…")
            try {
              set(await analyzeLight(r.host))
              status("")
            } catch {
              status("Could not load follow-up data. Try again.")
            }
          }}
        >
          {active ? "Recalculate paired visits" : "Compare later sectors"}
        </button>
      )}
      {message && <p>{message}</p>}
      <details>
        <summary>How the curve was measured</summary>
        <p>
          {view.count.toLocaleString()} quality-filtered measurements. Each dot
          is the median local contrast for a phase bin. Lower dots mean deeper
          dips. We compare {r.minutes}-minute intervals with their surroundings
          and flag isolated dips above five robust deviations. The period comes
          from the planet catalog. Stellar activity and instrumental effects can
          mimic dimming.
          {active?.visits &&
            " Each pair compares the reference bin with the next half-orbit bin. Both need at least three samples. Each orbit gets one vote. Overlapping measurements are correlated."}
        </p>
        <a href={view.url} rel="noreferrer" target="_blank">
          MAST · TIC {r.tic} · Sector {active?.sector ?? 1} FITS ↗
        </a>
      </details>
    </div>
  )
}
