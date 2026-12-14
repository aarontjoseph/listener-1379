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
