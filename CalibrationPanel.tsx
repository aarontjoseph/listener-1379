import { useEffect, useState } from "react"
import { band, count, rows, width } from "./science.mjs"
import comparison from "./grid-comparison.json"
import {
  summarize,
  summarizeTiming,
  type Calibration,
  type GridCheck,
  gridIds,
  type Timing,
} from "./calibration.mjs"

function download(report: Calibration | GridCheck | typeof comparison) {
  const link = document.createElement("a")
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
  )
  link.download =
    report.version +
    ("window" in report ? "-window-" + report.window : "") +
    ".json"
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export function CalibrationPanel() {
  const [id, select] = useState(2)
  return (
    <>
      <h1>Would the detector see it?</h1>
      <p>
        Plant a synthetic carrier in a copy of a HIP 35136 observation. Test
        four channel positions, one at a time, with different strengths and
        durations. The original stays untouched.
      </p>
      <label>
        Calibration window
        <select value={id} onChange={(e) => select(Number(e.target.value))}>
          {Array.from({ length: count }, (_, i) => (
            <option key={i} value={i}>
              {i + 1} · {band(i)}
            </option>
          ))}
        </select>
      </label>
      <button disabled={id === 110} onClick={() => select(110)}>
        Explore 49 crossings · window 111
      </button>
      <button disabled={id === 73} onClick={() => select(73)}>
        Compare detectors · window 74
      </button>
      <GridExperiment />
      <GridComparison />
      <Experiment key={id} id={id} />
    </>
  )
}
function GridComparison() {
  const [index, select] = useState(0)
  const [placement, shift] = useState(0)
  const { recordings, offsets, firstMHz, stepMHz, rows: samples } = comparison
  const channel = recordings[0].grid[index].channel
  const labels = ["HIP 35136", "HIP 28267", "Off target"]
  return (
    <details className="evidenceCheck">
      <summary>Compare three GBT pointings</summary>
      <p>
        Does the pattern repeat in a different direction? These precomputed
        checks use the first {samples} samples of each recording at the same 64
        frequencies.
      </p>
      <p>
        HIP 35136 passed at 63 positions. HIP 28267 and its off-target
        observation passed at the same four positions. These counts hold for all
        four band placements.
      </p>
      <label>
        Comparison frequency
        <select value={index} onChange={(e) => select(Number(e.target.value))}>
          {recordings[0].grid.map((g, i) => (
            <option key={i} value={i}>
              {(firstMHz + g.channel * stepMHz).toFixed(6)} MHz ·{" "}
              {recordings.filter((r) => r.grid[i].passed[placement]).length}/3
            </option>
          ))}
        </select>
      </label>
      <label>
        Comparison offset
        <select
          value={placement}
          onChange={(e) => shift(Number(e.target.value))}
        >
          {offsets.map((offset, i) => (
            <option key={offset} value={i}>
              {offset} channels
            </option>
          ))}
        </select>
      </label>
      <table className="matchTable" aria-label="Pointing comparison">
        <thead>
          <tr>
            <th>Pointing</th>
            <th>Score</th>
            <th>Bright</th>
            <th>Pass</th>
          </tr>
        </thead>
        <tbody>
          {recordings.map((r, i) => {
            const g = r.grid[index]
            return (
              <tr key={r.source}>
                <th>{labels[i]}</th>
                <td>{g.score[placement].toFixed(2)}</td>
                <td>{g.bright[placement]}</td>
                <td>{g.passed[placement] ? "Yes" : "No"}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p>
        Channel {channel} in HIP 35136. Passing requires a score of at least 8
        and {Math.ceil(0.6 * samples)} bright rows. The off-target observation
        belongs to HIP 28267 only.
      </p>
      <p>
        Shared frequencies warrant an interference check. These observations
        differ in time and sampling. They cannot establish signal origin.
      </p>
      <button onClick={() => download(comparison)}>
        Download pointing comparison
      </button>
    </details>
  )
}
function GridExperiment() {
  const [id, select] = useState(gridIds[0])
  return (
    <details className="evidenceCheck">
      <summary>Check repeating channel spacing</summary>
      <p>
        In this HIP 35136 recording, 62 of 63 flagged windows peak at channels
        spaced 1,024 apart. These channels sit on window boundaries. Does the
        same channel still pass when the boundary moves?
      </p>
      <label>
        Grid window
        <select value={id} onChange={(e) => select(Number(e.target.value))}>
          {gridIds.map((i) => (
            <option key={i} value={i}>
              {i + 1} · channel {i * width}
            </option>
          ))}
        </select>
      </label>
      <GridRun key={id} id={id} />
    </details>
  )
}
function useExperiment<T extends GridCheck | Calibration>(
  id: number,
  grid: boolean,
) {
  const [running, run] = useState(false)
  const [report, finish] = useState<T | null>(null)
  const [error, fail] = useState(false)
  useEffect(() => {
    if (!running) return
    let worker: Worker | undefined
    function receive(result: T | null) {
      finish(result)
      fail(!result)
      run(false)
    }
    try {
      worker = new Worker(new URL("./calibration.worker.ts", import.meta.url), {
        type: "module",
      })
      worker.onmessage = (e) => receive(e.data)
      worker.onerror = () => receive(null)
      worker.postMessage(grid ? { grid: id } : id)
    } catch {
      receive(null)
    }
    return () => worker?.terminate()
  }, [running, id, grid])
  return {
    running,
    report,
    error,
    toggle: () => {
      fail(false)
      run(!running)
    },
  }
}
function GridRun({ id }: { id: number }) {
  const { running, report, error, toggle } = useExperiment<GridCheck>(id, true)
  return (
    <>
      <p>
        Read windows {id} and {id + 1} to place the same frequency at four
        offsets. No injections or public submissions.
      </p>
      {!report && (
        <button onClick={toggle}>
          {running ? "Stop grid check" : "Test window boundaries"}
        </button>
      )}
      {error && <p role="alert">Could not verify both windows. Try again.</p>}
      {report && (
        <>
          <p role="status">
            Channel {report.channel} · {report.frequencyMHz.toFixed(6)} MHz ·
            passed {report.comparisons.filter((c) => c.qualifies).length} of 4
            placements
          </p>
          <table className="matchTable" aria-label="Grid placements">
            <thead>
              <tr>
                <th>Offset</th>
                <th>Score</th>
                <th>Rows</th>
                <th>Nearby</th>
              </tr>
            </thead>
            <tbody>
              {report.comparisons.map((c) => (
                <tr key={c.offset}>
                  <th>{c.offset}</th>
                  <td>{c.score.toFixed(2)}</td>
                  <td>{c.persistent}</td>
                  <td>{c.neighbors.length}/63</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            Passing requires a score of at least 8 and 164 bright rows. Nearby
            counts passing channels among the next 63 higher channel numbers,
            shared across all four placements.
          </p>
          <p>
            These placements reuse one observation. A persistent pattern can
            come from the instrument or interference.
          </p>
          <button onClick={() => download(report)}>Download grid check</button>
        </>
      )}
    </>
  )
}
function Experiment({ id }: { id: number }) {
  const {
    running: busy,
    report,
    error,
    toggle,
  } = useExperiment<Calibration>(id, false)
  return (
    <>
      <p>
        Power added is a percentage of each time sample’s median. Full lasts all{" "}
        {rows} samples. Short lasts the first 136. The standard detector needs
        164 bright samples plus a high score. The experimental detector looks
        for 73 bright samples in any 91 consecutive samples.
      </p>
      {!report && (
        <button onClick={toggle}>
          {busy ? "Cancel test" : "Test detector"}
        </button>
      )}
      {error && (
        <p role="alert">
          Could not verify and process the observation. Try again.
        </p>
      )}
      {report && (
        <>
          <h2>
            Window {report.window} · {report.trials.length} synthetic trials
          </h2>
          <p>
            {report.control.length} of 256 channels passed the standard screen
            before injection.{" "}
            {report.channels.filter((c) => report.control.includes(c)).length}{" "}
            of the four test positions were excluded from the standard test.
          </p>
          <IntervalResults report={report} />
          {report.timing.channels.length > 0 && (
            <TimingResults timing={report.timing} />
          )}
          {report.trials.length > 0 && (
            <>
              <details className="evidenceCheck">
                <summary>Standard detector · top hits</summary>
                <table className="matchTable" aria-label="Injection recovery">
                  <thead>
                    <tr>
                      <th>Duration</th>
                      <th>Added</th>
                      <th>Found</th>
                      <th>Top hit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summarize([report]).map((r) => (
                      <tr key={r.duration + "-" + r.percent}>
                        <th>{r.duration === rows ? "Full" : "Short"}</th>
                        <td>+{r.percent}%</td>
                        <td>
                          {r.recovered}/{r.attempts}
                        </td>
                        <td>
                          {r.strongest}/{r.attempts}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p>
                  Found counts injected channels that passed both thresholds.
                  Top hit counts those also chosen for the window summary. A
                  stronger background source can hide a detection in that
                  summary.
                </p>
              </details>
            </>
          )}
          <p>
            These tests measure the screening algorithm on one recording. They
            cannot estimate the probability of life or establish a signal’s
            origin.
          </p>
          {report.originalHits.length > 0 && (
            <details className="evidenceCheck">
              <summary>
                Original observation · {report.originalHits.length} crossings
              </summary>
              <p>
                Before injection, sorted by channel. Local interference can also
                cross the threshold.
              </p>
              <table className="matchTable" aria-label="Original crossings">
                <thead>
                  <tr>
                    <th>Channel</th>
                    <th>MHz</th>
                    <th>Score</th>
                    <th>Samples</th>
                  </tr>
                </thead>
                <tbody>
                  {report.originalHits.map((hit) => (
                    <tr key={hit.channel}>
                      <th>{hit.channel}</th>
                      <td>{hit.frequency.toFixed(5)}</td>
                      <td>{hit.score.toFixed(2)}</td>
                      <td>{hit.persistent}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
          <button onClick={() => download(report)}>
            Download calibration JSON
          </button>
        </>
      )}
    </>
  )
}
function TimingResults({ timing }: { timing: Timing }) {
  const [start, choose] = useState(1)
  const [level, select] = useState(25)
  const totals = summarizeTiming([timing])
  const result = totals.find((r) => r.percent === level)!
  const trials = timing.trials.filter((t) => t.percent === level)
  return (
    <details className="evidenceCheck">
      <summary>Does the start time matter?</summary>
      <p>
        Move a synthetic carrier lasting {timing.duration} samples through all{" "}
        {timing.starts} possible start times. Each row below shows one channel
        tested separately with the 91-sample detector.
      </p>
      <label>
        Added power
        <select value={level} onChange={(e) => select(Number(e.target.value))}>
          {totals.map((r) => (
            <option key={r.percent} value={r.percent}>
              +{r.percent}%
            </option>
          ))}
        </select>
      </label>
      <label>
        First sample
        <input
          aria-label="First sample"
          style={{ width: "100%" }}
          type="range"
          min={1}
          max={timing.starts}
          value={start}
          onChange={(e) => choose(Number(e.target.value))}
        />
      </label>
      <p role="status">
        Rows {start}–{start + timing.duration - 1} · {result.counts[start - 1]}{" "}
        of {result.positions} recovered
      </p>
      <svg
        role="img"
        aria-label="Recovery by start time for each channel"
        viewBox={"0 0 196 " + trials.length * 15}
        style={{ width: "100%", height: "auto", background: "#07131c" }}
      >
        {trials.map((t, i) => (
          <g key={t.channel} transform={"translate(0 " + i * 15 + ")"}>
            <text x={3} y={10} fontSize={7} fill="#c0dbe9">
              {t.channel}
            </text>
            <rect
              x={32}
              y={2}
              width={timing.starts}
              height={11}
              fill="#25384c"
            />
            {Array.from(t.trace, (bit, j) =>
              bit === "1" ? (
                <rect
                  key={j}
                  x={32 + j}
                  y={2}
                  width={1.1}
                  height={11}
                  fill="#64e5d0"
                />
              ) : null,
            )}
            <text x={194} y={10} textAnchor="end" fontSize={7} fill="#c0dbe9">
              {t.trace[start - 1] === "1" ? "Hit" : "Miss"}
            </text>
          </g>
        ))}
        <line
          x1={31.5 + start}
          x2={31.5 + start}
          y1={0}
          y2={trials.length * 15}
          stroke="#ffbc58"
        />
      </svg>
      <p>
        Teal marks recovered starts. Amber marks your selection. {result.always}{" "}
        channels passed every time, {result.sometimes} depended on timing and{" "}
        {result.never} never passed. Overlapping tests reuse the same
        background.
      </p>
    </details>
  )
}
function IntervalResults({ report }: { report: Calibration }) {
  const [selected, select] = useState(0)
  const hits = report.intervalHits
  const hit = hits[selected]
  const pairs = summarize([report])
  return (
    <>
      <h2>Same injections, two screens</h2>
      {pairs[0].paired > 0 ? (
        <>
          <p>
            Compare only the {pairs[0].paired} test positions that started clear
            on both screens. Each column counts recovered injections. Either
            counts each position once.
          </p>
          <table className="matchTable" aria-label="Paired recovery">
            <thead>
              <tr>
                <th>Trial</th>
                <th>Standard</th>
                <th>91 rows</th>
                <th>Either</th>
              </tr>
            </thead>
            <tbody>
              {pairs.map((r) => (
                <tr key={r.duration + "-" + r.percent}>
                  <th>
                    {r.duration === rows ? "Full" : "Short"} +{r.percent}%
                  </th>
                  <td>
                    {r.persistentFound}/{r.paired}
                  </td>
                  <td>
                    {r.intervalFound}/{r.paired}
                  </td>
                  <td>
                    {r.either}/{r.paired}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : (
        <p>No shared clear test positions in this window.</p>
      )}
      <h2>Original recording · {hits.length} interval crossings</h2>
      <p>
        {hits.filter((h) => !report.control.includes(h.channel)).length}{" "}
        additional channels passed only the experimental screen. Searching more
        intervals can also pick up more interference and random variation.
      </p>
      {hit && (
        <>
          <label>
            Inspect a channel
            <select
              value={selected}
              onChange={(e) => select(Number(e.target.value))}
            >
              {hits.map((h, i) => (
                <option key={h.channel} value={i}>
                  {h.channel} · {h.frequency.toFixed(5)} MHz
                </option>
              ))}
            </select>
          </label>
          <figure style={{ margin: "12px 0" }}>
            <svg
              viewBox="0 0 273 34"
              role="img"
              aria-label="Bright samples in time order"
              style={{ width: "100%", background: "#08131d" }}
            >
              <rect
                x={hit.first - 1}
                width={91}
                y={1}
                height={32}
                fill="#ffbb4426"
                stroke="#ffbc58"
                strokeWidth=".8"
              />
              {Array.from(hit.trace, (bit, i) =>
                bit === "1" ? (
                  <rect
                    key={i}
                    x={i}
                    y={8}
                    width={1}
                    height={18}
                    fill="#64e5d0"
                  />
                ) : null,
              )}
            </svg>
            <figcaption>
              {hit.bright} bright samples in rows {hit.first}–{hit.last}. Amber
              marks the earliest best interval. Teal marks power at least 25%
              above the row median across all 273 samples.
            </figcaption>
          </figure>
        </>
      )}
    </>
  )
}
