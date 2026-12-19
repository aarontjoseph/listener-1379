import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmdirSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"
import { campaigns } from "./campaigns.mjs"
import { offlineReader, fingerprint, verifyRoot } from "./radio-audit.mjs"
import { same } from "./replay.mjs"
import fingerprints from "./radio-fingerprints.json" with { type: "json" }

const [mode, name, workers, directory, rankArg] = process.argv.slice(2)
const campaign = campaigns.find((c) => c.name === name)
const size = Number(workers)
const rank = Number(rankArg)
const length = campaign?.end - campaign?.start
const schema = "radio-audit-1"
const path = (part, dir = directory) =>
  join(dir, [schema, name, part, "of", size].join("-") + ".json")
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

async function claim(part, read) {
  const file = path(part)
  const lock = file + ".working"
  if (existsSync(file)) return 0
  try {
    mkdirSync(lock)
  } catch (error) {
    if (error.code === "EEXIST") return 0
    throw error
  }
  try {
    if (existsSync(file)) return 0
    const entries = []
    for (const id of assignment(part)) {
      const digest = fingerprint(id, await read(id))
      if (digest !== fingerprints[id])
        throw Error("Campaign measurement digest mismatch")
      entries.push([id, digest])
    }
    writeFileSync(file, JSON.stringify({ ...metadata(part), entries }), {
      flag: "wx",
      mode: 0o600,
    })
    return entries.length
  } finally {
    rmdirSync(lock)
  }
}

async function run() {
  mkdirSync(directory, { recursive: true })
  const read = offlineReader()
  if (mode === "run") {
    const processed = await claim(rank, read)
    if (!processed) throw Object.assign(Error(), { code: "EEXIST" })
    console.log(JSON.stringify({ ...metadata(rank), processed }))
    return
  }
  let stopping = false,
    processed = 0
  process.once("SIGINT", () => {
    stopping = true
  })
  const limit = rankArg === undefined ? size : rank
  const completed = []
  for (
    let part = 1;
    part <= size && !stopping && completed.length < limit;
    part++
  ) {
    const n = await claim(part, read)
    if (n) {
      completed.push(part)
      processed += n
    }
  }
  collect({ completed, processed })
}

function collect(worker = {}) {
  const missing = [],
    reserved = [],
    invalid = [],
    mismatchedWindows = [],
    intact = new Map(),
    digests = []
  let presentWindows = 0
  for (let part = 1; part <= size; part++) {
    try {
      const file = path(part)
      if (existsSync(file + ".working")) {
        reserved.push(part)
        continue
      }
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
      const mismatches = []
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
        if (entry[1] !== fingerprints[id]) mismatches.push(id + 1)
        digests[id - campaign.start] = entry[1]
      }
      if (mismatches.length) {
        mismatchedWindows.push(...mismatches)
        invalid.push(part)
        continue
      }
      intact.set(part, entries)
      presentWindows += ids.length
    } catch (error) {
      if (error.code === "ENOENT") missing.push(part)
      else if (existsSync(path(part) + ".working")) reserved.push(part)
      else invalid.push(part)
    }
  }
  const status = {
    campaign: name,
    size,
    ...worker,
    presentWindows,
    missing,
    reserved,
    invalid,
    mismatchedWindows,
  }
  if (mode === "recover") {
    // Never copy a partial file, a reservation or untrusted extra fields.
    // An exclusive destination also protects the original pool on retries.
    if (!lstatSync(directory).isDirectory()) throw Error()
    mkdirSync(rankArg)
    for (const [part, entries] of intact)
      writeFileSync(
        path(part, rankArg),
        JSON.stringify({ ...metadata(part), entries }),
        {
          flag: "wx",
          mode: 0o600,
        },
      )
    const pending = [...missing, ...reserved, ...invalid].sort((a, b) => a - b)
    console.log(
      JSON.stringify({ ...status, recovered: [...intact.keys()], pending }),
    )
    return
  }
  if (missing.length || reserved.length || invalid.length) {
    console.log(JSON.stringify(status))
    if (mismatchedWindows.length)
      console.error("Measurement digest mismatch. Check the listed windows.")
    if (mode === "merge" || invalid.length) process.exitCode = 1
    return
  }
  const sha256 = verifyRoot(campaign, digests)
  console.log(JSON.stringify({ ...status, matchedWindows: length, sha256 }))
}

if (
  !campaign ||
  !directory ||
  !/^[1-9]\d{0,2}$/.test(workers) ||
  size > length ||
  !(
    (["merge", "status", "fill"].includes(mode) && process.argv.length === 6) ||
    (mode === "recover" && process.argv.length === 7 && rankArg) ||
    (["run", "fill"].includes(mode) &&
      process.argv.length === 7 &&
      /^[1-9]\d{0,2}$/.test(rankArg) &&
      rank <= size)
  )
) {
  console.error(
    "Usage: node radio-cluster.mjs run CAMPAIGN PARTS DIRECTORY RANK\n       node radio-cluster.mjs fill CAMPAIGN PARTS DIRECTORY [LIMIT]\n       node radio-cluster.mjs status|merge CAMPAIGN PARTS DIRECTORY\n       node radio-cluster.mjs recover CAMPAIGN PARTS DIRECTORY NEW_DIRECTORY",
  )
  process.exitCode = 2
} else {
  try {
    verifyRoot(campaign, fingerprints.slice(campaign.start, campaign.end))
    if (mode === "run" || mode === "fill") await run()
    else collect()
  } catch (error) {
    console.error(
      error.code === "EEXIST"
        ? mode === "recover"
          ? "Choose a new recovery directory. Existing files are preserved."
          : "Result already exists or is reserved. Check status."
        : error.message === "Offline recording unavailable"
          ? "Provide hip.fil or LISTENER_RECORDING. No download attempted."
          : error.message === "Campaign measurement digest mismatch"
            ? "Campaign digest mismatch. Recompute suspect parts in a fresh directory."
            : "Radio audit failed. Check local data and output permissions.",
    )
    process.exitCode = 1
  }
}
