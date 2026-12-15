import { useEffect, useState } from "react"
import { band, count, rows } from "./science.mjs"
import { summarize, type Calibration } from "./calibration.mjs"

function download(report: Calibration) {
  const link = document.createElement("a")
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
  )
  link.download = "injection-1-window-" + report.window + ".json"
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
      <Experiment key={id} id={id} />
    </>
  )
}
function Experiment({ id }: { id: number }) {
  const [busy, start] = useState(false)
  const [report, finish] = useState<Calibration | null>(null)
  const [error, fail] = useState(false)
  useEffect(() => {
    if (!busy) return
    let worker: Worker | undefined
    function receive(result: Calibration | null) {
      finish(result)
      fail(!result)
      start(false)
    }
    try {
      worker = new Worker(new URL("./calibration.worker.ts", import.meta.url), {
        type: "module",
      })
      worker.onmessage = (e) => receive(e.data)
      worker.onerror = () => receive(null)
      worker.postMessage(id)
    } catch {
      receive(null)
    }
    return () => worker?.terminate()
  }, [busy, id])
  return (
    <>
      <p>
        Power added is a percentage of each time sample’s median. Full lasts all{" "}
        {rows} samples. Short lasts the first 136. We skip positions already
        flagged before the experiment.
      </p>
      {!report && (
        <button
          onClick={() => {
            fail(false)
            start(!busy)
          }}
        >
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
            {report.control.length} of 256 channels crossed the threshold
            originally.{" "}
            {report.channels.filter((c) => report.control.includes(c)).length}{" "}
            of the four test positions were excluded.
          </p>
          {report.trials.length > 0 && (
            <>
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
                Found counts injected channels that passed both thresholds. Top
                hit counts those also chosen for the window summary. A stronger
                background source can hide a detection in that summary.
              </p>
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
