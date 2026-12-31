import { createHash } from "node:crypto"

const digest = text => createHash("sha256").update(text).digest("hex")

// Include ordering and every public measurement field. Repaired records
// invalidate later cursors, so clients replace rather than append history.
export function runIndex(runs) {
  let cursor = digest("listener-runs-v1")
  const prefixes = new Map([[cursor, 0]])
  for (const row of runs) {
    cursor = digest(cursor + JSON.stringify(row))
    prefixes.set(cursor, prefixes.size)
  }
  return { cursor, prefixes }
}

// Volunteer schedulers need measurements and leases, but never votes or
// leaderboard rows. Keep the validator distinct from browser snapshots.
export function workerPoll(view, account, previous, validator) {
  const { cursor, prefixes, runs, active } = view
  const identity = { player: account.player, team: account.team, firstRepeatClaims: true }
  const start = prefixes.get(previous)
  // Only emit an ETag once the worker has all runs. Otherwise an HTTP
  // intermediary could convert a required history response to a 304.
  let etag
  if (previous === cursor) {
    etag = '"' + digest(JSON.stringify(["worker-v1", identity, cursor, active])) + '"'
    if (validator === etag || validator === "W/" + etag) return { etag }
  }
  return { etag, body: {
    ...identity, active, base: start === undefined ? null : previous,
    cursor, runs: runs.slice(start ?? 0),
  } }
}
