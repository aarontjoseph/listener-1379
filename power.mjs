import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { createHash } from "node:crypto"
import { source, sha, width, rows, count } from "./science.mjs"

async function openRecording() {
  const present = existsSync("hip.fil")
  let raw
  if (present) raw = readFileSync("hip.fil")
  else {
    const response = await fetch(source, { signal: AbortSignal.timeout(55000) })
    if (!response.ok) throw Error("Telescope recording unavailable.")
    raw = Buffer.from(await response.arrayBuffer())
  }
  if (createHash("sha256").update(raw).digest("hex") !== sha)
    throw Error("Observation hash failed")
  if (!present) writeFileSync("hip.fil", raw, { flag: "wx" })
  return function slice(id) {
    if (!Number.isInteger(id) || id < 0 || id >= count)
      throw Error("Unknown window")
    const result = new Float32Array(rows * width)
    for (let i = 0; i < rows; i++)
      for (let j = 0; j < width; j++)
        result[i * width + j] = raw.readFloatLE(
          382 + 4 * ((i * count + id) * width + j),
        )
    return result
  }
}

let pending
export function loadRecording() {
  pending ??= openRecording().catch((error) => {
    pending = undefined
    throw error
  })
  return pending
}
