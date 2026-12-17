import {
  readFileSync,
  writeFileSync,
  existsSync,
  linkSync,
  unlinkSync,
  openSync,
  closeSync,
} from "node:fs"
import { createHash, randomUUID } from "node:crypto"
import { source, sha, width, rows, count } from "./science.mjs"

function verified(raw) {
  if (createHash("sha256").update(raw).digest("hex") !== sha)
    throw Error("Observation hash failed")
}

// A shared volume may have multiple workers starting at once. Publish only
// completely written bytes and never replace an existing recording.
function cacheRecording(file, raw) {
  const temp = file + "." + randomUUID() + ".tmp"
  const fd = openSync(temp, "wx", 0o600)
  try {
    try {
      writeFileSync(fd, raw)
    } finally {
      closeSync(fd)
    }
    try {
      linkSync(temp, file)
    } catch (error) {
      if (error.code === "EEXIST" || existsSync(file))
        verified(readFileSync(file))
      else if (
        !["ENOTSUP", "EOPNOTSUPP", "EPERM", "ENOSYS"].includes(error.code)
      )
        throw error
      else
        console.warn(
          "Recording cache unavailable. Using verified data in memory.",
        )
    }
  } finally {
    unlinkSync(temp)
  }
}

async function openRecording(offline) {
  const file = process.env.LISTENER_RECORDING || "hip.fil"
  const present = existsSync(file)
  let raw
  if (present) raw = readFileSync(file)
  else {
    if (offline) throw Error("Offline recording unavailable")
    const response = await fetch(source, { signal: AbortSignal.timeout(55000) })
    if (!response.ok) throw Error("Telescope recording unavailable.")
    raw = Buffer.from(await response.arrayBuffer())
  }
  verified(raw)
  if (!present) cacheRecording(file, raw)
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
export function loadRecording({offline = false} = {}) {
  pending ??= openRecording(offline).catch((error) => {
    pending = undefined
    throw error
  })
  return pending
}
