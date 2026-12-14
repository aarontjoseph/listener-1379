import hashes from "./window-hashes.json" with { type: "json" }
import { count } from "./science.mjs"
import { hostFor } from "./cadence.mjs"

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

export function reviewSheet(id, verifiedHash) {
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
