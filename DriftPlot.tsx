import { useMemo, useState } from "react"
import { tracks, type Scan } from "./cadence.mjs"
export function DriftPlot({
  scans,
  id,
  retained,
}: {
  scans: Scan[]
  id: number
  retained: number
}) {
  const series = useMemo(() => tracks(scans, id), [scans, id])
  const [index, pick] = useState(0),
    [aligned, align] = useState(false),
    [span, setSpan] = useState(600)
  const line = series[index]
  if (!line) return <p>No initial hits passed the input screen.</p>
  const x = (value: number) => 340 + (value * 227) / span
  const repeats = [2, 4].filter(i => line.offsets[i].matches > 0).length
  const controls = [1, 3, 5].filter(i => line.offsets[i].matches > 0).length
  const offset = (hz: number, expected: number) => aligned ? hz - expected : hz
  return (
    <div className="drift">
      <small>
        {retained ? "RETAINED HITS" : "STRONGEST INITIAL HIT"} · FREQUENCY
        OFFSETS
      </small>
      <div className="tabs">
        <select
          aria-label="Frequency"
          value={index}
          onChange={(e) => pick(+e.target.value)}
        >
          {series.map((r, i) => (
            <option key={i} value={i}>
              {r.freq.toFixed(6)} MHz
            </option>
          ))}
        </select>
        <select
          aria-label="Offset range"
          value={span}
          onChange={(e) => setSpan(+e.target.value)}
        >
          {[200, 600, 2000].map((n) => (
            <option key={n} value={n}>
              ± {n} Hz
            </option>
          ))}
        </select>
      </div>
      <button aria-pressed={aligned} onClick={() => align(!aligned)}>
        {aligned ? "Show original offsets" : "Align to predicted drift"}
      </button>
      <svg
        viewBox="0 0 600 220"
        role="img"
        aria-label={aligned ? "Residuals from predicted drift across six pointings" :
          "Frequency offsets across six alternating telescope pointings"}
      >
        {line.offsets.map((r, i) => (
          <g key={i} transform={"translate(0," + (23 + 30 * i) + ")"}>
            <rect
              x={113}
              width={454}
              y={-13}
              height={26}
              fill={i % 2 ? "#132332" : "#162f37"}
            />
            <text x={5} y={4}>
              {i % 2 ? "Control" : "Target"} {Math.floor(i / 2) + 1}
            </text>
            {(aligned || Math.abs(r.expected) <= span) && (
              <path
                d={"M" + x(offset(r.expected, r.expected)) + " -12v24"}
                stroke="#ffb95c"
                strokeWidth={2}
              />
            )}
            {r.neighbors
              .filter((p) => Math.abs(offset(p.hz, r.expected)) <= span)
              .sort((a, b) => Number(a.qualifies) - Number(b.qualifies))
              .map((p, j) => (
                <circle
                  key={j}
                  cx={x(offset(p.hz, r.expected))}
                  r={p.qualifies ? 6 : 3}
                  fill={!p.qualifies ? "#8896ac" : i % 2 ? "#ff9278" : "#74f7d7"}
                >
                  <title>
                    {offset(p.hz, r.expected).toFixed(1)} Hz · {p.drift} Hz/s · S/N{" "}
                    {p.snr.toFixed(1)}
                  </title>
                </circle>
              ))}
          </g>
        ))}
        {[-span, 0, span].map((n) => (
          <text key={n} x={x(n)} y="207" textAnchor="middle">
            {n} Hz
          </text>
        ))}
      </svg>
      <p>
        {aligned
          ? "Zero is each pointing’s predicted frequency. Dots show measured minus predicted frequency."
          : "Amber ticks predict linear drift from the first hit."}{" "}
        Teal marks the selected hit and eligible repeats. Coral marks control
        matches. Gray dots are other listed hits in view.
      </p>
      <details>
        <summary>Track check · {repeats}/2 repeats · {controls}/3 controls matched</summary>
        <p>
          Only these six pointings count here. The archived interference check
          above uses other sequences. Counts include hits outside the plot.
          A control hit near both the
          original and predicted frequency counts once.
        </p>
        {line.offsets.slice(1).map((r, j) => (
          <div className="record" key={j}>
            <strong>{j % 2 ? "Target" : "Control"} {Math.floor((j + 1) / 2) + 1}</strong>
            <span>{r.matches} {j % 2 ? "eligible" : "within veto range"}</span>
          </div>
        ))}
        <p>{repeats < 2 ? "Missing a required repeat."
          : controls ? "Rejected by the control check."
          : "Retained for follow-up. Origin unknown."}</p>
      </details>
      <p>
        Drift {line.drift} Hz/s · S/N {line.snr.toFixed(2)} ·{" "}
        {line.inconsistent
          ? "Caution — a later target hit shifts opposite the predicted direction. Check the drift convention and nearby interference."
          : "These offsets alone cannot establish the origin."}
      </p>
      {line.residuals && (
        <details>
          <summary>Compare drift predictions</summary>
          <p>
            Frequency offsets from the first hit in Hz. Each later target uses
            the nearest eligible hit to the listed prediction.
          </p>
          {[2, 4].map((i) => {
            const row = line.offsets[i]
            return (
              <div className="record" key={i}>
                <strong>Target {1 + i / 2}</strong>
                <span>
                  {row.expected.toFixed(1)} predicted ·{" "}
                  {row.nearest!.hz.toFixed(1)} observed
                </span>
                <span>{row.matches} eligible</span>
              </div>
            )
          })}
          <p>
            Root mean square error on those two hits, in Hz. Smaller numbers
            indicate a closer fit.
          </p>
          {[
            ["Listed drift", line.residuals.listed],
            ["Stationary", line.residuals.stationary],
            ["Reversed drift", line.residuals.reversed],
          ].map(([name, value]) => (
            <div className="record" key={name}>
              <span>{name}</span>
              <strong>{Number(value).toFixed(2)} Hz</strong>
            </div>
          ))}
          <p>
            {line.residuals.ambiguous &&
              "Multiple hits fit at least one target. "}
            The selection favors the listed drift. Two offsets cannot settle the
            sign convention or identify the source. This diagnostic leaves the
            published measurement unchanged.
          </p>
        </details>
      )}
    </div>
  )
}
