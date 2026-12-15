import { useEffect, useRef, useState } from "react"
import { Interference, loadBand } from "./InterferencePanel"
import { CalibrationPanel } from "./CalibrationPanel"
import type { Band } from "./interference.mjs"
import { fetchWindow } from "./replay.mjs"
import {
  color,
  trajectory,
  spectrum,
  timeSeries,
  pulse,
  coincidences,
} from "./methods"
import spectrumData from "./wasp39.json"
import { gpuSeries } from "./pulse-gpu.mjs"
import { hostFor, rangeFor, compare } from "./cadence.mjs"
import { analyzeLight, Eclipse, type Transit } from "./Eclipse"
import { source, band } from "./science.mjs"

const methods = [
  "Atmosphere",
  "Afterglow",
  "Drifter",
  "Lighthouse",
  "Calibration",
  "Archive",
  "Eclipse",
  "Open research",
]
function Chart({
  points,
  highlights = [],
  label,
}: {
  points: number[][]
  highlights?: number[]
  label: string
}) {
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1])
  const x = Math.min(...xs),
    y = Math.min(...ys),
    dx = Math.max(...xs) - x || 1,
    dy = Math.max(...ys) - y || 1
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
        {points.map(([a, b], i) => (
          <circle
            key={i}
            cx={20 + (640 * (a - x)) / dx}
            cy={128 - (110 * (b - y)) / dy}
            r={highlights.includes(i) ? 4 : 2.3}
            fill={highlights.includes(i) ? "#ffb650" : "#69dbcf"}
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
function Atmosphere() {
  const result = spectrum(spectrumData)
  return (
    <>
      <small>JWST / NIRSPEC G395H</small>
      <h1>WASP-39 b</h1>
      <p>
        When this gas giant crosses its star, its atmosphere blocks different
        amounts of light at different wavelengths. The highlighted region
        includes a known carbon dioxide feature.
      </p>
      <Chart
        points={spectrumData.map((p) => [
          p.centralwavelng,
          p.plntransdep * 10000,
        ])}
        highlights={spectrumData.flatMap((p, i) =>
          p.centralwavelng >= 4.25 && p.centralwavelng < 4.35 ? [i] : [],
        )}
        label="Wavelength (µm) vs transit depth (parts per million)"
      />
      <h2>+{result.difference.toFixed(0)} ppm near 4.3 µm</h2>
      <p>
        The median depth at 4.25–4.35 µm exceeds the average of the 4.05–4.15
        and 4.50–4.60 µm medians. This descriptive comparison ignores covariance
        and wavelength-dependent systematics. Carbon dioxide occurs without
        biology. The spectrum alone cannot establish life.
      </p>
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
function Afterglow() {
  const c = color(4.082, 3.696, 0.015, 0.021)
  return (
    <>
      <small>ALLWISE / J081824.16-123806.1</small>
      <h1>HD 69830</h1>
      <p>
        Compare WISE brightness at 12 and 22 microns to check for red infrared
        color.
      </p>
      <div className="record">
        W3 · 12 µm<span>4.082 ± 0.015 mag</span>
      </div>
      <div className="record">
        W4 · 22 µm<span>3.696 ± 0.021 mag</span>
      </div>
      <h2>
        W3 − W4 = {c.value.toFixed(3)} ± {c.error.toFixed(3)} mag
      </h2>
      <p>
        The long-to-short flux ratio relative to a zero-color source is{" "}
        {c.relative.toFixed(2)}×. The uncertainty assumes independent catalog
        errors. Warm dust is a natural explanation. Measuring an excess requires
        an appropriate stellar model and checks for contamination. Color alone
        provides no evidence for technology.
      </p>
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
function Drifter() {
  const [e, change] = useState(1.201133796102373)
  const { track, a, bound } = trajectory(e, 0.2559115812959116)
  return (
    <>
      <small>JPL / SOLUTION 16 / JD 2458080.5</small>
      <h1>1I / ‘Oumuamua</h1>
      <p>
        Compare the published hyperbolic orbit with a hypothetical bound orbit
        at the same closest approach.
      </p>
      <div className="tabs">
        {[1.201133796102373, 0.75].map((n) => (
          <button
            key={n}
            className={e === n ? "active" : ""}
            onClick={() => change(n)}
          >
            {n > 1 ? "JPL solution" : "Bound comparison"}
          </button>
        ))}
      </div>
      <svg
        viewBox="-4 -2 6 4"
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
        <polyline
          points={track.map((p) => p.join(",")).join(" ")}
          stroke="#75eadc"
          strokeWidth=".02"
          fill="none"
        />
        <circle r=".065" fill="#ffd071" />
      </svg>
      <h2>
        {bound ? "Bound" : "Unbound"} · e = {e.toFixed(6)} · a = {a?.toFixed(3)}{" "}
        AU
      </h2>
      <p>
        Solar two-body approximation in the orbital plane. Rings are spaced by 1
        AU. An eccentricity above one describes a hyperbola. This geometric test
        says nothing about composition or engineering.
      </p>
      <a
        href="https://ssd.jpl.nasa.gov/tools/sbdb_lookup.html#/?sstr=1I"
        target="_blank"
        rel="noreferrer"
      >
        JPL Small-Body Database
      </a>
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
function Search({ mode }: { mode: string }) {
  const [message, status] = useState(""),
    [values, series] = useState<number[]>([]),
    [target, setTarget] = useState(2)
  const [transit, curve] = useState<Transit | null>(null)
  const [gpu, accelerate] = useState(false),
    [backend, report] = useState("")
  const [rows, update] = useState<
    { id: number; host: string; frequency: number }[] | null
  >(null)
  const [start, changeBand] = useState(258)
  const [loaded, cache] = useState<Band>([])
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
                onClick={() => run(async () => curve(await analyzeLight(host)))}
              >
                {host}
              </button>
            ))}
          </div>
          {transit && <Eclipse report={transit} />}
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
                series([])
                report("")
              }}
            >
              {Array.from({ length: 256 }, (_, i) => (
                <option key={i} value={i}>
                  #{i + 1} · {band(i)}
                </option>
              ))}
            </select>
          </label>
          <button
            disabled={busy}
            className="primary"
            onClick={() =>
              run(async () => {
                const data = new Float32Array(await fetchWindow(target)),
                  reference = timeSeries(data)
                const output = gpu
                  ? await gpuSeries(data).catch(() => null)
                  : null
                const verified =
                  output?.every(
                    (v, i) =>
                      Number.isFinite(v) &&
                      Math.abs(v - reference[i]) <=
                        Math.max(Math.abs(reference[i]) * 1e-5, 1e-10),
                  ) &&
                  pulse(output).hits.join() === pulse(reference).hits.join()
                report(
                  verified
                    ? "WebGPU · verified against CPU"
                    : gpu
                      ? "CPU fallback · GPU unavailable or inconsistent"
                      : "CPU",
                )
                series(verified && output ? output : reference)
              })
            }
          >
            Analyze time series
          </button>
          <button
            disabled={busy}
            aria-pressed={gpu}
            onClick={() => accelerate(!gpu)}
          >
            WebGPU verification · {gpu ? "On" : "Off"}
          </button>
          {backend && <p>{backend}</p>}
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
            {busy ? "Comparing directions…" : "Compare 16 targets"}
          </button>
          {busy && (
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
            </>
          )}
        </>
      )}
      {mode === "Open research" && (
        <>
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
export function Laboratory() {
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
      <p>Local research exercises · no model usage or leaderboard points</p>
      {mode === "Calibration" ? (
        <CalibrationPanel />
      ) : mode === "Atmosphere" ? (
        <Atmosphere />
      ) : mode === "Afterglow" ? (
        <Afterglow />
      ) : mode === "Drifter" ? (
        <Drifter />
      ) : (
        <Search key={mode} mode={mode} />
      )}
    </>
  )
}
