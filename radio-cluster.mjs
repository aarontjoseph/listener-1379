import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { campaigns } from "./campaigns.mjs"
import { offlineReader, fingerprint, verifyRoot } from "./radio-audit.mjs"
import { same } from "./replay.mjs"

const [mode, name, workers, directory, rankArg] = process.argv.slice(2)
const campaign = campaigns.find((c) => c.name === name)
const size = Number(workers)
const rank = Number(rankArg)
const length = campaign?.end - campaign?.start
const schema = "radio-audit-1"
const path = (part) =>
  join(directory, [schema, name, part, "of", size].join("-") + ".json")
const metadata = (part) => ({
  schema,
  campaign: name,
  release: campaign.referenceSha256,
  size,
  part,
})
function assignment(part) {
  const ids = []
  for (let id = campaign.start + part - 1; id < campaign.end; id += size)
    ids.push(id)
  return ids
}

async function run() {
  const read = offlineReader()
  const entries = []
  for (const id of assignment(rank))
    entries.push([id, fingerprint(id, await read(id))])
  mkdirSync(directory, { recursive: true })
  writeFileSync(path(rank), JSON.stringify({ ...metadata(rank), entries }), {
    flag: "wx",
    mode: 0o600,
  })
  console.log(JSON.stringify({ ...metadata(rank), processed: entries.length }))
}

function collect() {
  const missing = [],
    invalid = [],
    digests = []
  for (let part = 1; part <= size; part++) {
    try {
      const file = path(part)
      const stat = lstatSync(file)
      if (!stat.isFile() || stat.size > 65536) throw Error()
      const { entries, ...header } = JSON.parse(readFileSync(file, "utf8"))
      const ids = assignment(part)
      if (
        !same(header, metadata(part)) ||
        !Array.isArray(entries) ||
        entries.length !== ids.length
      )
        throw Error()
      for (const [i, id] of ids.entries()) {
        const entry = entries[i]
        if (
          !Array.isArray(entry) ||
          entry.length !== 2 ||
          entry[0] !== id ||
          typeof entry[1] !== "string" ||
          !/^[a-f0-9]{64}$/.test(entry[1])
        )
          throw Error()
        digests[id - campaign.start] = entry[1]
      }
    } catch (error) {
      if (error.code === "ENOENT") missing.push(part)
      else invalid.push(part)
    }
  }
  if (missing.length || invalid.length) {
    console.log(JSON.stringify({ campaign: name, size, missing, invalid }))
    process.exitCode = 1
    return
  }
  const sha256 = verifyRoot(campaign, digests)
  console.log(
    JSON.stringify({ campaign: name, size, matchedWindows: length, sha256 }),
  )
}

if (
  !campaign ||
  !directory ||
  !/^[1-9]\d{0,2}$/.test(workers) ||
  size > length ||
  !(
    (mode === "merge" && process.argv.length === 6) ||
    (mode === "run" &&
      process.argv.length === 7 &&
      /^[1-9]\d{0,2}$/.test(rankArg) &&
      rank <= size)
  )
) {
  console.error(
    "Usage: node radio-cluster.mjs run CAMPAIGN WORKERS DIRECTORY RANK\n       node radio-cluster.mjs merge CAMPAIGN WORKERS DIRECTORY",
  )
  process.exitCode = 2
} else {
  try {
    if (mode === "run") await run()
    else collect()
  } catch (error) {
    console.error(
      error.code === "EEXIST"
        ? "Result already exists. Use a fresh directory."
        : error.message === "Offline recording unavailable"
          ? "Provide hip.fil or LISTENER_RECORDING. No download attempted."
          : mode === "merge"
            ? "Campaign digest mismatch. Recompute suspect parts in a fresh directory."
            : "Radio audit failed. Check local data and output permissions.",
    )
    process.exitCode = 1
  }
}
