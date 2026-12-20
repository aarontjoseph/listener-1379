import diagnostics from "./radio-diagnostics.json"
import comparison from "./grid-comparison.json"

export function gridContext(channel: number) {
  const i = comparison.recordings[0].grid.findIndex(
    (g) => g.channel === channel,
  )
  if (i < 0) return undefined
  const [target, control] = comparison.recordings
    .slice(1)
    .map((r) => r.grid[i].passed.filter(Boolean).length)
  return (
    "At this frequency, HIP 28267 passed " +
    target +
    "/4 band placements and its off-target pointing passed " +
    control +
    "/4 using the first 232 rows. Different epoch and sampling. These are not controls for HIP 35136. Check interference before interpreting recurrence."
  )
}

const byId = new Map(diagnostics.map((row) => [row.id, row]))
export function radioContext(id?: number) {
  const row = id === undefined ? undefined : byId.get(id)
  if (!row) return undefined
  return {
    ...row,
    interpretation:
      "Counts are distinct other sequences at different epochs, without motion correction. Nearby median counts sequences in ten offset bands. Matches may be chance or interference. RMS compares the same two later hits chosen using listed drift. Lower residuals do not establish a corrected drift or origin.",
  }
}

export function RadioChecks({ id }: { id?: number }) {
  if (id === undefined) return null
  const row = byId.get(id)
  if (!row) return null
  const controls = row.hits.filter(
    (hit) => hit.controlMatchesWithin600Hz > 0,
  ).length
  return (
    <div role="region" aria-label="Archived interference checks">
      <strong>
        Control matches · {controls} of {row.hits.length} hits
      </strong>
      <p>
        These counts use control pointings from {row.otherSequences} other
        archived sequences. A nearby frequency can occur by chance or through
        interference.
      </p>
      <details>
        <summary>Compare frequencies and drift</summary>
        {row.hits.map((hit, i) => (
          <div key={i}>
            <p>
              <b>{hit.frequencyMHz.toFixed(6)} MHz</b> ·{" "}
              {hit.matchesWithin600Hz} sequences within ±600 Hz, including{" "}
              {hit.controlMatchesWithin600Hz} with control matches. Nearby bands
              had a median of {hit.nearbyMedian} matching sequences.
            </p>
            <p>
              Tighter control matches · {hit.controlMatchesWithin100Hz} within
              ±100 Hz and {hit.controlMatchesWithin10Hz} within ±10 Hz.
            </p>
            {hit.rmsHz && (
              <p>
                RMS error in Hz · listed {hit.rmsHz.listed}, stationary{" "}
                {hit.rmsHz.stationary}, reversed {hit.rmsHz.reversed}.{" "}
                {hit.rmsHz.ambiguous && "Multiple associations possible."}
              </p>
            )}
          </div>
        ))}
        <p>
          These observations span different times with no motion correction. All
          three predictions use the same two later detections selected with the
          listed drift. A smaller error alone cannot determine the source.
        </p>
      </details>
    </div>
  )
}
