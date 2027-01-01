import { useEffect, useRef, useState } from "react"
import {
  bandWindows,
  archiveReportLimit,
  checkArchive,
  interferenceReport,
  recoveryReport,
  type Band,
} from "./interference.mjs"
import { checkedCadence, fetchWindow } from "./replay.mjs"
import type { Scan } from "./cadence.mjs"

type Report = ReturnType<typeof interferenceReport>
type Recovery = ReturnType<typeof recoveryReport>
function download(report: Report | Report[] | Recovery) {
  const link = document.createElement("a")
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
  )
  link.download =
    "windows" in report
      ? "ideal-repeats-" + report.lowMHz + ".json"
      : "interference-" +
        (Array.isArray(report) ? "all" : report.window) +
        ".json"
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export function RecoveryCheck({ band }: { band: Band }) {
  const [result, setResult] = useState<Recovery>()
  const [failed, fail] = useState(false)
  function check() {
    try {
      setResult(recoveryReport(band))
    } catch {
      fail(true)
    }
  }
  if (failed)
    return <p role="alert">The control check failed. Reload the band.</p>
  if (!result)
    return (
      <section className="evidenceCheck">
        <p>
          Would the controls reject a hit even if it repeated perfectly?
          Simulate both later target scans using the first scan’s drift rates.
        </p>
        <button onClick={check}>Test ideal repeats</button>
      </section>
    )
  const sum = (
    field:
      | "input"
      | "observedRepeats"
      | "observedRetained"
      | "idealVetoed"
      | "idealRetained",
  ) => result.windows.reduce((n, row) => n + row[field], 0)
  return (
    <section className="evidenceCheck" aria-label="Ideal repeat results">
      <strong>
        {result.lowMHz}–{result.highMHz} MHz · {sum("input")} eligible first
        hits
      </strong>
      <p>
        Archive · {sum("observedRepeats")} repeated in both later scans.{" "}
        {sum("observedRetained")} passed the controls.
      </p>
      <p>
        Simulation · With perfect repeats, the original controls rejected{" "}
        {sum("idealVetoed")} hits and allowed {sum("idealRetained")}. Adding an
        exact control match rejected every hit.
      </p>
      <p>
        This tests the filter on archived hit lists. It cannot measure telescope
        sensitivity or identify a transmitter.
      </p>
      <button onClick={() => download(result)}>
        Download ideal repeat results
      </button>
    </section>
  )
}

export async function auditBand(
  first: number,
  signal: AbortSignal,
  progress: (n: number) => void,
) {
  const band = await loadBand(first, signal, undefined, progress)
  const reports: Report[] = []
  for (const { id, scans } of band) {
    const result = checkedCadence(scans, id)
    if (!result.hits) continue
    const report = interferenceReport(id, band)
    if (report.candidates.length !== result.hits)
      throw Error("Hit count mismatch")
    reports.push(report)
  }
  return reports
}

export function ArchiveResults({ bands }: { bands: Report[][] }) {
  const [selected, choose] = useState(0)
  const [verification, show] = useState("")
  const attempt = useRef(0)
  const reports = bands.flat().sort((a, b) => a.window - b.window)
  const hits = reports.flatMap((r) => r.candidates)
  const current = reports.find((r) => r.window === selected) ?? reports[0]
  if (!current) return null
  return (
    <section className="evidenceCheck" aria-label="Archive survey results">
      <strong>
        {hits.length} retained hits in {reports.length} windows
      </strong>
      <p>Hits with at least one match in other sequences’ controls</p>
      <table className="matchTable">
        <thead>
          <tr>
            <th>Range</th>
            <th>Matched</th>
            <th>Unmatched</th>
          </tr>
        </thead>
        <tbody>
          {[10, 100, 600].map((hz) => {
            const matched = hits.filter((h) =>
              h.sensitivity.some((s) => s.toleranceHz === hz && s.control > 0),
            ).length
            return (
              <tr key={hz}>
                <th>±{hz} Hz</th>
                <td>{matched}</td>
                <td>{hits.length - matched}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p>
        These checks reuse archived observations from different times. A missing
        match cannot establish a celestial origin.
      </p>
      {bands.length === 9 && (
        <>
          <button onClick={() => download(reports)}>
            Download full comparison
          </button>
          <details>
            <summary>Verify a full comparison</summary>
            <p>Compare a JSON file up to 1 MiB with this survey. Files stay here. A match repeats the same analysis of the same observations.</p>
            <input type="file" accept=".json" aria-label="Archive comparison file"
              style={{ maxWidth: "100%" }}
              onChange={async e => {
                const file = e.target.files?.[0]
                e.target.value = ""
                if (!file) return
                const id = ++attempt.current
                if (file.size > archiveReportLimit) return show("Choose a full comparison up to 1 MiB.")
                show("Checking the comparison…")
                let text
                try {
                  text = await file.text()
                } catch {
                  if (id === attempt.current) show("Could not read this file.")
                  return
                }
                if (id !== attempt.current) return
                try {
                  show(checkArchive(text, reports))
                } catch (error) {
                  show(error instanceof Error ? error.message : "Comparison failed.")
                }
              }} />
            <p role="status">{verification}</p>
          </details>
        </>
      )}
      <label>
        Survey window{" "}
        <select
          value={current.window}
          onChange={(e) => choose(Number(e.target.value))}
        >
          {reports.map((r) => (
            <option key={r.window} value={r.window}>
              {r.host} · #{r.window}
            </option>
          ))}
        </select>
      </label>
      <Comparison key={current.window} report={current} />
    </section>
  )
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
      {report && <Comparison report={report} />}
    </section>
  )
}
function Comparison({ report }: { report: Report }) {
  return (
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
            <summary>Inspect {hit.matches.length} matching pointings</summary>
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
  )
}
