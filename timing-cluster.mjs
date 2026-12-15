import { createHash } from "node:crypto"
import { readFileSync, writeFileSync, mkdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { count, sha } from "./science.mjs"
import { timing, summarizeTiming, timingVersion } from "./calibration.mjs"
import { verifyBytes } from "./replay.mjs"

// Frozen in window order, independent of machine count and completion order.
const reference =
  "e8c9c2f1e8c4ffe9ddc3c3306d06d3bcd72d37c439b7c3af5d468ec9cb93f33a"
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
function filename(dir, rank, size) {
  return join(dir, timingVersion + "-" + rank + "-of-" + size + ".json")
}
export async function runShard(dir, rank, size) {
  const ids = assignments(rank, size)
  const { slice } = await import("./data.mjs")
  const reports = []
  for (const id of ids) {
    const data = slice(id)
    await verifyBytes(id, data.buffer)
    reports.push(timing(data, id))
  }
  const file = filename(dir, rank, size)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    file,
    JSON.stringify({
      version: timingVersion,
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
export function merge(dir, size) {
  assignments(1, size)
  const reports = []
  for (let rank = 1; rank <= size; rank++) {
    const file = filename(dir, rank, size)
    const ids = assignments(rank, size)
    const meta = statSync(file)
    if (!meta.isFile() || meta.size > ids.length * 8192 + 1024)
      throw Error("Unexpected shard size for machine " + rank)
    const part = JSON.parse(readFileSync(file, "utf8"))
    if (
      part?.version !== timingVersion ||
      part.sourceSha256 !== sha ||
      part.rank !== rank ||
      part.size !== size ||
      !Array.isArray(part.reports) ||
      part.reports.length !== ids.length ||
      part.reports.some((r, i) => r?.window !== ids[i] + 1) ||
      digest(part.reports) !== part.sha256
    )
      throw Error("Invalid or misplaced shard for machine " + rank)
    reports.push(...part.reports)
  }
  reports.sort((a, b) => a.window - b.window)
  if (reports.length !== count || digest(reports) !== reference)
    throw Error("Merged measurements differ from the published reference.")
  return {
    version: timingVersion,
    windows: reports.length,
    sourceSha256: sha,
    sha256: reference,
    summary: summarizeTiming(reports),
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const [action, ...args] = process.argv.slice(2)
    if (action === "run" && args.length === 3) {
      const [rank, size, dir] = args
      console.log(await runShard(dir, Number(rank), Number(size)))
    } else if (action === "merge" && args.length === 2) {
      const [size, dir] = args
      console.log(JSON.stringify(merge(dir, Number(size)), null, 2))
    } else
      throw Error("Use run MACHINE SIZE DIRECTORY or merge SIZE DIRECTORY.")
  } catch (error) {
    console.error(
      error.code === "EEXIST"
        ? "Shard exists. Use a fresh output directory."
        : error instanceof SyntaxError
          ? "Malformed shard JSON."
          : error.message,
    )
    process.exitCode = 1
  }
}
