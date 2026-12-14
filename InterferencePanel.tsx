import { useEffect, useRef, useState } from "react"
import { bandWindows, interferenceReport, type Band } from "./interference.mjs"
import { fetchWindow } from "./replay.mjs"
import type { Scan } from "./cadence.mjs"

type Report = ReturnType<typeof interferenceReport>
function download(report: Report) {
  const link = document.createElement("a")
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
  )
  link.download = "interference-" + report.window + ".json"
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export async function loadBand(
  id: number,
  signal: AbortSignal,
  source?: Scan[],
  progress?: (n: number) => void,
) {
  const ids = bandWindows(id)
  const band: Band = []
  let completed = 0
  for (let i = 0; i < ids.length; i += 3) {
    const group = await Promise.all(
      ids.slice(i, i + 3).map(async (w) => {
        if (w === id && source) return { id, scans: source }
        const bytes = await fetchWindow(w, signal)
        signal.throwIfAborted()
        const other = JSON.parse(new TextDecoder().decode(bytes))
        progress?.(++completed)
        return { id: w, scans: other }
      }),
    )
    band.push(...group)
  }
  signal.throwIfAborted()
  return band
}
export function Interference({
  id,
  scans,
  loaded,
}: {
  id: number
  scans?: Scan[]
  loaded?: Band
}) {
  const [report, setReport] = useState<Report | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [error, fail] = useState("")
  const current = useRef<AbortController | null>(null)
  useEffect(
    () => () => {
      current.current?.abort()
      current.current = null
    },
    [],
  )
  async function run() {
    const ctl = new AbortController()
    current.current = ctl
    fail("")
    setProgress(0)
    try {
      const band =
        loaded ?? (await loadBand(id, ctl.signal, scans, setProgress))
      ctl.signal.throwIfAborted()
      setReport(interferenceReport(id, band))
    } catch (e) {
      if (!ctl.signal.aborted) fail("Comparison incomplete. " + String(e))
      ctl.abort()
    } finally {
      if (current.current === ctl) {
        current.current = null
        setProgress(null)
      }
    }
  }
  return (
    <section className="evidenceCheck">
      <strong>Check for interference across the archive</strong>
      <p>
        Look for each retained frequency in all six pointings of 15 other
        observing sequences.{" "}
        {loaded
          ? "Uses the windows already loaded."
          : "Downloads 15 verified windows."}{" "}
        Runs locally without AI or points.
      </p>
      {error && <p role="alert">{error}</p>}
      {!report &&
        (progress === null ? (
          <button className="primary" onClick={run}>
            Compare other pointings
          </button>
        ) : (
          <div className="record">
            <span role="status">Checked {progress} / 15</span>
            <button onClick={() => current.current?.abort()}>
              Cancel comparison
            </button>
          </div>
        ))}
      {report && (
        <>
          <p role="status">
            Checked 90 pointings across {report.comparisonDirections} other
            sequences.
          </p>
          <p>
            Each column counts sequences with a match. A sequence can have both
            target and control matches.
          </p>
          {report.candidates.map((hit, i) => (
            <details key={i} open={i === 0}>
              <summary>{hit.frequencyMHz.toFixed(6)} MHz</summary>
              <table className="matchTable">
                <thead>
                  <tr>
                    <th>Range</th>
                    <th>Target</th>
                    <th>Control</th>
                    <th>Any</th>
                  </tr>
                </thead>
                <tbody>
                  {hit.sensitivity.map((row) => (
                    <tr key={row.toleranceHz}>
                      <th>±{row.toleranceHz} Hz</th>
                      <td>{row.target}</td>
                      <td>{row.control}</td>
                      <td>{row.any}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p>
                At ±600 Hz, ten nearby comparison frequencies had a median of{" "}
                {hit.nearbyMedian} matching sequences.
              </p>
              <details>
                <summary>
                  Inspect {hit.matches.length} matching pointings
                </summary>
                {hit.matches.map((m) => (
                  <div key={m.window + "-" + m.pointing} className="record">
                    <span>
                      {m.host} · #{m.window} · {m.role} · pointing {m.pointing}
                    </span>
                    <span>
                      {m.nearest.deltaHz > 0 ? "+" : ""}
                      {m.nearest.deltaHz} Hz
                    </span>
                  </div>
                ))}
              </details>
            </details>
          ))}
          <p>{report.limitations}</p>
          <button onClick={() => download(report)}>Download comparison</button>
        </>
      )}
    </section>
  )
}
