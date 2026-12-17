import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { identity } from "./campaigns.mjs"
import { section } from "./cadence.mjs"
import { count } from "./science.mjs"
import { loadRecording } from "./power.mjs"
import { checkedCadence, checkedPower, verifyBytes } from "./replay.mjs"

// One entry per campaign, checked against the frozen references at build time.
const roots = {
  "hip35136-v1":
    "5577d05ab8c8f7decfe81296e0329ad5bedd8d0aa87f078f5347de951b2421e6",
  "cadence-v1":
    "a03c033fc8a2e740cd5c7b57714ff43983a16ed5aa0155d03b149b43c75c5dc6",
}
const hash = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex")
export function fingerprint(id, measurement) {
  return hash([id, identity(id).windowSha256, measurement])
}
export function verifyRoot(campaign, digests) {
  const root = hash(digests)
  if (
    digests.length !== campaign.end - campaign.start ||
    roots[campaign.name] !== root
  )
    throw Error("Campaign measurement digest mismatch")
  return root
}

export function offlineReader() {
  let slice, cadences
  return async (id) => {
    identity(id)
    if (id < count) {
      slice ??= await loadRecording({ offline: true })
      const samples = slice(id)
      await verifyBytes(id, samples.buffer)
      return checkedPower(samples, id)
    }
    cadences ??= JSON.parse(
      readFileSync(new URL("./cadences.json", import.meta.url), "utf8"),
    )
    const scans = section(cadences, id)
    await verifyBytes(id, Buffer.from(JSON.stringify(scans)))
    return checkedCadence(scans, id)
  }
}
