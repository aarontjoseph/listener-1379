import hashes from "./window-hashes.json" with { type: "json" }
import { byColumn, byFrequency } from "./crosscheck.mjs"
import { identity } from "./campaigns.mjs"
import { analyze, band, count, source, sha } from "./science.mjs"
import { archive, compare, hostFor, total, windowLabel } from "./cadence.mjs"

export function observationPath(id) {
  if (!Number.isInteger(id) || id < 0 || id >= total)
    throw Error("Unknown window.")
  return "/api/" + (id < count ? "data/" : "cadence/") + id
}

export async function verifyBytes(id, bytes) {
  observationPath(id)
  if (!globalThis.crypto?.subtle)
    throw Error("Checking observations requires HTTPS or localhost.")
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))
  const hash = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  )
  if (hash !== hashes[id])
    throw Error(
      "Observation checksum mismatch. Update Listener or download the window again.",
    )
  return hash
}

export async function fetchWindow(id, signal) {
  const timeout = AbortSignal.timeout(60000)
  const response = await fetch(observationPath(id), {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  })
  if (!response.ok) throw Error("Could not download the observation.")
  const bytes = await response.arrayBuffer()
  await verifyBytes(id, bytes)
  return bytes
}

export function same(a, b) {
  if (a === b) return true
  if (
    !a ||
    !b ||
    typeof a !== "object" ||
    typeof b !== "object" ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]))
  )
}

export function checkedPoints(receipt, measurement) {
  if (![10, 25].includes(receipt?.points) || !same(receipt.result, measurement))
    throw Error("Server receipt does not match the measurement.")
  return receipt.points
}

export function checkedPower(samples, id) {
  const result = analyze(samples, id)
  if (!same(result, byColumn(samples, id)))
    throw Error("Power calculations disagree. Check window " + (id + 1) + ".")
  return result
}
export function checkedCadence(scans, id) {
  const result = compare(scans, id)
  if (!same(result, byFrequency(scans, id, hostFor(id))))
    throw Error("Cadence calculations disagree. Check window " + (id + 1) + ".")
  return result
}

// Only campaign metadata and numerical measurements can be checked offline.
async function validate(record, bytes, expectedId) {
  const path = observationPath(expectedId)
  const id = expectedId
  const hash = await verifyBytes(id, bytes)
  const power = id < count
  const scans = power ? null : JSON.parse(new TextDecoder().decode(bytes))
  const provenance = power
    ? {
        source,
        sha256: sha,
        data: path,
        mjd: 57563.808587962965,
        format: "little-endian float32, 273 rows by 256 channels",
      }
    : {
        source: archive,
        data: path,
        format: "turboSETI hit lists, MHz, Hz/s, S/N",
        pointings: scans.map(({ hits, ...meta }) => meta),
      }
  if (
    record?.schema !== "listener-evidence-1" ||
    (Object.hasOwn(record, "release") && !same(record.release, identity(id))) ||
    record.id !== id ||
    record.window !== id + 1 ||
    record.host !== hostFor(id) ||
    record.telescope !== "Green Bank Telescope" ||
    record.band !== (power ? band(id) : windowLabel(id)) ||
    !same(provenance, record.provenance)
  )
    throw Error("Evidence metadata does not match the campaign.")
  const result = power
    ? checkedPower(new Float32Array(bytes), id)
    : checkedCadence(scans, id)
  if (!same(result, record.measurement))
    throw Error("Published measurement does not match the replay.")
  const verified = {
    window: id + 1,
    host: hostFor(id),
    method: result.method,
    hits: result.hits,
    windowSha256: hash,
    key: identity(id).key,
  }
  // Build a fresh public document. Never forward extra server fields,
  // pilot attribution, or private annotations in a portable replay.
  const evidence = {
    schema: "listener-evidence-1",
    release: identity(id),
    id,
    window: verified.window,
    host: verified.host,
    telescope: "Green Bank Telescope",
    band: power ? band(id) : windowLabel(id),
    provenance,
    measurement: result,
  }
  return { verified, evidence }
}

export async function replay(record, bytes, expectedId = record?.id) {
  return (await validate(record, bytes, expectedId)).verified
}

export const packetLimit = 2 * 1024 * 1024
export async function createPacket(record, bytes, expectedId) {
  const { verified, evidence } = await validate(record, bytes, expectedId)
  const view = new Uint8Array(bytes)
  let binary = ""
  for (let i = 0; i < view.length; i += 8192)
    binary += String.fromCharCode(...view.subarray(i, i + 8192))
  const packet = JSON.stringify({
    schema: "listener-replay-1",
    evidence,
    observationBase64: btoa(binary),
  })
  if (packet.length > packetLimit) throw Error("Replay file exceeds 2 MiB.")
  return { verified, packet }
}
export async function replayPacket(text) {
  return (await verifiedPacket(text)).verified
}
export async function verifiedPacket(text) {
  if (typeof text !== "string" || text.length > packetLimit)
    throw Error("Replay file exceeds 2 MiB.")
  let packet
  try {
    packet = JSON.parse(text)
  } catch {
    throw Error("Invalid replay JSON.")
  }
  if (
    packet?.schema !== "listener-replay-1" ||
    !packet.evidence?.release ||
    typeof packet.observationBase64 !== "string"
  )
    throw Error(
      "Choose a Listener replay file with evidence and observation data.",
    )
  let binary
  try {
    binary = atob(packet.observationBase64)
  } catch {
    throw Error("Invalid observation encoding.")
  }
  if (btoa(binary) !== packet.observationBase64)
    throw Error("Invalid observation encoding.")
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0)).buffer
  return {
    ...(await validate(packet.evidence, bytes, packet.evidence.id)),
    bytes,
  }
}

// Recompute every file, even when it claims a key we already checked. Only
// trusted, recomputed fields go into the summary. Indices are one-based.
export async function replayBatch(files, signal, progress, onFlag) {
  if (!Array.isArray(files) || !files.length || files.length > 400)
    throw Error("Choose 1 to 400 replay files.")
  const unique = new Map()
  const rejected = []
  for (const [i, file] of files.entries()) {
    signal?.throwIfAborted()
    let packet
    try {
      const size = file.size
      if (!Number.isSafeInteger(size) || size < 1 || size > packetLimit)
        throw Error("Invalid file size.")
      const text = await file.text()
      signal?.throwIfAborted()
      packet = await verifiedPacket(text)
    } catch {
      rejected.push(i + 1)
    }
    signal?.throwIfAborted()
    if (packet) {
      const row = packet.verified
      // Keep only the summary after this iteration. A worksheet failure is
      // a processing error, not evidence that the input file was invalid.
      if (row.hits && !unique.has(row.key)) onFlag?.(packet)
      unique.set(row.key, row)
    }
    progress?.(i + 1)
  }
  signal?.throwIfAborted()
  const windows = [...unique.values()].sort((a, b) => a.window - b.window)
  return {
    schema: "listener-replay-audit-1",
    files: files.length,
    rejected,
    duplicates: files.length - rejected.length - windows.length,
    flaggedWindows: windows.filter((row) => row.hits > 0).length,
    windows,
  }
}
