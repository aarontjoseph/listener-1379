import hashes from "./window-hashes.json" with { type: "json" }
import { count, crossings, peakTiming, describeTiming } from "./science.mjs"
import { hostFor } from "./cadence.mjs"
import { replayBatch, verifiedPacket } from "./replay.mjs"
import diagnostics from "./radio-diagnostics.json" with { type: "json" }

const resolutions = ["interference", "instrument", "processing"]
const transitions = {
  new: ["investigating"],
  investigating: ["needs-data", ...resolutions],
  "needs-data": ["investigating", ...resolutions],
  interference: ["investigating"],
  instrument: ["investigating"],
  processing: ["investigating"],
}

// Status decisions are versioned in source and reviewed by people. Replay and
// model output cannot create decisions or publish claims.
export function caseIndex(events, refs) {
  if (!Array.isArray(events)) throw Error("Expected an event list")
  const index = new Map()
  for (const event of events) {
    const { window, sha256, stage, decision, at } = event
    const id = window - 1
    const prior = index.get(id) ?? []
    const last = prior.at(-1)
    const allowed = transitions[last?.stage ?? "new"]
    if (
      Object.keys(event).sort().join() !== "at,decision,sha256,stage,window" ||
      !Number.isInteger(window) ||
      id < 0 ||
      id >= hashes.length ||
      sha256 !== hashes[id] ||
      (refs && !refs[id]?.measurement?.hits) ||
      !allowed.includes(stage) ||
      !Number.isSafeInteger(decision) ||
      decision <= 0 ||
      prior.some((e) => e.decision === decision) ||
      typeof at !== "string" ||
      !Number.isFinite(Date.parse(at)) ||
      new Date(at).toISOString() !== at ||
      (last && at <= last.at)
    )
      throw Error("Invalid review history for window " + window)
    index.set(id, [...prior, event])
  }
  return index
}

export async function replayWorksheet(text) {
  return worksheet(await verifiedPacket(text))
}

export async function reviewBatch(files, signal, progress) {
  const sheets = new Map()
  const audit = await replayBatch(files, signal, progress, (packet) => {
    sheets.set(packet.verified.key, worksheet(packet))
  })
  const flagged = audit.windows.filter((row) => row.hits)
  const markdown = flagged.length
    ? [
        "# Radio follow-up",
        "",
        "Files checked · " + audit.files,
        "Rejected files · " + audit.rejected.length,
        "Duplicate files · " + audit.duplicates,
        "Distinct verified windows · " + audit.windows.length,
        "Flagged windows · " + flagged.length,
        "",
        "Only verified threshold crossings appear below. Replays of the same recording are not independent observations.",
        "",
        ...flagged.map(
          (r) =>
            "- Window " +
            r.window +
            " · " +
            r.host +
            " · " +
            r.hits +
            (r.hits === 1 ? " crossing" : " crossings"),
        ),
        "",
        ...flagged.map((r) => "---\n\n" + sheets.get(r.key) + "\n"),
      ].join("\n")
    : ""
  return { audit, markdown }
}

function worksheet({ verified, evidence, bytes }) {
  if (!verified.hits)
    throw Error("A review worksheet requires a flagged window.")
  const notes = [
    "## Verified measurement",
    "",
    "Campaign key · " + verified.key,
    "Band · " + evidence.band,
    "Source · " + evidence.provenance.source,
    "",
  ]
  if (evidence.id < count) {
    const data = new Float32Array(bytes)
    const { result, details } = crossings(data, evidence.id)
    const timing = peakTiming(data, result.channel)
    notes.push(
      "Peak channel " +
        result.channel +
        " reached at least 1.25 times the row median in " +
        timing.thirds.join(" / ") +
        " rows across three successive blocks of 91 samples.",
      describeTiming(timing),
      "Scores are descriptive. No off-source control was recorded for this screen.",
      "",
      "| Channel | MHz | Robust score | Rows above threshold (of 273) | Intervals | Longest (samples) | First start of longest (zero-based) |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      ...details.map((r) => {
        const span =
          r.channel === result.channel ? timing : peakTiming(data, r.channel)
        return (
          "| " +
          [
            r.channel,
            r.frequency.toFixed(6),
            r.score,
            r.persistent,
            span.runs,
            span.longest,
            span.startRow,
          ].join(" | ") +
          " |"
        )
      }),
    )
  } else {
    const row = diagnostics.find((r) => r.key === verified.key)
    if (row?.hits.length !== verified.hits)
      throw Error("Cadence diagnostics do not match this release.")
    const m = evidence.measurement
    notes.push(
      m.input +
        " initial hits · " +
        m.recurring +
        " recurring · " +
        m.vetoed +
        " vetoed by controls · " +
        m.hits +
        " retained",
      "",
      "The release also compares each retained hit with control pointings in " +
        row.otherSequences +
        " other archived sequences. These are counts of sequences at different times, without motion correction. Nearby frequencies may coincide by chance or through interference.",
      "",
      "| MHz | Drift (Hz/s) | S/N | ±10 Hz | ±100 Hz | ±600 Hz |",
      "| --- | --- | --- | --- | --- | --- |",
      ...row.hits.map(
        (h) =>
          "| " +
          [
            h.frequencyMHz.toFixed(6),
            h.driftHzPerSecond,
            h.snr,
            h.controlMatchesWithin10Hz,
            h.controlMatchesWithin100Hz,
            h.controlMatchesWithin600Hz,
          ].join(" | ") +
          " |",
      ),
    )
  }
  return reviewSheet(evidence.id, verified.windowSha256, notes)
}
export function reviewSheet(id, verifiedHash, notes = []) {
  if (!Number.isInteger(id) || !verifiedHash || hashes[id] !== verifiedHash)
    throw Error("Replay this window first.")
  const method = id < count ? "persistent-1" : "cadence-1"
  return [
    "# Measurement review · " + hostFor(id) + " · window " + (id + 1),
    "",
    "Method · " + method,
    "Window SHA-256 · " + verifiedHash,
    "Observation · /api/" + (id < count ? "data/" : "cadence/") + id,
    "Evidence · /api/evidence/" + id,
    "",
    ...notes,
    "",
    "## Reproduction",
    "Record the release or Git commit and whether you reproduced the measurement independently.",
    "",
    "## Checks and alternative explanations",
    id < count
      ? "Inspect the three time blocks, adjacent channels, gain changes and band edges. No paired off-source observation is available."
      : "Check all six pointings, direction of drift, competing matches and nearby interference. Run `node audit-cadence.mjs " +
        (id + 1) +
        "` and compare all tolerances.",
    "List the strongest alternative explanation and the measurement that could rule it out.",
    "",
    "## Independent observations",
    "List separate telescope observations and their provenance, or state that none are available. Repeat calculations use the same observation.",
    "",
    "## Recommendation",
    "Describe the next observation, uncertainty and any reason to investigate an instrumental or processing issue.",
    "",
    "Keep credentials, private logs and model conversations out of public reports. This worksheet makes no claim about signal origin.",
  ].join("\n")
}
