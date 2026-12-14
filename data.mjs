import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { createHash } from "node:crypto"
import { source, sha, width, rows, count } from "./science.mjs"
const present = existsSync("hip.fil")
const raw = present
  ? readFileSync("hip.fil")
  : Buffer.from(await (await fetch(source)).arrayBuffer())
if (createHash("sha256").update(raw).digest("hex") !== sha)
  throw Error("Observation hash failed")
if (!present) writeFileSync("hip.fil", raw)
export function slice(id) {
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
