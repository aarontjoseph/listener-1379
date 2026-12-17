import { readFileSync, statSync } from "node:fs"
import { section } from "./cadence.mjs"
import { loadRecording } from "./power.mjs"
import { checkedCadence, checkedPower, verifyBytes } from "./replay.mjs"
import { prepareRegistry } from "./registry.mjs"

// Paths and URLs from the supplied report are never opened.
async function verify(file) {
  const stat = statSync(file)
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw Error("Invalid file")
  const input = JSON.parse(readFileSync(file, "utf8"))
  const results = prepareRegistry(input)
  let slice,
    cadences,
    flags = 0
  for (const { id, power, matches } of results) {
    let measurement
    if (power) {
      slice ??= await loadRecording({ offline: true })
      const samples = slice(id)
      await verifyBytes(id, samples.buffer)
      measurement = checkedPower(samples, id)
    } else {
      cadences ??= JSON.parse(
        readFileSync(new URL("./cadences.json", import.meta.url), "utf8"),
      )
      const scans = section(cadences, id)
      await verifyBytes(id, Buffer.from(JSON.stringify(scans)))
      measurement = checkedCadence(scans, id)
    }
    if (measurement.hits) flags++
    if (!matches(measurement)) throw Error("Mismatch")
  }
  console.log(
    JSON.stringify({ verifiedWindows: results.length, flaggedWindows: flags }),
  )
  console.log(
    "Measurements and release metadata match. Coverage completeness, repeat counts and signal origin remain unverified.",
  )
}
if (process.argv.length !== 3) {
  console.error("Usage: node verify-registry.mjs REGISTRY.json")
  process.exitCode = 2
} else {
  try {
    await verify(process.argv[2])
  } catch (error) {
    console.error(
      error?.message === "Offline recording unavailable"
        ? "HIP windows require an existing hip.fil or LISTENER_RECORDING. No download attempted."
        : "Could not verify registry. Check the file, campaign release and local observations.",
    )
    process.exitCode = 1
  }
}
