// Only server-validated threshold crossings are eligible for another pilot's check.
export function verificationWindows(network: {
  player: string
  runs: { id: number; player: string; result: { hits: number }; at: number }[]
  active: { id: number; player: string }[]
}) {
  const slots = new Map<
    number,
    { id: number; count: number; own: boolean; at: number }
  >()
  for (const r of network.runs) {
    if (!r.result.hits) continue
    const entry = slots.get(r.id) ?? {
      id: r.id,
      count: 0,
      own: false,
      at: r.at,
    }
    entry.count++
    entry.own ||= r.player === network.player
    entry.at = Math.min(entry.at, r.at)
    slots.set(r.id, entry)
  }
  for (const lease of network.active) {
    const entry = slots.get(lease.id)
    if (entry) {
      entry.count++
      entry.own ||= lease.player === network.player
    }
  }
  return [...slots.values()]
    .filter((s) => !s.own && s.count < 4)
    .sort((a, b) => a.count - b.count || a.at - b.at || a.id - b.id)
    .map((s) => s.id)
}
export function standings(
  runs: { player: string; points: number; at: number; team?: string | null }[],
  days: number,
  teams: boolean,
  now = Date.now(),
) {
  const scores = new Map<
    string,
    { player: string; runs: number; points: number; checks: number }
  >()
  for (const run of runs) {
    if (days && run.at < now - days * 86400000) continue
    const name = teams ? run.team : run.player
    if (!name) continue
    const row = scores.get(name) || {
      player: name,
      runs: 0,
      points: 0,
      checks: 0,
    }
    row.points += run.points
    row.runs++
    if (run.points === 25) row.checks++
    scores.set(name, row)
  }
  return [...scores.values()].sort(
    (a, b) =>
      b.points - a.points ||
      b.checks - a.checks ||
      a.player.localeCompare(b.player),
  )
}
