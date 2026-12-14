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
    [span, setSpan] = useState(600)
  const line = series[index]
  if (!line) return <p>No initial hits passed the input screen.</p>
  const x = (value: number) => 340 + (value * 227) / span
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
      <svg
        viewBox="0 0 600 220"
        role="img"
        aria-label="Frequency offsets across six alternating telescope pointings"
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
            {Math.abs(r.expected) <= span && (
              <path
                d={"M" + x(r.expected) + " -12v24"}
                stroke="#ffb95c"
                strokeWidth={2}
              />
            )}
            {r.neighbors
              .filter((p) => Math.abs(p.hz) <= span)
              .map((p, j) => (
                <circle
                  key={j}
                  cx={x(p.hz)}
                  r={4.5}
                  fill={i % 2 ? "#8bb0ff" : "#74f7d7"}
                >
                  <title>
                    {p.hz.toFixed(1)} Hz · {p.drift} Hz/s · S/N{" "}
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
        Amber ticks predict linear drift from the first hit. Dots are published
        hits within the displayed range. An empty row means no listed hit here.
      </p>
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
