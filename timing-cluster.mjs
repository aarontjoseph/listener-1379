import { createHash } from "node:crypto"
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  lstatSync,
  linkSync,
  unlinkSync,
  rmdirSync,
  existsSync,
} from "node:fs"
import hashes from "./cluster-hashes.json" with { type: "json" }
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { count, sha } from "./science.mjs"
import { timing, summarizeTiming, timingVersion } from "./calibration.mjs"
import { verifyBytes } from "./replay.mjs"
import { pulseOmissions } from "./methods.ts"

// Frozen in window order, independent of machine count and completion order.
const reference =
  "e8c9c2f1e8c4ffe9ddc3c3306d06d3bcd72d37c439b7c3af5d468ec9cb93f33a"
export const pulseVersion = "pulse-omission-1"
const pulseReference =
  "8cb8e1ce17d686d9ac08d1bbcb11aa7f289cef6f280a1473bda6afcc59415cdd"
function summarizePulses(reports) {
  const events = new Map()
  for (const { window, hits } of reports)
    for (const { sample, below, flat } of hits) {
      if (!events.has(sample))
        events.set(sample, { sample, windows: [], survivedAll: [] })
      const event = events.get(sample)
      event.windows.push(window)
      if (!below.length && !flat.length) event.survivedAll.push(window)
    }
  const shared = [...events.values()]
    .filter((e) => e.windows.length > 1)
    .sort((a, b) => a.sample - b.sample)
  return {
    shared,
    robustShared: shared
      .filter((e) => e.survivedAll.length >= 2)
      .map((e) => e.sample),
    crossings: reports.filter((r) => r.hits.length),
  }
}
const digest = (rows) =>
  createHash("sha256").update(JSON.stringify(rows)).digest("hex")
export function assignments(rank, size) {
  if (
    !Number.isInteger(size) ||
    size < 1 ||
    size > count ||
    !Number.isInteger(rank) ||
    rank < 1 ||
    rank > size
  )
    throw Error(
      "Use a machine number from 1 to the pool size, with 1–256 machines.",
    )
  const ids = []
  for (let i = rank - 1; i < count; i += size) ids.push(i)
  return ids
}
function filename(dir, rank, size, version) {
  if (version !== timingVersion && version !== pulseVersion)
    throw Error("Unknown cluster method")
  return join(dir, version + "-" + rank + "-of-" + size + ".json")
}
export async function runShard(dir, rank, size, version = timingVersion) {
  const ids = assignments(rank, size)
  filename(dir, rank, size, version) // Validate the method before loading data.
  const { slice } = await import("./data.mjs")
  const reports = []
  for (const id of ids) {
    const data = slice(id)
    await verifyBytes(id, data.buffer)
    reports.push(
      version === pulseVersion
        ? { window: id + 1, hits: pulseOmissions(data) }
        : timing(data, id),
    )
  }
  return saveShard(dir, rank, size, version, reports)
}
function saveShard(dir, rank, size, version, reports) {
  const file = filename(dir, rank, size, version)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    file,
    JSON.stringify({
      version,
      sourceSha256: sha,
      rank,
      size,
      reports,
      sha256: digest(reports),
    }),
    { flag: "wx" },
  )
  return { rank, size, windows: reports.length, file }
}
class InvalidShard extends Error {}
function readShard(dir, rank, size, version) {
  const file = filename(dir, rank, size, version)
  const ids = assignments(rank, size)
  const meta = lstatSync(file)
  if (!meta.isFile() || meta.size > ids.length * 8192 + 1024)
    throw new InvalidShard("Unexpected shard size for machine " + rank)
  const part = JSON.parse(readFileSync(file, "utf8"))
  if (
    part?.version !== version ||
    part.sourceSha256 !== sha ||
    part.rank !== rank ||
    part.size !== size ||
    !Array.isArray(part.reports) ||
    part.reports.length !== ids.length ||
    part.reports.some((r, i) => r?.window !== ids[i] + 1) ||
    digest(part.reports) !== part.sha256
  )
    throw new InvalidShard("Invalid or misplaced shard for machine " + rank)
  const mismatch = part.reports.findIndex(
    (row, i) => digest(row) !== hashes[version][ids[i]],
  )
  if (mismatch !== -1)
    throw new InvalidShard(
      "Window " +
        (ids[mismatch] + 1) +
        " differs from the published reference.",
    )
  return part.reports
}
function inspect(dir, size, version, skipReserved = false) {
  assignments(1, size)
  const valid = new Map(),
    missing = [],
    reserved = [],
    invalid = []
  for (let rank = 1; rank <= size; rank++) {
    if (
      skipReserved &&
      existsSync(filename(dir, rank, size, version) + ".working")
    ) {
      missing.push(rank)
      reserved.push(rank)
      continue
    }
    try {
      valid.set(rank, readShard(dir, rank, size, version))
    } catch (error) {
      if (error.code === "ENOENT") missing.push(rank)
      else if (
        error instanceof SyntaxError ||
        error instanceof RangeError ||
        error instanceof InvalidShard
      )
        invalid.push(rank)
      else throw error
    }
  }
  const verifiedWindows = [...valid.values()].reduce(
    (n, rows) => n + rows.length,
    0,
  )
  return {
    valid,
    reserved,
    status: {
      version,
      size,
      verifiedWindows,
      remainingWindows: count - verifiedWindows,
      missing,
      invalid,
    },
  }
}
export function clusterStatus(dir, size, version = timingVersion) {
  return inspect(dir, size, version).status
}
function publish(staged, file) {
  try {
    linkSync(staged, file)
  } catch (error) {
    // Some shared volumes disallow hard links. Keep the reservation until
    // the exclusive write finishes and never truncate an existing result.
    if (!["EPERM", "ENOSYS", "ENOTSUP", "EOPNOTSUPP"].includes(error.code))
      throw error
    writeFileSync(file, readFileSync(staged), { flag: "wx" })
  }
}
// Workers on a trusted shared filesystem claim one rank at a time.
export async function fill(
  dir,
  size,
  version = timingVersion,
  limit = size,
  signal,
) {
  assignments(1, size)
  filename(dir, 1, size, version)
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > size)
    throw Error("Set the task limit between 1 and the pool size.")
  mkdirSync(dir, { recursive: true })
  const completed = []
  let windows = 0
  for (let rank = 1; rank <= size && completed.length < limit; rank++) {
    if (signal?.aborted) break
    const file = filename(dir, rank, size, version)
    if (existsSync(file)) continue
    const lock = file + ".working"
    try {
      mkdirSync(lock)
    } catch (error) {
      if (error.code === "EEXIST") continue
      throw error
    }
    let staged
    try {
      // The previous owner may have finished between the check and mkdir.
      if (existsSync(file)) continue
      staged = await runShard(lock, rank, size, version)
      readShard(lock, rank, size, version)
      try {
        publish(staged.file, file)
      } catch (error) {
        if (error.code === "EEXIST") continue
        throw error
      }
      completed.push(rank)
      windows += staged.windows
    } finally {
      if (staged) unlinkSync(staged.file)
      rmdirSync(lock)
    }
  }
  const { status, reserved } = inspect(dir, size, version, true)
  return { completed, windows, reserved, status }
}
export async function recover(dir, size, destination, version = timingVersion) {
  const { valid, status } = inspect(dir, size, version)
  if (!valid.size)
    throw Error(
      "No verified shards to reuse. Check the input directory, method and pool size.",
    )
  // Only create a new directory. Never modify a source file or carry over
  // arbitrary envelope fields from a machine's output.
  mkdirSync(destination)
  for (let rank = 1; rank <= size; rank++) {
    if (valid.has(rank))
      saveShard(destination, rank, size, version, valid.get(rank))
    else await runShard(destination, rank, size, version)
  }
  const result = merge(destination, size, version)
  return {
    input: status,
    recomputedWindows: status.remainingWindows,
    mergedWindows: result.windows,
    sha256: result.sha256,
  }
}
export function merge(dir, size, version = timingVersion) {
  assignments(1, size)
  const reports = []
  for (let rank = 1; rank <= size; rank++)
    reports.push(...readShard(dir, rank, size, version))
  reports.sort((a, b) => a.window - b.window)
  const expected = version === pulseVersion ? pulseReference : reference
  if (reports.length !== count || digest(reports) !== expected)
    throw Error("Merged measurements differ from the published reference.")
  return {
    version,
    windows: reports.length,
    sourceSha256: sha,
    sha256: expected,
    summary:
      version === pulseVersion
        ? summarizePulses(reports)
        : summarizeTiming(reports),
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const [action, ...args] = process.argv.slice(2)
    const version = action?.startsWith("pulse-") ? pulseVersion : timingVersion
    if (
      ["fill", "pulse-fill"].includes(action) &&
      [2, 3].includes(args.length)
    ) {
      const [size, dir, limit = size] = args
      const ctl = new AbortController()
      for (const event of ["SIGINT", "SIGTERM"])
        process.once(event, () => ctl.abort())
      const report = await fill(
        dir,
        Number(size),
        version,
        Number(limit),
        ctl.signal,
      )
      console.log(JSON.stringify(report, null, 2))
      if (report.status.invalid.length) process.exitCode = 1
    } else if (["run", "pulse-run"].includes(action) && args.length === 3) {
      const [rank, size, dir] = args
      console.log(await runShard(dir, Number(rank), Number(size), version))
    } else if (
      ["status", "pulse-status"].includes(action) &&
      args.length === 2
    ) {
      const [size, dir] = args
      console.log(
        JSON.stringify(clusterStatus(dir, Number(size), version), null, 2),
      )
    } else if (
      ["recover", "pulse-recover"].includes(action) &&
      args.length === 3
    ) {
      const [size, dir, destination] = args
      console.log(
        JSON.stringify(
          await recover(dir, Number(size), destination, version),
          null,
          2,
        ),
      )
    } else if (["merge", "pulse-merge"].includes(action) && args.length === 2) {
      const [size, dir] = args
      console.log(JSON.stringify(merge(dir, Number(size), version), null, 2))
    } else
      throw Error(
        "Use fill SIZE DIR [LIMIT], run MACHINE SIZE DIR, status SIZE DIR, recover SIZE DIR NEW_DIR or merge SIZE DIR. Prefix with pulse- for Lighthouse.",
      )
  } catch (error) {
    console.error(
      error.code === "EEXIST"
        ? "Output exists. Use a fresh output directory."
        : error instanceof SyntaxError
          ? "Malformed shard JSON."
          : error.message,
    )
    process.exitCode = 1
  }
}
