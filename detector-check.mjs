// Data-only comparison for contributors. Never import or execute a submitted method.
import { createHash } from "node:crypto"
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { rows, width, crossings, method, source, sha } from "./science.mjs"
import { intervals, intervalMethod } from "./interval.mjs"
import { verifyBytes } from "./replay.mjs"
import hashes from "./window-hashes.json" with { type: "json" }

const version = "channel-check-1"
const archiveId = 2
import { benchmark, cases, archive, score, maxBytes } from "./channel-check.mjs"
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex")

// Same deterministic background in each synthetic case. The inputs are
// deliberately public regression examples, not blind evaluation data.
function synthetic(name) {
  const data = new Float32Array(rows * width)
  let seed = 1379
  for (let t = 0; t < rows; t++)
    for (let c = 0; c < width; c++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      let value = 0.8 + (0.4 * seed) / 2 ** 32
      if (name === "persistent") {
        if (c === 0) value += 0.65
        if (c === 73) value += 0.36
        if (c === 255) value += 0.25
      }
      if (
        name === "limited" &&
        ((c === 19 && t < 91) || (c === 151 && t >= rows - 136))
      )
        value += 0.7
      if (name === "interference") {
        if (t % 17 === 0) value *= 5
        if (t >= 100 && t < 180 && c % 32 === 8) value += 0.9
      }
      data[t * width + c] = value
    }
  return data
}
function metadata() {
  const inputs = cases.map(({ name, targets }) => ({
    name,
    file: name + ".f32",
    targets,
    sha256:
      targets === null
        ? hashes[archiveId]
        : digest(new Uint8Array(synthetic(name).buffer)),
  }))
  const contract = {
    version,
    rows,
    width,
    format: "float32-le-row-major",
    inputs,
  }
  return {
    ...contract,
    benchmark: digest(JSON.stringify(contract)),
    archive: { source, sha256: sha, window: archiveId + 1 },
  }
}
export async function prepare(dir) {
  const manifest = metadata()
  if (manifest.benchmark !== benchmark)
    throw Error("Channel benchmark changed. Check input digests and version.")
  const { slice } = await import("./data.mjs")
  const samples = slice(archiveId)
  await verifyBytes(archiveId, samples.buffer)
  const persistent = {},
    short = {}
  mkdirSync(dir)
  const write = (name, value) =>
    writeFileSync(join(dir, name), value, { flag: "wx" })
  for (const input of manifest.inputs) {
    const data = input.name === archive ? samples : synthetic(input.name)
    const bytes = new Uint8Array(data.buffer)
    if (digest(bytes) !== input.sha256)
      throw Error("Detector input digest mismatch.")
    write(input.file, bytes)
    // Local offsets, including for the real window.
    persistent[input.name] = crossings(data, 0).channels
    short[input.name] = intervals(data, 0).map((row) => row.channel)
  }
  write("manifest.json", JSON.stringify(manifest, null, 2))
  for (const [id, channels] of [
    [method, persistent],
    [intervalMethod, short],
  ]) {
    write(
      id + ".json",
      JSON.stringify(
        { benchmark: manifest.benchmark, method: id, channels },
        null,
        2,
      ),
    )
  }
  return {
    benchmark: manifest.benchmark,
    inputs: cases.length,
    examples: [method, intervalMethod],
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const [action, path, ...rest] = process.argv.slice(2)
    if (!path || rest.length || !["prepare", "score"].includes(action))
      throw Error("Use prepare NEW_DIR or score PREDICTIONS.json")
    if (action === "prepare")
      console.log(JSON.stringify(await prepare(path), null, 2))
    else {
      const stat = lstatSync(path)
      if (!stat.isFile() || stat.size > maxBytes)
        throw Error("Use a regular prediction file up to 64 KiB.")
      const prediction = JSON.parse(readFileSync(path, "utf8"))
      console.log(JSON.stringify(score(prediction), null, 2))
    }
  } catch (error) {
    console.error(
      error instanceof SyntaxError
        ? "Invalid prediction JSON."
        : error.code
          ? "File operation failed. Check the path and use a new directory for preparation."
          : error.message,
    )
    process.exitCode = 1
  }
}
