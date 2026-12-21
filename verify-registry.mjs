import { readFileSync, statSync } from "node:fs"
import { offlineReader } from "./radio-audit.mjs"
import { prepareRegistry, traceBytes, verifyTrace } from "./registry.mjs"

// Paths and URLs from the supplied report are never opened.
async function verify(file, samples) {
  const stat = statSync(file)
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw Error("Invalid file")
  const input = JSON.parse(readFileSync(file, "utf8"))
  if (samples !== undefined) {
    const stat = statSync(samples)
    if (!stat.isFile() || stat.size !== traceBytes)
      throw Error("Invalid samples")
    const data = Uint8Array.from(readFileSync(samples))
    console.log(JSON.stringify(await verifyTrace(input, data.buffer)))
    return
  }
  const results = prepareRegistry(input)
  const read = offlineReader()
  let flags = 0
  for (const { id, matches } of results) {
    const measurement = await read(id)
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
if (![3, 4].includes(process.argv.length)) {
  console.error(
    "Usage: node verify-registry.mjs REGISTRY.json or node verify-registry.mjs TRACE.json WINDOW.f32",
  )
  process.exitCode = 2
} else {
  try {
    await verify(process.argv[2], process.argv[3])
  } catch (error) {
    console.error(
      process.argv.length === 4
        ? "Could not verify channel trace. Check the JSON and matching window samples."
        : error?.message === "Offline recording unavailable"
          ? "HIP windows require an existing hip.fil or LISTENER_RECORDING. No download attempted."
          : "Could not verify registry. Check the file, campaign release and local observations.",
    )
    process.exitCode = 1
  }
}
