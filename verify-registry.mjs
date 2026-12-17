import { readFileSync, statSync } from "node:fs"
import { isDeepStrictEqual } from "node:util"
import { section, total } from "./cadence.mjs"
import { count } from "./science.mjs"
import { loadRecording } from "./power.mjs"
import { checkedCadence, checkedPower, verifyBytes } from "./replay.mjs"
import { registry } from "./registry.mjs"
import { manifest } from "./campaigns.mjs"

// Paths and URLs from the supplied report are never opened.
async function verify(file) {
  const stat = statSync(file)
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw Error("Invalid file")
  const input = JSON.parse(readFileSync(file, "utf8"))
  const { results, ...header } = input
  if (
    !isDeepStrictEqual({ ...header, results: [] }, registry([])) ||
    !Array.isArray(results) ||
    !results.length ||
    results.length > total
  )
    throw Error("Invalid registry")
  const { windows } = manifest()
  let slice,
    cadences,
    last = -1,
    flags = 0
  for (const row of results) {
    const { id, repeatChecks } = row
    if (
      !Number.isInteger(id) ||
      id <= last ||
      id >= total ||
      !Number.isInteger(repeatChecks) ||
      repeatChecks < 0 ||
      repeatChecks > 3
    )
      throw Error("Invalid row")
    last = id
    let measurement
    if (id < count) {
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
    else if (repeatChecks) throw Error("Unexpected repeat")
    if (!isDeepStrictEqual(row, { ...windows[id], measurement, repeatChecks }))
      throw Error("Mismatch")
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
