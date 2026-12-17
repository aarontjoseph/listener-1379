// Reviewer-generated synthetic comparisons. Contributor input is JSON only.
import { createHash, randomBytes } from "node:crypto"
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { crossings, method, rows, width } from "./science.mjs"
import { intervals, intervalMethod } from "./interval.mjs"
import { evaluate, maxBytes } from "./channel-check.mjs"

const version = "channel-trial-1"
const digest = (data) => createHash("sha256").update(data).digest("hex")
const kinds = ["null", "persistent", "limited", "interference"]
const strengths = [0.25, 0.4, 0.65]

// Use separate deterministic streams for labels and for background samples.
function stream(seed, label) {
  let block,
    index = 0,
    offset = 32
  return () => {
    if (offset === 32) {
      block = createHash("sha256")
        .update(seed)
        .update(label + ":" + index++)
        .digest()
      offset = 0
    }
    const n = block.readUInt32LE(offset)
    offset += 4
    return n / 2 ** 32
  }
}
function generate(seed) {
  const random = stream(seed, "layout")
  const pick = (n) => Math.floor(random() * n)
  const pool = kinds.flatMap((kind) => Array(4).fill(kind))
  const cases = [],
    inputs = []
  while (pool.length) {
    const name = "sample-" + String(inputs.length + 1).padStart(2, "0")
    const kind = pool.splice(pick(pool.length), 1)[0]
    const noise = stream(seed, name)
    const data = Float32Array.from(
      { length: rows * width },
      () => 0.8 + 0.4 * noise(),
    )
    const targets = []
    if (kind === "persistent" || kind === "limited") {
      const duration = kind === "persistent" ? rows : 91 + pick(46)
      for (const strength of strengths) {
        let channel = pick(width)
        while (targets.includes(channel)) channel = pick(width)
        targets.push(channel)
        const first = pick(rows - duration + 1)
        for (let t = first; t < first + duration; t++)
          data[t * width + channel] += strength
      }
    } else if (kind === "interference") {
      const phase = pick(32),
        first = pick(rows - 80 + 1)
      for (let t = first; t < first + 80; t++)
        for (let c = phase; c < width; c += 32) data[t * width + c] += 0.9
    }
    const bytes = new Uint8Array(data.buffer)
    cases.push({ name, kind, targets, data })
    inputs.push({ name, file: name + ".f32", sha256: digest(bytes) })
  }
  const spec = { version, rows, width, format: "float32-le-row-major", inputs }
  const benchmark = digest(JSON.stringify(spec))
  return { cases, manifest: { ...spec, benchmark } }
}

function read(path, max) {
  const meta = lstatSync(path)
  if (!meta.isFile() || meta.size > max)
    throw Error("Unexpected trial file type or size.")
  return readFileSync(path)
}
export function prepareTrial(dir) {
  mkdirSync(dir, { mode: 0o700 })
  const seed = randomBytes(32)
  const { cases, manifest } = generate(seed)
  const folder = join(dir, "inputs")
  mkdirSync(folder)
  const write = (file, data) =>
    writeFileSync(file, data, { flag: "wx", mode: 0o600 })
  write(join(dir, "reviewer.seed"), seed)
  for (const { name, data } of cases) write(join(folder, name + ".f32"), data)
  write(join(folder, "manifest.json"), JSON.stringify(manifest, null, 2))
  const template = {
    benchmark: manifest.benchmark,
    method: "candidate-1",
    channels: Object.fromEntries(cases.map((c) => [c.name, []])),
  }
  write(join(folder, "template.json"), JSON.stringify(template, null, 2))
  return {
    benchmark: manifest.benchmark,
    inputs: cases.length,
    share: "inputs folder only",
  }
}
export function assessTrial(dir, file) {
  const seed = read(join(dir, "reviewer.seed"), 32)
  if (seed.length !== 32) throw Error("Invalid reviewer seed.")
  const { cases, manifest } = generate(seed)
  const folder = join(dir, "inputs")
  if (
    read(join(folder, "manifest.json"), maxBytes).toString() !==
    JSON.stringify(manifest, null, 2)
  )
    throw Error("Trial manifest mismatch.")
  for (const { file, sha256 } of manifest.inputs)
    if (digest(read(join(folder, file), width * rows * 4)) !== sha256)
      throw Error("Trial input changed.")
  const bytes = read(file, maxBytes)
  const prediction = JSON.parse(bytes.toString())
  function summarize(input) {
    const result = evaluate(input, manifest.benchmark, cases)
    const groups = Object.fromEntries(
      kinds.map((kind) => [kind, { planted: 0, recovered: 0, extra: 0 }]),
    )
    const byPower = strengths.map((added) => ({
      added,
      planted: 0,
      recovered: 0,
    }))
    for (const [i, row] of result.results.entries()) {
      const { kind, targets } = cases[i]
      const group = groups[kind]
      group.planted += targets.length
      group.recovered += targets.length - row.missed.length
      group.extra += row.extra.length
      // Targets retain their injection order even when offsets are sorted.
      targets.forEach((channel, index) => {
        byPower[index].planted++
        if (row.offsets.includes(channel)) byPower[index].recovered++
      })
    }
    return { method: result.method, ...result.synthetic, groups, byPower }
  }
  const candidate = summarize(prediction)
  function reference(id, detect) {
    return summarize({
      benchmark: manifest.benchmark,
      method: id,
      channels: Object.fromEntries(cases.map((c) => [c.name, detect(c.data)])),
    })
  }
  return {
    version,
    benchmark: manifest.benchmark,
    predictionSha256: digest(bytes),
    candidate,
    references: [
      reference(method, (data) => crossings(data, 0).channels),
      reference(intervalMethod, (data) =>
        intervals(data, 0).map((hit) => hit.channel),
      ),
    ],
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const [action, dir, file, ...rest] = process.argv.slice(2)
    if (
      !dir ||
      rest.length ||
      !(
        (action === "prepare" && file === undefined) ||
        (action === "score" && file)
      )
    )
      throw Error("Use prepare NEW_DIR or score DIR PREDICTIONS.json")
    console.log(
      JSON.stringify(
        action === "prepare" ? prepareTrial(dir) : assessTrial(dir, file),
        null,
        2,
      ),
    )
  } catch (e) {
    console.error(
      e instanceof SyntaxError
        ? "Invalid prediction JSON."
        : e.code
          ? "Cannot access trial files. Prepare in a new directory."
          : e.message,
    )
    process.exitCode = 1
  }
}
