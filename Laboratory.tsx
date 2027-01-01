import { useEffect, useMemo, useRef, useState } from "react"
import {
  ArchiveResults,
  RecoveryCheck,
  auditBand,
  Interference,
  loadBand,
} from "./InterferencePanel"
import { CalibrationPanel } from "./CalibrationPanel"
import {
  mergeRegistries,
  prepareRegistry,
  traceBytes,
  verifyTrace,
} from "./registry.mjs"
import { replayWorksheet, reviewBatch } from "./cases.mjs"
import { measure } from "./probe"
import type { Band } from "./interference.mjs"
import {
  fetchWindow,
  replayPacket,
  replayBatch,
  packetLimit,
} from "./replay.mjs"
import {
  screenInfrared,
  infraredSensitivity,
  wiseExample,
  wiseHeader,
  trajectory,
  orbitChecks,
  orbitReportLimit,
  reproduceOrbitBatch,
  timeSeries,
  simultaneousPulses,
  pulseOmissions,
  gpuAgrees,
  pulse,
  coincidences,
} from "./methods"
import { atmosphereLimit, atmosphereReport, reproduceAtmosphere } from "./atmosphere.mjs"
import { checkInfrared, infraredExport, infraredLimit } from "./afterglow.mjs"
import { pulseVerifier } from "./pulse-gpu.mjs"
import { hostFor, rangeFor, compare } from "./cadence.mjs"
import { analyzeLight, Eclipse, verifyComparison, type Transit } from "./Eclipse"
import { source, band } from "./science.mjs"
import {
  pulseReport, pulseReportLimit, pulseBatchLimit, previewPulses, reproducePulseBatch,
  type PulseWindow, type PulseSummary,
} from "./lighthouse.mjs"
import { score, maxBytes } from "./channel-check.mjs"

const methods = [
  "Atmosphere",
  "Afterglow",
  "Drifter",
  "Lighthouse",
  "Calibration",
  "Archive",
  "Replay file",
  "Radio registry",
  "Eclipse",
  "Open research",
]
function Chart({
  points,
  highlights = [],
  reference = [],
  errors,
  label,
}: {
  points: number[][]
  highlights?: number[]
  reference?: number[]
  errors?: number[]
  label: string
}) {
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1])
  const x = Math.min(...xs),
    y = Math.min(...ys.map((v, i) => v - (errors?.[i] ?? 0))),
    dx = Math.max(...xs) - x || 1,
    dy = Math.max(...ys.map((v, i) => v + (errors?.[i] ?? 0))) - y || 1
  return (
    <figure style={{ margin: "16px 0" }}>
      <svg
        viewBox="0 0 680 170"
        style={{
          background: "#060e18",
          borderRadius: 6,
          width: "100%",
          height: "auto",
        }}
        role="img"
        aria-label={label}
      >
        {[20, 55, 90, 125].map((n) => (
          <line key={n} x1="20" y1={n} x2="660" y2={n} stroke="#203040" />
        ))}
        {errors &&
          points.map(([a, b], i) => {
            const cx = 20 + (640 * (a - x)) / dx
            return (
              <line
                key={i}
                x1={cx}
                x2={cx}
                y1={128 - (110 * (b - y - errors[i])) / dy}
                y2={128 - (110 * (b - y + errors[i])) / dy}
                stroke="#8098b0"
                opacity={0.65}
              />
            )
          })}
        {points.map(([a, b], i) => (
          <circle
            key={i}
            cx={20 + (640 * (a - x)) / dx}
            cy={128 - (110 * (b - y)) / dy}
            r={highlights.includes(i) ? 4 : 2.3}
            fill={
              highlights.includes(i)
                ? "#ffb650"
                : reference.includes(i)
                  ? "#c99cff"
                  : "#69dbcf"
            }
          >
            <title>
              {a.toFixed(4)} · {b.toPrecision(5)}
            </title>
          </circle>
        ))}
        <text x="20" y="155" fill="#bad5ec" fontSize="13">
          {x.toFixed(3)}
        </text>
        <text x="660" y="155" textAnchor="end" fill="#bad5ec" fontSize="13">
          {Math.max(...xs).toFixed(3)}
        </text>
      </svg>
      <figcaption>{label}</figcaption>
    </figure>
  )
}
function Atmosphere({ ReviewPanel }: ReviewProps) {
  const report = useMemo(atmosphereReport, [])
  const { samples: spectrumData, checks } = report
  const [verification, setVerification] = useState("")
  const attempt = useRef(0)
  async function verify(file?: File) {
    const id = ++attempt.current
    if (!file) return setVerification("")
    if (file.size > atmosphereLimit) return setVerification("Choose a report up to 128 KiB.")
    setVerification("Checking the spectrum…")
    try {
      const summary = reproduceAtmosphere(await file.text())
      if (id === attempt.current)
        setVerification(`Reproduced ${summary.bands.length} band widths and ${summary.omissions} omission checks from ${summary.samples} reference samples. This checks the same observation.`)
    } catch {
      if (id === attempt.current)
        setVerification("Could not reproduce this report. Check the spectrum, calculations and release.")
    }
  }
  const [selected, select] = useState(1)
  const active = checks[selected]
  // Compare each omission to its own full-width calculation. The windows
  // overlap, so these changes are sensitivity checks on one spectrum.
  const sensitivity = useMemo(() => checks.map(row => {
    const largest = row.omissions.reduce((best, next) =>
      Math.abs(next.contrastPpm - row.contrastPpm) > Math.abs(best.contrastPpm - row.contrastPpm)
        ? next : best)
    return {
      widthNm: row.widthNm,
      contrastPpm: row.contrastPpm,
      errorPpm: row.errorPpm,
      omissions: row.omissions.length,
      minPpm: row.minPpm,
      maxPpm: row.maxPpm,
      omittedUm: largest.omittedUm,
      largestChangePpm: largest.contrastPpm - row.contrastPpm,
    }
  }), [checks])
  const { omittedUm, largestChangePpm } = sensitivity[selected]
  const input =
    "Review the known WASP-39 b carbon dioxide feature in this JWST NIRSpec G395H transmission spectrum. " +
    "In 100 words, explain the selected width's sensitivity to sample removal and band width, " +
    "one source of systematic error and one specific follow-up test. Do not infer life or statistical significance. " +
    "All widths share one spectrum. Each contrast subtracts a linear interpolation between the two " +
    "reference bands from the middle band using inverse-variance weighted wavelengths and depths. " +
    "Errors assume independent symmetric uncertainties. Min and max are the contrasts after omitting " +
    "one sample at a time, not confidence limits. omittedUm identifies the omission with the largest " +
    "absolute change, reported as the signed difference from the full calculation. " +
    JSON.stringify({
      method: "wasp39-contrast-1", selectedWidthNm: active.widthNm,
      selectedBands: active.bands, sensitivity,
    })
  const indices = (bands: number[]) =>
    spectrumData.flatMap(({ centralwavelng: w }, i) =>
      bands.some(
        (n) => w >= active.bands[n].lowUm && w < active.bands[n].highUm,
      )
        ? [i]
        : [],
    )
  function download() {
    const link = document.createElement("a")
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
    )
    link.download = "wasp39-contrast-1.json"
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  return (
    <>
      <small>JWST / NIRSPEC G395H</small>
      <h1>WASP-39 b</h1>
      <p>
        When this gas giant crosses its star, its atmosphere blocks different
        amounts of light at different wavelengths. Amber marks a known carbon
        dioxide feature. Violet marks the reference bands. Change their width to
        see how the measured contrast changes.
      </p>
      <div className="tabs" role="group" aria-label="Spectral band width">
        {checks.map((row, i) => (
          <button
            key={row.widthNm}
            aria-pressed={selected === i}
            className={selected === i ? "active" : ""}
            onClick={() => select(i)}
          >
            {row.widthNm} nm
          </button>
        ))}
      </div>
      <Chart
        points={spectrumData.map((p) => [
          p.centralwavelng,
          p.plntransdep * 10000,
        ])}
        highlights={indices([1])}
        reference={indices([0, 2])}
        errors={spectrumData.map((p) => p.plntransdeperr1 * 10000)}
        label="Wavelength (µm) vs transit depth (parts per million)"
      />
      <h2 role="status">
        Weighted contrast · {active.contrastPpm.toFixed(0)} ±{" "}
        {active.errorPpm.toFixed(0)} ppm
      </h2>
      <p>
        Removing each of the {active.omissions.length} samples in turn gives{" "}
        {active.minPpm.toFixed(0)}–{active.maxPpm.toFixed(0)} ppm. The widths
        share data. Removing the sample at {omittedUm} µm has the largest
        effect. It {largestChangePpm < 0 ? "lowers" : "raises"} the contrast
        by {Math.abs(largestChangePpm).toFixed(1)} ppm.
      </p>
      <p>
        Error bars use the reported upper uncertainties as symmetric,
        independent errors. Correlated noise and instrument effects could change
        the estimate. Carbon dioxide alone cannot establish life.
      </p>
      <details>
        <summary>Check the calculation</summary>
        {active.bands.map((b) => (
          <div key={b.lowUm} className="record">
            {b.lowUm.toFixed(2)}–{b.highUm.toFixed(2)} µm · {b.count} samples
            <span>
              {b.depthPpm.toFixed(1)} ± {b.errorPpm.toFixed(1)} ppm
            </span>
          </div>
        ))}
        <p>
          Each sample is weighted by inverse variance. We subtract a straight
          line between the two reference bands from the feature depth. The
          original 100 nm comparison using medians gives{" "}
          {report.medianContrastPpm.toFixed(2)} ppm.
        </p>
      </details>
      <div className="record">
        <button onClick={download}>Download spectrum and checks</button>
      </div>
      <details>
        <summary>Reproduce an Atmosphere report</summary>
        <p>Choose a downloaded JSON file to check it against the original spectrum. The file stays in this tab.</p>
        <input type="file" accept=".json" aria-label="Atmosphere report"
          style={{ maxWidth: "100%" }}
          onChange={e => {
            void verify(e.target.files?.[0])
            e.target.value = ""
          }} />
        <p role="status">{verification}</p>
      </details>
      <ReviewPanel key={active.widthNm} input={input} />
      <a
        href="https://arxiv.org/abs/2211.10488"
        target="_blank"
        rel="noreferrer"
      >
        Alderson et al. · NASA Exoplanet Archive
      </a>
    </>
  )
}
function Afterglow({ ReviewPanel }: ReviewProps) {
  const [batch, setBatch] = useState<ReturnType<typeof screenInfrared> | null>(
    null,
  )
  const [error, warn] = useState("")
  const [busy, working] = useState(false)
  const [limit, show] = useState(10)
  const report = useMemo(() => batch ?? screenInfrared(wiseExample), [batch])
  const sensitivity = useMemo(() => infraredSensitivity(report), [report])
  const [reviewSource, selectSource] = useState("")
  const source = batch
    ? sensitivity.sources.find(s => s.designation === reviewSource)
    : sensitivity.sources[0]
  // Never serialize a catalog row. Local labels, file contents and other
  // sources must stay out of the provider request.
  const input = source && (
    "Review one AllWISE W3 minus W4 infrared color screen. Explain how correlated errors affect the three-error lower bound. " +
    "Discuss dust, contamination and the need for a photosphere model. Suggest one follow-up measurement. " +
    "Do not infer a confirmed excess, technology or a probability of life. " +
    JSON.stringify({
      method: sensitivity.method,
      origin: batch ? "Unverified local measurements" : "HD 69830 example",
      w3Mag: source.w3mpro, w3ErrorMag: source.w3sigmpro,
      w4Mag: source.w4mpro, w4ErrorMag: source.w4sigmpro,
      colorMag: source.colorMag,
      independentErrorMag: source.errorMag,
      independentLowerMag: source.lowerMag,
      minLowerMag: source.minLowerMag, maxLowerMag: source.maxLowerMag,
      limits: sensitivity.limits,
    })
  )
  const [verification, setVerification] = useState("")
  async function verify(file: File) {
    working(true)
    setVerification("Checking the infrared report…")
    try {
      if (file.size > infraredLimit) return setVerification("Choose a report up to 8 MiB.")
      const result = checkInfrared(await file.text(), batch)
      setVerification(`Reproduced ${result.method} · ${result.accepted} accepted. The saved results match the current screen.`)
    } catch {
      setVerification("Could not reproduce this report. Check the active data and the report version.")
    } finally {
      working(false)
    }
  }
  const [filter, setFilter] = useState("all")
  const [rows, setRows] = useState(10)
  const matches = sensitivity.sources.filter(s => filter === "all" || s.positive === filter)
  function resetView() {
    selectSource("")
    setVerification("")
    show(10)
    setFilter("all")
    setRows(10)
  }
  async function load(file: File) {
    working(true)
    setVerification("")
    warn("")
    try {
      if (file.size > 1048576) throw Error("Choose a CSV up to 1 MiB.")
      const result = screenInfrared(await file.text())
      setBatch(result)
      resetView()
    } catch (e) {
      warn(
        "File rejected. Previous results retained. " +
          (e instanceof Error ? e.message : "Cannot read CSV."),
      )
    } finally {
      working(false)
    }
  }
  function download(data: typeof report | typeof sensitivity) {
    const link = document.createElement("a")
    link.href = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            infraredExport(data, !!batch),
            null,
            2,
          ),
        ],
        { type: "application/json" },
      ),
    )
    link.download = data.method + ".json"
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  return (
    <>
      <small>ALLWISE / W3 − W4</small>
      <h1>{batch ? "Local infrared screen" : "HD 69830"}</h1>
      <p>
        Compare 12 and 22 µm brightness. Sources rank by color minus three times
        the combined catalog error. A positive lower value means the source
        stays red relative to zero across this range.
      </p>
      <details>
        <summary>Screen a local AllWISE CSV</summary>
        <p>
          Up to 5,000 rows and 1 MiB. Use these columns in any order. Optional
          ra and dec are ignored. Keep the leading zeros in flags.
        </p>
        <code style={{ overflowWrap: "anywhere" }}>{wiseHeader}</code>
        <p>
          Only unique designations with cc_flags 0000, W3 and W4 quality A, zero
          saturation and positive errors qualify. Files stay in this tab.
          Downloaded results include accepted source names and measurements.
        </p>
        <input
          type="file"
          aria-label="AllWISE CSV"
          accept=".csv"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ""
            if (file) void load(file)
          }}
        />
      </details>
      {error && <p role="alert">{error}</p>}
      <h2>
        {report.sources.length} of {report.inputRows} accepted ·{" "}
        {report.redAcrossRange} red across range
      </h2>
      {batch && (
        <p>
          Excluded rows ·{" "}
          {Object.entries(report.excluded)
            .map(([k, v]) => k + " " + v)
            .join(" · ")}
        </p>
      )}
      <details>
        <summary>Reproduce an Afterglow report</summary>
        <p>
          Check either JSON download against {batch ? "the active CSV" : "the HD 69830 example"}.
          {" "}For local results, load the original CSV first. Files stay in this tab.
          Matching calculations cannot confirm the catalog source.
        </p>
        <input type="file" accept=".json" aria-label="Afterglow report"
          disabled={busy} style={{ maxWidth: "100%" }}
          onChange={e => {
            const file = e.target.files?.[0]
            e.target.value = ""
            if (file) void verify(file)
          }} />
        <p role="status">{verification}</p>
      </details>
      <details>
        <summary>Test correlated errors</summary>
        <p>
          Does the lower bound stay above zero if the two bands’ errors
          are correlated? This checks all correlations from −1 to +1. These
          extremes are hypothetical. Sources rank by the lowest possible bound.
        </p>
        <p role="status">
          {sensitivity.always} always positive · {sensitivity.sometimes} depend on
          correlation · {sensitivity.never} never positive
        </p>
        <label>
          Lower bound
          <select aria-label="Correlation sensitivity" value={filter}
            onChange={e => { setFilter(e.target.value); setRows(10) }}>
            <option value="all">All accepted sources</option>
            <option value="always">Always positive</option>
            <option value="sometimes">Depends on correlation</option>
            <option value="never">Never positive</option>
          </select>
        </label>
        {!matches.length && <p>No sources in this group.</p>}
        {matches.slice(0, rows).map(s => (
          <div className="record" key={s.designation}>
            <strong>{s.designation}</strong>
            <span>Lower bound {s.minLowerMag.toFixed(3)} to {s.maxLowerMag.toFixed(3)} mag</span>
            <span>Rank with independent errors · {s.independentRank}</span>
          </div>
        ))}
        {matches.length > rows && <button onClick={() => setRows(rows + 10)}>Show more bounds</button>}
        <button disabled={busy || !sensitivity.sources.length} onClick={() => download(sensitivity)}>
          Download all correlation checks
        </button>
      </details>
      <h2>Independent errors</h2>
      {report.sources.slice(0, limit).map((s) => (
        <div className="record" key={s.designation}>
          <strong>{s.designation}</strong>
          <span>
            {s.colorMag.toFixed(3)} ± {s.errorMag.toFixed(3)} mag
          </span>
          <span>
            W3 {s.w3mpro} ± {s.w3sigmpro} · W4 {s.w4mpro} ± {s.w4sigmpro}
          </span>
          <span>
            Range {s.lowerMag.toFixed(3)} to {s.upperMag.toFixed(3)} mag
          </span>
          <span>
            Relative ratio {s.relativeRatio.toFixed(2)}× (
            {s.minRatio.toFixed(2)}–{s.maxRatio.toFixed(2)}×)
          </span>
        </div>
      ))}
      <div className="tabs">
        {limit < report.sources.length && (
          <button onClick={() => show(limit + 10)}>Show more sources</button>
        )}
        <button disabled={busy} onClick={() => download(report)}>
          Download infrared checks
        </button>
        {batch && (
          <button
            disabled={busy}
            onClick={() => {
              setBatch(null)
              resetView()
              warn("")
            }}
          >
            Restore HD 69830
          </button>
        )}
      </div>
      <p>
        The ratio compares long-to-short flux with a zero-color source. The
        uncertainty assumes independent catalog errors. Warm dust is a natural
        explanation. Measuring an excess requires an appropriate stellar model
        and checks for contamination. Color alone provides no evidence for
        technology.
      </p>
      {batch && report.sources.length > 0 && (
        <>
          <p>Choose one accepted source for optional review. Sending shares its W3 and W4 measurements and calculated bounds. The designation and CSV stay here.</p>
          <select aria-label="Infrared review source" value={reviewSource}
            style={{ maxWidth: "100%" }} disabled={busy}
            onChange={e => selectSource(e.target.value)}>
            <option value="">Choose a source</option>
            {report.sources.map(s => <option key={s.designation}>{s.designation}</option>)}
          </select>
        </>
      )}
      {!busy && input && <ReviewPanel key={reviewSource} input={input} />}
      <a
        target="_blank"
        rel="noreferrer"
        href="https://science.nasa.gov/photojournal/super-comet-or-big-asteroid-belt/"
      >
        NASA · Debris around HD 69830
      </a>
    </>
  )
}
function Drifter({ ReviewPanel }: ReviewProps) {
  const [angle, setAngle] = useState(90)
  const [index, change] = useState(0)
  const [verification, inform] = useState("")
  const [comparison, compare] = useState<ReturnType<typeof reproduceOrbitBatch>>()
  const attempt = useRef(0)
  async function verify(files: File[]) {
    const id = ++attempt.current
    compare(undefined)
    if (!files.length) return inform("")
    if (files.length > 241 || files.some(file => file.size > orbitReportLimit))
      return inform("Choose up to 241 orbit reports of at most 32 KiB each.")
    inform("Checking orbit geometry…")
    try {
      const texts = await Promise.all(files.map(file => file.text()))
      if (id !== attempt.current) return
      const checked = reproduceOrbitBatch(texts)
      setAngle(checked.anglesDeg[0])
      compare(checked)
      inform(checked.anglesDeg.length === 1
        ? "Reproduced three paths and eight uncertainty checks at " + checked.anglesDeg[0] + "° from the same JPL solution."
        : "Reproduced all 11 positions at each of " + checked.anglesDeg.length + " distinct angles.")
    } catch {
      if (id === attempt.current)
        inform("Could not reproduce this orbit report. Check the solution, angle and calculations.")
    }
  }
  const report = orbitChecks(angle)
  const positions = [report.nominal, ...report.hypothetical]
  const labels = ["JPL solution", "Parabolic limit", "Bound comparison"]
  const point = positions[index]
  const input =
    "Review the selected path for 1I / ‘Oumuamua using the supplied two-body geometry. " +
    "Compare its radius and reciprocal semimajor axis with the JPL solution. " +
    "The hypothetical paths share perihelion distance and angle, not elapsed time. " +
    "Explain whether the published orbit remains hyperbolic across the parameter ranges, " +
    "one limitation of the corner checks and one follow-up measurement. " +
    "Do not assign confidence levels or infer composition, engineering or life. " +
    JSON.stringify({
      method: report.method, angleDeg: angle, selectedPath: labels[index],
      solution: report.input.solution, epochJD: report.input.epochJD,
      nominal: report.nominal, parabolic: positions[1], bound: positions[2],
      sensitivity: report.checks.map(c => ({
        multiplier: c.multiplier, eccentricity: c.eccentricity,
        inverseAxisPerAU: c.inverseAxisPerAU, radiusAU: c.radiusAU,
      })),
      limits: report.limits,
    })
  const { track, a } = useMemo(
    () => trajectory(point.e, point.qAU),
    [point.e, point.qAU],
  )
  const reference = useMemo(
    () => trajectory(report.input.e, report.input.qAU).track,
    [report.input],
  )
  function download() {
    const link = document.createElement("a")
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
    )
    link.download = report.method + ".json"
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  return (
    <>
      <small>JPL / SOLUTION 16 / JD 2458080.5</small>
      <h1>1I / ‘Oumuamua</h1>
      <p>
        Compare the published orbit with two hypothetical paths at the same
        closest approach. Move the marker to compare distances at the same angle
        from perihelion.
      </p>
      <div className="tabs">
        {labels.map((label, n) => (
          <button
            key={n}
            className={index === n ? "active" : ""}
            aria-pressed={index === n}
            onClick={() => change(n)}
          >
            {label}
          </button>
        ))}
      </div>
      <svg
        viewBox="-4 -3.2 7.2 6.4"
        role="img"
        aria-label="Orbit in the orbital plane with the Sun at the origin"
        style={{ background: "#050d16", width: "100%", height: 210 }}
      >
        {[1, 2, 3].map((r) => (
          <circle
            key={r}
            r={r}
            stroke="#254259"
            strokeWidth=".008"
            fill="none"
          />
        ))}
        <g transform="scale(1 -1)">
          {index !== 0 && (
            <polyline
              points={reference.map((p) => p.join(",")).join(" ")}
              stroke="#a0b7d0"
              strokeDasharray=".09 .06"
              strokeWidth=".024"
              fill="none"
            />
          )}
          <polyline
            points={track.map((p) => p.join(",")).join(" ")}
            stroke="#75eadc"
            strokeWidth=".02"
            fill="none"
          />
          <line
            x1="0"
            y1="0"
            x2={point.xAU}
            y2={point.yAU}
            stroke="#ffd071"
            strokeWidth=".025"
          />
          <circle cx={point.xAU} cy={point.yAU} r=".09" fill="#75eadc" />
          <circle r=".065" fill="#ffd071" />
        </g>
      </svg>
      <label>
        Angle from perihelion · {angle}°
        <input
          aria-label="Angle from perihelion"
          type="range"
          min="-120"
          max="120"
          step="1"
          value={angle}
          onChange={(e) => {
            attempt.current++
            inform("")
            compare(undefined)
            setAngle(Number(e.target.value))
          }}
        />
      </label>
      <h2>
        {labels[index]} · {point.radiusAU.toFixed(6)} AU
      </h2>
      <p>
        e = {point.e.toFixed(6)} ·{" "}
        {a === null
          ? "No finite semimajor axis"
          : "a = " + a.toFixed(3) + " AU"}
        {index !== 0 && " · Dashed line shows the JPL solution."}
      </p>
      {positions.map((p, i) => (
        <div className="record" key={i}>
          {labels[i]}
          <span>{p.radiusAU.toFixed(6)} AU</span>
        </div>
      ))}
      <h2>JPL solution sensitivity</h2>
      <p>
        Vary eccentricity and closest approach together by one or three times
        their reported uncertainties in all four directions. The reciprocal
        semimajor axis stays negative throughout, so the published orbit remains
        hyperbolic under these changes.
      </p>
      {report.checks.map((c) => (
        <div className="record" key={c.multiplier}>
          <strong>{c.multiplier}× uncertainty</strong>
          <span>e {c.eccentricity.map((n) => n.toFixed(6)).join(" to ")}</span>
          <span>
            1/a {c.inverseAxisPerAU.map((n) => n.toFixed(6)).join(" to ")} AU⁻¹
          </span>
          <span>
            Distance {c.radiusAU.map((n) => n.toFixed(6)).join(" to ")} AU
          </span>
        </div>
      ))}
      <button onClick={download}>Download orbit checks</button>
      <details>
        <summary>Reproduce a Drifter report</summary>
        <p>Check up to 241 downloads against solution 16. The smallest verified angle opens first.</p>
        <input type="file" multiple accept=".json,application/json" aria-label="Drifter report"
          style={{ maxWidth: "100%" }}
          onChange={e => {
            void verify(Array.from(e.target.files ?? []))
            e.target.value = ""
          }} />
        {verification && <p role="status">{verification}</p>}
        {comparison && (
          <>
            <p>
              Nominal radius {comparison.nominalRadiusRangeAU.map(n => n.toFixed(6)).join(" to ")} AU.
              {" "}Opposite-angle pairs {comparison.oppositePairs} · Duplicate reports {comparison.duplicates}.
              {" "}All positions use the same observation set.
            </p>
            {comparison.anglesDeg.length > 1 && (
              <label>Verified angle
                <select value={angle} onChange={e => setAngle(Number(e.target.value))}>
                  {comparison.anglesDeg.map(n => <option key={n} value={n}>{n}°</option>)}
                </select>
              </label>
            )}
          </>
        )}
      </details>
      <p>
        Solar two-body approximation in the orbital plane. Rings are spaced by 1
        AU. These ranges omit correlations and perturbations. They do not
        predict position at a particular time or establish composition or
        engineering.
      </p>
      <a
        href="https://ssd.jpl.nasa.gov/tools/sbdb_lookup.html#/?sstr=1I"
        target="_blank"
        rel="noreferrer"
      >
        JPL Small-Body Database
      </a>
      <ReviewPanel key={angle + ":" + index} input={input} />
    </>
  )
}
function PulsePlot({ values }: { values: number[] }) {
  const r = pulse(values)
  return (
    <>
      <Chart
        points={values.map((v, i) => [i, v])}
        highlights={r.hits}
        label="Sample number vs mean intensity · amber marks values at least eight robust deviations above median"
      />
      <h2>
        {r.flat
          ? "Insufficient variation"
          : r.hits.length + " threshold crossings"}
      </h2>
      <p>
        Peak robust score {r.score.toFixed(2)}. The screen uses 1.4826 times the
        median absolute deviation. Interference, isolated glitches and gain
        changes can all trigger it. No dispersion correction or source
        identification is performed.
      </p>
    </>
  )
}
type ReviewProps = { ReviewPanel: React.ComponentType<{ input: string }> }

function PulseSweep({ windows, ReviewPanel, busy }: ReviewProps & {
  windows: PulseWindow[]
  busy: boolean
}) {
  const [index, setIndex] = useState(0)
  const result = useMemo(() => simultaneousPulses(windows), [windows])
  const selected = windows[index]
  // Use only locally recomputed measurements. Imported file contents,
  // account details and the user's research log never enter this prompt.
  const row = result.windows[index]
  const input =
    "Review this Lighthouse radio pulse screen of HIP 35136 from Green Bank. " +
    "Give a skeptical interpretation in 100 words, one plausible instrumental or interference " +
    "explanation and a specific follow-up test. Do not infer life or statistical significance. " +
    "One recording, no off-source control or dispersion correction. Each of 273 integrations " +
    "lasts 1.074 s. A crossing is a 256-channel mean at least 8 scaled median absolute deviations " +
    "above the median. A flat series is unassessable. For each crossing, below and flat list " +
    "which of eight 32-channel blocks, omitted one at a time, remove the crossing or leave zero spread. " +
    "Other windows crossing in the same integration are not independent observations. " +
    JSON.stringify({
      method: "lighthouse-1", window: row.window, band: band(selected.id),
      checkedWindows: result.windows.map(w => w.window),
      flat: row.flat, maximumScore: row.flat ? null : row.score,
      crossings: selected.omissions.map(({ sample, below, flat }) => ({
        sample, below, flat,
        coincidentWindows: result.events.find(e => e.sample === sample)!.windows
          .filter(n => n !== row.window),
      })),
    })
  function download() {
    const data = pulseReport(windows)
    const a = document.createElement("a")
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
    )
    a.download =
      "lighthouse-" +
      result.windows[0].window +
      "-" +
      result.windows.at(-1)!.window +
      ".json"
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  return (
    <>
      {windows.length > 1 && (
        <>
          <h2>
            {result.shared} shared time{" "}
            {result.shared === 1 ? "sample" : "samples"}
          </h2>
          <p>
            A shared sample means at least two windows crossed the threshold in
            the same integration. These windows come from one telescope
            recording. Coincidences can reflect interference or gain changes.
          </p>
          {result.events
            .filter((e) => e.windows.length > 1)
            .map((e) => (
              <p key={e.sample}>
                Sample {e.sample} · windows {e.windows.join(", ")}
              </p>
            ))}
          <label>
            Inspect pulse window
            <select
              value={index}
              onChange={(e) => setIndex(Number(e.target.value))}
            >
              {result.windows.map((row, i) => (
                <option key={row.window} value={i}>
                  #{row.window} ·{" "}
                  {row.flat ? "Flat" : row.hits.length + " crossings"}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      <p>
        Window #{selected.id + 1} · {band(selected.id)}
      </p>
      <PulsePlot values={selected.values} />
      {selected.omissions.length > 0 && (
        <details>
          <summary>Does one frequency block drive the peak?</summary>
          <p>
            We remove each of eight 32-channel blocks in turn and recompute the
            threshold across all 273 samples. Block numbers follow the recording
            order.
          </p>
          {selected.omissions.map(({ sample, below, flat }) => (
            <p key={sample}>
              Sample {sample} · {8 - below.length - flat.length} of 8 omissions
              retained the crossing.
              {below.length > 0 &&
                " Below threshold without block " +
                  below.join(", ") +
                  " (one at a time)."}
              {flat.length > 0 &&
                " Insufficient variation without block " +
                  flat.join(", ") +
                  "."}
            </p>
          ))}
          <p>
            This measures sensitivity to channel selection. The tests reuse data
            and cannot identify the source.
          </p>
        </details>
      )}
      <button onClick={download}>Download pulse measurements</button>
      {!busy && <ReviewPanel key={selected.id} input={input} />}
    </>
  )
}
function Search({ mode, ReviewPanel }: ReviewProps & { mode: string }) {
  const [message, status] = useState(""),
    [values, series] = useState<number[]>([]),
    [target, setTarget] = useState(2)
  const [transit, curve] = useState<Transit | null>(null)
  const [verified, setVerified] = useState<Transit[]>([])
  const [gpu, accelerate] = useState(false),
    [backend, report] = useState("")
  const [width, setWidth] = useState(1)
  const [sweep, setSweep] = useState<PulseWindow[]>([])
  const [packets, setPackets] = useState<string[]>([])
  const [combined, setCombined] = useState<PulseSummary>()
  const [replayStatus, showReplay] = useState("")
  const fileRead = useRef(0)
  async function selectReports(files: File[]) {
    const attempt = ++fileRead.current
    setPackets([])
    showReplay("Checking reports…")
    try {
      if (files.length > 256 || files.some(file => file.size > pulseReportLimit) ||
          files.reduce((n, file) => n + file.size, 0) > pulseBatchLimit) throw Error()
      const texts = await Promise.all(files.map(file => file.text()))
      if (fileRead.current !== attempt) return
      const { numbers, duplicates } = previewPulses(texts)
      setPackets(texts)
      showReplay((texts.length > 1
        ? texts.length + " reports · " + duplicates + " overlapping " + (duplicates === 1 ? "entry" : "entries") + " · "
        : "Starts at window " + numbers[0] + " · ") + numbers.length +
        " to check · " + (numbers.length * 273 * 256 * 4 / 1e6).toFixed(1) + " MB of observations.")
    } catch {
      if (attempt === fileRead.current) showReplay("Invalid Lighthouse report or conflicting measurements. Check the file limits and release.")
    }
  }
  async function replaySweep() {
    const ctl = new AbortController()
    task.current = ctl
    try {
      const { windows, summary } = await reproducePulseBatch(packets, id => {
        showReplay("Rechecking window " + (id + 1) + "…")
        return fetchWindow(id, ctl.signal)
      }, ctl.signal)
      setPackets([])
      showReplay("")
      if (packets.length > 1) {
        setCombined(summary)
        return
      }
      setTarget(windows[0].id)
      setWidth(windows.length)
      setSweep(windows)
      report("CPU reproduced " + windows.length + " windows. Original GPU use and signal origin are unverified.")
    } catch {
      showReplay((ctl.signal.aborted ? "Replay stopped." :
        "Could not reproduce the report. Check the measurements and observation access.") +
        (sweep.length ? " The previous sweep is still displayed." : ""))
    } finally {
      task.current = null
    }
  }
  function resetSweep() {
    setSweep([])
    report("")
    status("")
  }
  const [rows, update] = useState<
    { id: number; host: string; frequency: number }[] | null
  >(null)
  const [start, changeBand] = useState(258)
  const [loaded, cache] = useState<Band>([])
  const [audits, saveAudits] = useState<
    Awaited<ReturnType<typeof auditBand>>[]
  >([])
  const [auditStatus, reportAudit] = useState("")
  const [auditing, setAuditing] = useState(false)
  const [selected, inspect] = useState(0)
  const task = useRef<AbortController | null>(null)
  useEffect(() => () => task.current?.abort(), [])
  const [threshold, select] = useState(1000)
  const [busy, lock] = useState(false)
  async function run(task: () => Promise<void>) {
    lock(true)
    status("")
    try {
      await task()
    } catch {
      status("Cannot analyze this input. Check the data and try again.")
    } finally {
      lock(false)
    }
  }
  async function lighthouse() {
    const ctl = new AbortController()
    task.current = ctl
    resetSweep()
    const batch: PulseWindow[] = []
    let verifier = gpu ? pulseVerifier(ctl.signal) : undefined
    try {
      for (let id = target; id < target + width; id++) {
        report(
          "Analyzing window #" +
            (id + 1) +
            " · " +
            (batch.length + 1) +
            " of " +
            width,
        )
        const data = new Float32Array(await fetchWindow(id, ctl.signal))
        ctl.signal.throwIfAborted()
        const values = timeSeries(data)
        const output = verifier ? await verifier.series(data) : null
        ctl.signal.throwIfAborted()
        const gpuVerified = gpuAgrees(values, output)
        if (!gpuVerified) {
          verifier?.close()
          verifier = undefined
        }
        batch.push({ id, values, gpuVerified, omissions: pulseOmissions(data) })
      }
      setSweep(batch)
      report(
        gpu
          ? "WebGPU agreed with CPU on " +
              batch.filter((b) => b.gpuVerified).length +
              " of " +
              width +
              " windows. CPU results shown." +
              (verifier
                ? ""
                : " GPU unavailable or inconsistent. Remaining checks stopped.")
          : "CPU · " + width + " checked",
      )
    } catch (e) {
      report("")
      if (!ctl.signal.aborted) throw e
      status("Pulse scan stopped. No partial results saved.")
    } finally {
      verifier?.close()
      task.current = null
    }
  }
  async function surveyArchive() {
    const ctl = new AbortController()
    task.current = ctl
    setAuditing(true)
    let completed = audits
    try {
      while (completed.length < 9) {
        const progress = (n: number) =>
          reportAudit(
            "Band " +
              (completed.length + 1) +
              " of 9 · " +
              (16 * completed.length + n) +
              " / 144 windows loaded",
          )
        progress(0)
        const results = await auditBand(
          256 + completed.length,
          ctl.signal,
          progress,
        )
        ctl.signal.throwIfAborted()
        // Commit whole bands only. Drop raw lists before the next download.
        completed = [...completed, results]
        saveAudits(completed)
      }
      reportAudit("All 144 windows checked · 9 bands complete")
    } catch {
      reportAudit(
        (ctl.signal.aborted
          ? "Survey stopped"
          : "Band download or verification failed") +
          " · " +
          completed.length +
          " of 9 bands complete. Retry starts at band " +
          (completed.length + 1) +
          ".",
      )
    } finally {
      ctl.abort()
      task.current = null
      setAuditing(false)
    }
  }
  async function archive() {
    const ctl = new AbortController()
    task.current = ctl
    try {
      const band = await loadBand(start, ctl.signal)
      const hits: { id: number; host: string; frequency: number }[] = []
      for (const { id, scans } of band) {
        const retained: number[][] = []
        compare(scans, id, retained)
        for (const [frequency] of retained)
          hits.push({ id, host: hostFor(id), frequency })
      }
      cache(band)
      inspect(hits[0]?.id ?? 0)
      update(hits)
    } catch (e) {
      if (!ctl.signal.aborted) throw e
    } finally {
      ctl.abort()
      task.current = null
    }
  }
  return (
    <>
      {mode === "Eclipse" && (
        <>
          <h1>Stellar dimming</h1>
          <p>Recover known transits using the TESS archive.</p>
          <div className="tabs">
            {(["HD 39091", "LHS 3844"] as const).map((host) => (
              <button
                disabled={busy}
                key={host}
                onClick={() => {
                  setVerified([])
                  void run(async () => curve(await analyzeLight(host)))
                }}
              >
                {host}
              </button>
            ))}
          </div>
          <label>
            Verify three-sector JSON
            <input
              type="file"
              accept=".json,application/json"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ""
                if (!file) return
                curve(null)
                setVerified([])
                void run(async () => {
                  try {
                    const checked = await verifyComparison(file)
                    setVerified(checked)
                    curve(checked[0])
                    status(
                      checked.map((r) => r.host).join(", ") +
                        " · All three sectors match the bundled TESS measurements for each listed system. This repeats the original analysis.",
                    )
                  } catch {
                    status("Could not verify this file. Use an unchanged TESS comparison or run up to 1 MB.")
                  }
                })
              }}
            />
          </label>
          {verified.length > 1 && (
            <label>
              Verified system
              <select
                value={transit?.host}
                onChange={(e) =>
                  curve(verified.find((r) => r.host === e.target.value) ?? null)
                }
              >
                {verified.map((r) => (
                  <option key={r.host}>{r.host}</option>
                ))}
              </select>
            </label>
          )}
          {transit && <Eclipse report={transit} ReviewPanel={busy ? undefined : ReviewPanel} />}
        </>
      )}
      {mode === "Lighthouse" && (
        <>
          <h1>Radio pulse screen</h1>
          <p>
            HIP 35136 · 273 time samples, 1.074 seconds each. Search for brief
            increases in the mean power across 256 frequency channels.
          </p>
          <label>
            GBT frequency window
            <select
              disabled={busy}
              value={target}
              onChange={(e) => {
                setTarget(+e.target.value)
                if (+e.target.value + width > 256) setWidth(1)
                resetSweep()
              }}
            >
              {Array.from({ length: 256 }, (_, i) => (
                <option key={i} value={i}>
                  #{i + 1} · {band(i)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Consecutive windows
            <select
              value={width}
              disabled={busy}
              onChange={(e) => {
                setWidth(Number(e.target.value))
                resetSweep()
              }}
            >
              {[1, 2, 4, 8, 16]
                .filter((n) => target + n <= 256)
                .map((n) => (
                  <option key={n} value={n}>
                    {n} · {((n * 273 * 256 * 4) / 1e6).toFixed(1)} MB
                  </option>
                ))}
            </select>
          </label>
          <button
            disabled={busy}
            onClick={() => {
              setTarget(208)
              setWidth(4)
              resetSweep()
            }}
          >
            Select example · 209–212
          </button>
          <button
            disabled={busy}
            className="primary"
            onClick={() => run(lighthouse)}
          >
            {width === 1 ? "Analyze time series" : "Scan " + width + " windows"}
          </button>
          {busy && (
            <button onClick={() => task.current?.abort()}>
              Stop pulse scan
            </button>
          )}
          <button
            disabled={busy}
            aria-pressed={gpu}
            onClick={() => {
              accelerate(!gpu)
              resetSweep()
            }}
          >
            WebGPU verification · {gpu ? "On" : "Off"}
          </button>
          {backend && <p role="status">{backend}</p>}
          <details>
            <summary>Reproduce a pulse report</summary>
            <p>Choose one report to replace the sweep after verification or several to
              compare shared samples separately. Files stay in this tab. Only selected
              windows are requested when you start. Up to 256 JSON files, 512 KiB
              each and 4 MiB total.</p>
            <input type="file" multiple accept=".json" aria-label="Lighthouse report"
              style={{ maxWidth: "100%" }} disabled={busy}
              onChange={e => {
                const files = Array.from(e.target.files ?? [])
                e.target.value = ""
                if (files.length) void selectReports(files)
              }} />
            {replayStatus && <p role="status">{replayStatus}</p>}
            <button disabled={busy || !packets.length} onClick={() => run(replaySweep)}>
              Reproduce with CPU
            </button>
            {combined && (
              <>
                <h2>Last verified comparison</h2>
                <p role="status">
                  {combined.windows.length} of 256 windows reproduced · {combined.reports} reports
                  {" · "}{combined.duplicates} duplicate {combined.duplicates === 1 ? "entry" : "entries"} ignored.
                </p>
                <p>{combined.shared} shared {combined.shared === 1 ? "sample" : "samples"} · {combined.sharedOnlyAfterMerge.length} shared
                  only after combining reports. All windows come from one recording.
                  Overlap cannot establish independent confirmation.</p>
                {combined.events.filter(e => e.windows.length > 1).map(e => (
                  <p key={e.sample}>
                    Sample {e.sample} · windows {e.windows.join(", ")}
                    {combined.sharedOnlyAfterMerge.includes(e.sample) && " · across reports"}
                  </p>
                ))}
                <button onClick={() => {
                  const a = document.createElement("a")
                  a.href = URL.createObjectURL(new Blob([JSON.stringify(combined, null, 2)],
                    { type: "application/json" }))
                  a.download = "lighthouse-comparison.json"
                  a.click()
                  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
                }}>Download verified pulse comparison</button>
              </>
            )}
          </details>
          {!!sweep.length && <PulseSweep key={sweep[0].id + "-" + sweep.length}
            windows={sweep} ReviewPanel={ReviewPanel} busy={busy} />}
          <a href={source}>Original GBT filterbank</a>
        </>
      )}
      {mode === "Archive" && (
        <>
          <h1>Test for common interference</h1>
          <p>
            Rerun a 100 MHz cadence filter across 16 directions. Compare the
            retained first-pointing frequencies. Repetition across unrelated
            stars can indicate interference. A wider tolerance also increases
            chance matches.
          </p>
          <label>
            Frequency band{" "}
            <select
              aria-label="Frequency band"
              value={start}
              disabled={busy}
              onChange={(e) => {
                changeBand(Number(e.target.value))
                update(null)
                cache([])
                status("")
              }}
            >
              {Array.from({ length: 9 }, (_, i) => 256 + i).map((id) => (
                <option key={id} value={id}>
                  {rangeFor(id)}–{rangeFor(id) + 100} MHz
                </option>
              ))}
            </select>
          </label>
          <button
            disabled={busy}
            className="primary"
            onClick={() => run(archive)}
          >
            {busy && !auditing ? "Comparing directions…" : "Compare 16 targets"}
          </button>
          {busy && !auditing && (
            <button onClick={() => task.current?.abort()}>
              Cancel comparison
            </button>
          )}
          {rows && (
            <>
              {rows.length > 0 && (
                <>
                  <label>
                    Inspect a retained window{" "}
                    <select
                      aria-label="Retained window"
                      value={selected}
                      onChange={(e) => inspect(Number(e.target.value))}
                    >
                      {[...new Set(rows.map((r) => r.id))].map((id) => (
                        <option key={id} value={id}>
                          {hostFor(id)} · #{id + 1}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Interference key={selected} id={selected} loaded={loaded} />
                </>
              )}
              <div className="tabs">
                {[1000, 25000, 100000].map((hz) => (
                  <button
                    key={hz}
                    className={threshold === hz ? "active" : ""}
                    onClick={() => select(hz)}
                  >
                    ±{hz / 1000} kHz
                  </button>
                ))}
              </div>
              <p>
                {rows.length} retained hits · other directions within tolerance
              </p>
              {coincidences(rows, threshold).map((r, i) => (
                <div key={i} className="record">
                  <span>
                    {r.host} · {r.frequency.toFixed(6)} MHz
                  </span>
                  <span>{r.others.join(", ") || "None"}</span>
                </div>
              ))}
              <RecoveryCheck key={loaded[0]?.id} band={loaded} />
            </>
          )}
          <h2>Survey all nine bands</h2>
          <p>
            Check 144 windows across 16 stars and compare retained frequencies
            with 90 other pointings per hit. Downloads about 12 MB. Stay in
            Archive to keep progress.
          </p>
          {auditing ? (
            <button onClick={() => task.current?.abort()}>
              Stop archive survey
            </button>
          ) : (
            audits.length < 9 && (
              <button disabled={busy} onClick={() => run(surveyArchive)}>
                {audits.length
                  ? "Resume archive survey"
                  : "Scan all nine bands"}
              </button>
            )
          )}
          {auditStatus && <p role="status">{auditStatus}</p>}
          <ArchiveResults bands={audits} />
        </>
      )}
      {mode === "Open research" && (
        <>
          <DetectorCheck />
          <h1>Try your own measurements</h1>
          <p>
            Select a plain text or CSV file with 8–2,000 numeric intensity
            samples, separated by spaces, newlines or commas. No headers. It
            stays in this tab. This local test earns no points.
          </p>
          <input
            type="file"
            accept=".txt,.csv"
            onChange={(e) => {
              const file = e.target.files?.[0]
              series([])
              if (file)
                void run(async () => {
                  if (file.size > 100000) throw Error()
                  const data = (await file.text())
                    .trim()
                    .split(/[,\s]+/)
                    .map((x) => (x ? Number(x) : NaN))
                  if (
                    data.length > 2000 ||
                    data.length < 8 ||
                    !data.every(Number.isFinite)
                  )
                    throw Error()
                  series(data)
                })
            }}
          />
          <p>
            <a
              target="_blank"
              rel="noreferrer"
              href="https://github.com/aarontjoseph/listener-1379/issues/new/choose"
            >
              Propose a versioned research method ↗
            </a>
          </p>
        </>
      )}
      {message && <p role="alert">{message}</p>}
      {!!values.length && <PulsePlot values={values} />}
    </>
  )
}
function DetectorCheck() {
  const [report, setReport] = useState<ReturnType<typeof score>>()
  const [error, warn] = useState("")
  const [busy, wait] = useState(false)
  async function load(file: File) {
    wait(true)
    warn("")
    setReport(undefined)
    try {
      if (file.size > maxBytes)
        throw Error("Use a prediction file up to 64 KiB.")
      setReport(score(JSON.parse(await file.text())))
    } catch (e) {
      warn(e instanceof SyntaxError ? "Invalid prediction JSON." : String(e))
    } finally {
      wait(false)
    }
  }
  return (
    <section className="evidenceCheck">
      <h2>Compare a radio detector</h2>
      <p>
        Test a proposed method against five planted signals and simulated
        interference. Load a channel-check-1 prediction file from the{" "}
        <a
          href="https://github.com/aarontjoseph/listener-1379/blob/main/CONTRIBUTING.md#compare-radio-detectors"
          target="_blank"
          rel="noreferrer"
        >
          contributor benchmark ↗
        </a>
        . The file stays in this tab.
      </p>
      <input
        type="file"
        accept=".json"
        aria-label="Detector predictions"
        disabled={busy}
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ""
          if (file) void load(file)
        }}
      />
      {error && <p role="alert">{error}</p>}
      {report && (
        <>
          <p role="status">
            {report.method} · {report.synthetic.recovered} of{" "}
            {report.synthetic.planted} recovered · {report.synthetic.extra}{" "}
            extra flags across {report.synthetic.nonTargets} other channels
          </p>
          <p>
            On the same synthetic inputs, persistent-1 recovered 2 with no extra
            flags. interval-1 recovered 4 with 8 extra flags.
          </p>
          {report.results.map((row) => (
            <p key={row.name}>
              {row.groundTruth
                ? "HIP 35136 · Window 3 · " +
                  row.offsets.length +
                  " flagged. Origin unknown. Excluded from scoring."
                : row.name +
                  " · " +
                  row.missed?.length +
                  " missed · " +
                  row.extra?.length +
                  " extra"}
            </p>
          ))}
          <p>
            These public examples check the submitted predictions only. They
            cannot validate the code or estimate performance on new
            observations.
          </p>
        </>
      )}
    </section>
  )
}
export function Worksheet({
  packet,
  number,
}: {
  packet: string
  number: number
}) {
  const [busy, setBusy] = useState(false)
  const [failed, fail] = useState(false)
  async function download() {
    setBusy(true)
    fail(false)
    try {
      const text = await replayWorksheet(packet)
      saveMarkdown(text, "review-" + number + ".md")
    } catch {
      fail(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button disabled={busy} onClick={download}>
        Download review worksheet
      </button>
      {failed && (
        <p role="alert">
          Could not verify this worksheet. Replay the observation again.
        </p>
      )}
    </>
  )
}
function saveMarkdown(text: string, filename: string) {
  const link = document.createElement("a")
  link.href = URL.createObjectURL(new Blob([text], { type: "text/markdown" }))
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
function LocalReplay() {
  const [worksheets, setWorksheets] = useState("")
  const [packet, savePacket] = useState("")
  const [single, setResult] = useState<Awaited<
    ReturnType<typeof replayPacket>
  > | null>(null)
  const [audit, setAudit] = useState<Awaited<
    ReturnType<typeof replayBatch>
  > | null>(null)
  const [index, choose] = useState(0)
  const [progress, report] = useState("")
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  const result = single ?? audit?.windows[index]
  const [busy, setBusy] = useState(false)
  const [error, warn] = useState("")
  async function read(files: File[]) {
    const ctl = new AbortController()
    active.current = ctl
    setBusy(true)
    setResult(null)
    savePacket("")
    setAudit(null)
    setWorksheets("")
    choose(0)
    report("")
    warn("")
    try {
      if (files.length > 1) {
        const update = (n: number) =>
          report("Checked " + n + " of " + files.length + " files")
        update(0)
        const summary = await reviewBatch(files, ctl.signal, update)
        ctl.signal.throwIfAborted()
        setAudit(summary.audit)
        setWorksheets(summary.markdown)
        return
      }
      const file = files[0]
      if (file.size > packetLimit) throw Error("Replay file exceeds 2 MiB.")
      const text = await file.text()
      const verified = await replayPacket(text)
      ctl.signal.throwIfAborted()
      savePacket(text)
      setResult(verified)
    } catch (e) {
      warn(
        ctl.signal.aborted
          ? "Replay stopped. No partial report saved."
          : e instanceof Error
            ? e.message
            : "Unable to read replay file.",
      )
    } finally {
      active.current = null
      setBusy(false)
    }
  }
  function download() {
    const link = document.createElement("a")
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(audit, null, 2)], { type: "application/json" }),
    )
    link.download = "listener-replay-audit.json"
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  return (
    <>
      <h1>Replay a radio measurement</h1>
      <p>
        Choose up to 400 replay files from probes or the evidence viewer, up to
        2 MiB each. Listener checks each observation against this release and
        runs both calculations locally. Files stay on your device.
      </p>
      <input
        type="file"
        aria-label="Local replay JSON"
        multiple
        accept=".json"
        disabled={busy}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ""
          if (files.length) void read(files)
        }}
      />
      {busy && (
        <>
          <p role="status">{progress || "Checking observation…"}</p>
          <button onClick={() => active.current?.abort()}>Stop replay</button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {audit && (
        <section className="evidenceCheck">
          <strong>
            {audit.files - audit.rejected.length} of {audit.files} files
            verified
          </strong>
          <p>
            {audit.windows.length} distinct windows · {audit.flaggedWindows}{" "}
            flagged · {audit.duplicates} duplicate files
          </p>
          {!!audit.rejected.length && (
            <p role="alert">
              Failed checks at file positions {audit.rejected.join(", ")}. These
              files are excluded.
            </p>
          )}
          {!!audit.windows.length && (
            <label>
              Verified window{" "}
              <select
                value={index}
                onChange={(e) => choose(Number(e.target.value))}
              >
                {audit.windows.map((r, i) => (
                  <option key={r.key} value={i}>
                    {r.host} · #{r.window} · {r.hits} hits
                  </option>
                ))}
              </select>
            </label>
          )}
          <button onClick={download}>Download replay audit</button>
          {worksheets && (
            <button
              onClick={() =>
                saveMarkdown(worksheets, "listener-radio-follow-up.md")
              }
            >
              Download flagged worksheets
            </button>
          )}
        </section>
      )}
      {result && (
        <section className="evidenceCheck">
          <h2>
            {result.host} · Window #{result.window}
          </h2>
          <p role="status">
            Verified locally · {result.hits}{" "}
            {result.hits === 1 ? "hit" : "hits"}
          </p>
          <p>
            Campaign key · <code>{result.key}</code>
            <br />
            Window SHA-256 · <code>{result.windowSha256}</code>
          </p>
          <p>
            Both implementations agree on the same archived input. This check
            cannot establish signal origin, contributor identity or independent
            observation.
          </p>
          {single && single.hits > 0 && (
            <Worksheet packet={packet} number={single.window} />
          )}
        </section>
      )}
    </>
  )
}
function TraceCheck() {
  const [packet, setPacket] = useState<File>()
  const [samples, setSamples] = useState<File>()
  const [busy, setBusy] = useState(false)
  const [status, report] = useState("")
  async function run() {
    if (!packet || !samples || busy) return
    setBusy(true)
    report("")
    try {
      if (packet.size > packetLimit || samples.size !== traceBytes)
        throw Error()
      const result = await verifyTrace(
        JSON.parse(await packet.text()),
        await samples.arrayBuffer(),
      )
      report(
        `Window #${result.window} · Channel ${result.channel} · ${result.verifiedRows} rows verified · ${result.brightRows} at or above threshold.`,
      )
    } catch {
      report(
        "Could not verify the channel trace. Use the original JSON and samples from the same HIP window.",
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <details>
      <summary>Verify a channel trace</summary>
      <p>
        Choose the channel JSON and the matching .f32 samples from HIP 35136
        evidence. This checks the window checksum and recalculates every row
        locally. It cannot identify the signal source.
      </p>
      <label>
        Channel trace JSON
        <input
          type="file"
          accept=".json"
          disabled={busy}
          onChange={(e) => {
            report("")
            setPacket(e.target.files?.[0])
          }}
        />
      </label>
      <label>
        HIP samples
        <input
          type="file"
          accept=".f32"
          disabled={busy}
          onChange={(e) => {
            report("")
            setSamples(e.target.files?.[0])
          }}
        />
      </label>
      <button disabled={!packet || !samples || busy} onClick={run}>
        Verify channel rows
      </button>
      <p role="status">{status}</p>
    </details>
  )
}
function RegistryCheck() {
  const [rows, setRows] = useState<ReturnType<typeof prepareRegistry>>([])
  const [merged, setMerged] = useState<ReturnType<typeof mergeRegistries>>()
  const [verified, setVerified] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, report] = useState("")
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  async function read(files: File[]) {
    setBusy(true)
    setRows([])
    setVerified(false)
    setMerged(undefined)
    report("")
    try {
      if (
        files.length > 32 ||
        files.reduce((sum, file) => sum + file.size, 0) > 16 * 1024 * 1024
      )
        return report("Select up to 32 files totaling at most 16 MiB.")
      if (files.some((file) => file.size > packetLimit))
        return report("Registry exceeds 2 MiB.")
      const selection = mergeRegistries(
        await Promise.all(
          files.map(async (file) => JSON.parse(await file.text())),
        ),
      )
      setRows(prepareRegistry(selection.packet))
      setMerged(selection)
    } catch {
      report(
        "Invalid radio registry or conflicting measurements. Check the files and campaign version.",
      )
    } finally {
      setBusy(false)
    }
  }
  async function run() {
    if (active.current) return
    setVerified(false)
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    let flags = 0,
      done = 0
    try {
      for (const row of rows) {
        report("Checking window #" + (row.id + 1))
        const { result } = await measure(row.id, controller.signal)
        controller.signal.throwIfAborted()
        if (!row.matches(result))
          return report("Measurement mismatch at window #" + (row.id + 1))
        if (result.hits) flags++
        done++
      }
      report("All measurements match · flagged windows " + flags)
      setVerified(true)
    } catch {
      report(
        controller.signal.aborted
          ? "Stopped"
          : "Could not verify window #" +
              (rows[done].id + 1) +
              ". Check your connection and release.",
      )
    } finally {
      report(
        (previous) => previous + " · " + done + "/" + rows.length + " verified",
      )
      active.current = null
      setBusy(false)
    }
  }
  const hip = rows.filter((row) => row.power).length
  return (
    <>
      <h1>Verify a radio registry</h1>
      <TraceCheck />
      <p>
        Choose one or more registry exports from Network, Auto scan or CPU
        workers. Files stay here. Starting the check requests each distinct
        observation from Listener and runs two calculations on your device.
      </p>
      <input
        type="file"
        aria-label="Local registry JSON"
        accept=".json"
        multiple
        disabled={busy}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ""
          if (files.length) void read(files)
        }}
      />
      {rows.length > 0 && (
        <section className="evidenceCheck">
          <p>
            {rows.length} total · {hip} HIP 35136 · {rows.length - hip} cadence
          </p>
          {merged && merged.files > 1 && (
            <>
              <p>
                {merged.files} files · {merged.overlaps} duplicate rows removed.
                Each window keeps the highest reported repeat count.
              </p>
              {verified && (
                <button
                  onClick={() => {
                    const link = document.createElement("a")
                    link.href = URL.createObjectURL(
                      new Blob([JSON.stringify(merged.packet, null, 2)], {
                        type: "application/json",
                      }),
                    )
                    link.download = "listener-merged-registry.json"
                    link.click()
                    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
                  }}
                >
                  Download combined registry
                </button>
              )}
            </>
          )}
          {hip > 0 && (
            <p>
              About {Math.ceil(hip * 0.28)} MB for HIP windows. A local server
              may first download the 72 MB recording.
            </p>
          )}
          {busy ? (
            <button onClick={() => active.current?.abort()}>
              Stop verification
            </button>
          ) : (
            <button onClick={run}>Verify measurements</button>
          )}
          <p>
            This checks the listed measurements only. It cannot confirm
            coverage, repeat counts or signal origin.
          </p>
        </section>
      )}
      <p role="status">{status}</p>
    </>
  )
}
export function Laboratory({ ReviewPanel }: ReviewProps) {
  const [mode, choose] = useState(methods[0])
  return (
    <>
      <div className="tabs">
        {methods.map((m) => (
          <button
            key={m}
            className={m === mode ? "active" : ""}
            onClick={() => choose(m)}
          >
            {m}
          </button>
        ))}
      </div>
      <p>Local research exercises · no leaderboard points.
        {["Lighthouse", "Atmosphere", "Drifter", "Afterglow", "Eclipse"].includes(mode) && " Optional AI review sends the selected measurements only when you choose Send for review."}</p>
      {mode === "Radio registry" ? (
        <RegistryCheck />
      ) : mode === "Replay file" ? (
        <LocalReplay />
      ) : mode === "Calibration" ? (
        <CalibrationPanel />
      ) : mode === "Atmosphere" ? (
        <Atmosphere ReviewPanel={ReviewPanel} />
      ) : mode === "Afterglow" ? (
        <Afterglow ReviewPanel={ReviewPanel} />
      ) : mode === "Drifter" ? (
        <Drifter ReviewPanel={ReviewPanel} />
      ) : (
        <Search key={mode} mode={mode} ReviewPanel={ReviewPanel} />
      )}
    </>
  )
}
