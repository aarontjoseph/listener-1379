import { readFileSync, statSync, writeFileSync } from "node:fs"
import { offlineReader } from "./radio-audit.mjs"
import {
  mergeRegistries,
  prepareRegistry,
  traceBytes,
  verifyTrace,
} from "./registry.mjs"

// Paths and URLs from the supplied report are never opened.
function size(file) {
  const stat = statSync(file)
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw Error("Invalid file")
  return stat.size
}
async function verify(file, samples) {
  size(file)
  const input = JSON.parse(readFileSync(file, "utf8"))
  if (samples !== undefined) {
    const stat = statSync(samples)
    if (!stat.isFile() || stat.size !== traceBytes)
      throw Error("Invalid samples")
    const data = Uint8Array.from(readFileSync(samples))
    console.log(JSON.stringify(await verifyTrace(input, data.buffer)))
    return
  }
  await check(input)
}
async function check(input, output) {
  const results = prepareRegistry(input)
  const read = offlineReader()
  let flags = 0
  for (const { id, matches } of results) {
    const measurement = await read(id)
    if (measurement.hits) flags++
    if (!matches(measurement)) throw Error("Mismatch")
  }
  if (output !== undefined)
    writeFileSync(output, JSON.stringify(input, null, 2), {
      flag: "wx",
      mode: 0o600,
    })
  console.log(
    JSON.stringify({ verifiedWindows: results.length, flaggedWindows: flags }),
  )
  console.log(
    "Measurements and release metadata match. Coverage completeness, repeat counts and signal origin remain unverified.",
  )
}
if (process.argv[2] === "--merge") {
  const [output, ...files] = process.argv.slice(3)
  try {
    if (
      files.length < 2 ||
      files.length > 32 ||
      files.reduce((sum, file) => sum + size(file), 0) > 16 * 1024 * 1024
    )
      throw Error()
    const { packet, overlaps } = mergeRegistries(
      files.map((file) => JSON.parse(readFileSync(file, "utf8"))),
    )
    await check(packet, output)
    console.log(JSON.stringify({ files: files.length, overlaps }))
  } catch {
    console.error(
      "Cannot merge registries. Use --merge NEW.json FIRST.json SECOND.json with compatible files, local observations and an unused output path.",
    )
    process.exitCode = 1
  }
} else if (![3, 4].includes(process.argv.length)) {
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
