import { hostFor, total } from "./cadence.mjs"
import { contains, scope, identity } from "./campaigns.mjs"

type Snapshot = {
  player: string
  runs: { id: number; player: string; result: {
    hits: number; method?: string; snr?: number | null
  }; at: number }[]
  active: { id: number; player: string }[]
}
export type Coverage = {
  windows: number
  measured: number
  active: number
  probes: number
  repeatProbes: number
  free: number
  flagged: number
  repeated: number
  eligible: number
  evidence?: number
  peak?: { id: number; snr: number; frequencyMHz?: number; controls600?: number }
}
// Leased repeats consume verification slots but never increase sky coverage.
export function campaignCoverage(
  network: Snapshot,
  range = { start: 0, end: total },
) {
  const rows = new Map<string, Coverage>()
  const checks = verificationWindows(network).filter((id) => contains(range, id))
  const eligible = new Set(checks)
  const live = new Map<number, number>()
  for (const r of network.active) live.set(r.id, (live.get(r.id) ?? 0) + 1)
  const measured = new Map<number, Set<string>>()
  const flagged = new Set<number>()
  const retained = new Map<number, number>()
  for (const run of network.runs) {
    const pilots = measured.get(run.id) ?? new Set<string>()
    pilots.add(run.player)
    measured.set(run.id, pilots)
    if (run.result.hits) flagged.add(run.id)
    // Quiet cadence windows report the strongest initial hit, even if
    // rejected by the controls. Never rank that value or the HIP statistic.
    const { method, hits, snr } = run.result
    if (run.id >= 256 && method === "cadence-1" && hits > 0 &&
        typeof snr === "number" && Number.isFinite(snr) && snr > 0)
      retained.set(run.id, snr)
  }
  for (let id = range.start; id < range.end; id++) {
    const host = hostFor(id)
    const row: Coverage = rows.get(host) ?? {
      windows: 0,
      measured: 0,
      active: 0,
      probes: 0,
      repeatProbes: 0,
      free: 0,
      flagged: 0,
      repeated: 0,
      eligible: 0,
    }
    row.windows++
    const probes = live.get(id) ?? 0
    if (probes) {
      row.active++
      row.probes += probes
      if (measured.has(id)) row.repeatProbes += probes
    }
    if (measured.has(id)) {
      row.measured++
      if (flagged.has(id)) {
        const snr = retained.get(id)
        if (snr !== undefined && (!row.peak || snr > row.peak.snr))
          row.peak = { id, snr }
        if (!row.flagged) row.evidence = id
        row.flagged++
        if (measured.get(id)!.size > 1) row.repeated++
      }
      row.evidence ??= id
    } else if (!live.has(id)) row.free++
    if (eligible.has(id)) row.eligible++
    rows.set(host, row)
  }
  return { rows, checks }
}

// Coverage counts distinct windows. Only the last two counts depend on
// the pilot, review filters and selected task type.
export function systemPlan(
  rows: ReadonlyMap<string, Coverage>,
  checks: readonly number[],
  allowFirst: boolean,
) {
  const eligible = new Map<string, number>()
  for (const id of new Set(checks)) {
    const host = hostFor(id)
    eligible.set(host, (eligible.get(host) ?? 0) + 1)
  }
  return Array.from(rows, ([host, row]) => ({
    host,
    windows: row.windows,
    measured: row.measured,
    activeFirstPasses: row.windows - row.measured - row.free,
    activeRepeatProbes: row.repeatProbes,
    flagged: row.flagged,
    repeated: row.repeated,
    firstPasses: allowFirst ? row.free : 0,
    repeatChecks: eligible.get(host) ?? 0,
  }))
}

export function fleetSummary(row: Coverage) {
  return (
    row.probes +
    (row.probes === 1 ? " probe" : " probes") +
    " on " +
    row.active +
    (row.active === 1 ? " window" : " windows") +
    " · " +
    row.repeatProbes +
    " verifying"
  )
}
// Team credit at submission is immutable. A later repeat or a membership
// change must not move a flag to a different team's watch list.
export function teamFirstPasses(
  runs: readonly { id: number; points: number; team?: string | null }[],
  team: string,
) {
  return new Set(runs.filter(r => r.points === 10 && r.team === team).map(r => r.id))
}

// Only server-validated threshold crossings are eligible for another pilot's check.
export function verificationWindows(network: Snapshot, firstOnly = false) {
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
    .filter((s) => !s.own && (firstOnly ? s.count === 1 : s.count < 4))
    .sort((a, b) => a.count - b.count || a.at - b.at || a.id - b.id)
    .map((s) => s.id)
}
type Contribution = {
  player: string
  points: number
  at: number
  team?: string | null
}
export function standings(
  runs: Contribution[],
  days: number,
  teams: boolean,
  now = Date.now(),
) {
  const scores = new Map<
    string,
    {
      player: string
      runs: number
      points: number
      checks: number
      firsts: number
    }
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
      firsts: 0,
    }
    row.points += run.points
    row.runs++
    if (run.points === 25) row.checks++
    if (run.points === 10) row.firsts++
    scores.set(name, row)
  }
  return [...scores.values()].sort(
    (a, b) =>
      b.points - a.points ||
      b.checks - a.checks ||
      a.player.localeCompare(b.player),
  )
}

export type Metric = "points" | "firsts" | "checks" | "unique" | "stars" | "reproduced" | "firstRepeats"
const levels = [
  [0, "Observer"],
  [10, "Listener"],
  [25, "Operator"],
  [50, "Navigator"],
  [100, "Analyst"],
  [200, "Pathfinder"],
  [400, "Expedition Commander"],
  [800, "Principal Investigator"],
  [1600, "Vanguard"],
  [3200, "Pioneer"],
] as const

// Lifetime game progress is independent of the selected leaderboard filters.
// Only accepted radio submissions count. A window earns credit once per pilot.
export function pilotProgress(
  runs: (Contribution & { id: number })[],
  player: string,
) {
  const repeated = new Set(
    runs
      .filter((r) => r.player && r.player !== player && r.points === 25)
      .map((r) => r.id),
  )
  const own = runs
    .filter(
      (r) =>
        player &&
        r.player === player &&
        Number.isInteger(r.id) &&
        r.id >= 0 &&
        r.id < total &&
        (r.points === 10 || r.points === 25),
    )
    .sort((a, b) => a.at - b.at || a.id - b.id)
  const distinct = new Set<number>()
  const hosts = new Set<string>()
  const releases = new Set<string>()
  let points = 0,
    first: number | undefined,
    check: number | undefined,
    echoed: number | undefined,
    both: number | undefined,
    fifth: number | undefined,
    deep: number | undefined
  for (const r of own) {
    if (distinct.has(r.id)) continue
    distinct.add(r.id)
    points += r.points
    if (r.points === 10) {
      first ??= r.id
      if (repeated.has(r.id)) echoed ??= r.id
    } else check ??= r.id
    hosts.add(hostFor(r.id))
    releases.add(identity(r.id).campaign)
    if (releases.size === 2) both ??= r.id
    if (hosts.size === 5) fifth ??= r.id
    if (distinct.size === 25) deep = r.id
  }
  const next = levels.find(([threshold]) => threshold > points)
  const [, title] = levels[next ? levels.indexOf(next) - 1 : levels.length - 1]
  const patches = [
    { name: "First light", goal: "Make a first pass", id: first },
    {
      name: "Cross-check",
      goal: "Repeat another pilot’s flagged window",
      id: check,
    },
    {
      name: "Echo",
      goal: "Have another pilot repeat your first pass",
      id: echoed,
    },
    {
      name: "Two methods",
      goal: "Radio campaigns · " + releases.size + "/2",
      id: both,
    },
    {
      name: "Sky survey",
      goal: "Different stars · " + Math.min(hosts.size, 5) + "/5",
      id: fifth,
    },
    {
      name: "Deep field",
      goal: "Distinct windows · " + Math.min(distinct.size, 25) + "/25",
      id: deep,
    },
  ]
  return {
    title,
    points,
    next,
    patches,
    earned: patches.filter((p) => p.id !== undefined).length,
  }
}

export function rankContributions(
  runs: (Contribution & { id: number })[],
  days: number,
  teams: boolean,
  campaign: string,
  metric: Metric,
  now = Date.now(),
) {
  const range = scope(campaign || undefined)
  if (!range) return []
  // Find the earliest accepted check across the complete history. Otherwise
  // a later check could become "first" when a period or team filter changes.
  const originals = new Map(runs.filter(r => r.points === 10).map(r => [r.id, r]))
  const earliest = new Map<number, number>()
  for (const r of runs) {
    const original = originals.get(r.id)
    if (r.points !== 25 || !original || !r.player || r.player === original.player ||
        r.at < original.at) continue
    earliest.set(r.id, Math.min(earliest.get(r.id) ?? Infinity, r.at))
  }
  const scoped = runs.filter(
    (r) => contains(range, r.id) && (!days || r.at >= now - days * 86400000),
  )
  // A verified repeat can come from outside the first pilot's team. Match
  // before grouping so an unaffiliated checker also counts as a witness.
  const checks = new Map<number, Set<string>>()
  for (const r of scoped) {
    if (r.points !== 25) continue
    const pilots = checks.get(r.id) ?? new Set<string>()
    pilots.add(r.player)
    checks.set(r.id, pilots)
  }
  const evidence = new Map<
    string,
    { unique: Set<number>; reproduced: Set<number>; firstRepeats: Set<number>; selected: Set<number> }
  >()
  for (const r of scoped) {
    const key = teams ? r.team : r.player
    if (!key) continue
    const entry = evidence.get(key) ?? {
      unique: new Set<number>(),
      reproduced: new Set<number>(),
      firstRepeats: new Set<number>(),
      selected: new Set<number>(),
    }
    entry.unique.add(r.id)
    const witnesses = checks.get(r.id)
    const reproduced =
      r.points === 10 &&
      witnesses &&
      (witnesses.size > 1 || !witnesses.has(r.player))
    if (reproduced) entry.reproduced.add(r.id)
    const firstRepeat = r.points === 25 && earliest.get(r.id) === r.at &&
      r.player !== originals.get(r.id)?.player
    if (firstRepeat) entry.firstRepeats.add(r.id)
    if (
      metric === "points" ||
      metric === "unique" ||
      metric === "stars" ||
      (metric === "firsts" && r.points === 10) ||
      (metric === "checks" && r.points === 25) ||
      (metric === "firstRepeats" && firstRepeat) ||
      (metric === "reproduced" && reproduced)
    )
      entry.selected.add(r.id)
    evidence.set(key, entry)
  }
  const rows = standings(scoped, 0, teams, now)
    .map((row) => {
      const { unique, reproduced, firstRepeats, selected } = evidence.get(row.player)!
      // Count validated windows once per host even when several teammates
      // repeat the same observation. Keep all window IDs for inspection.
      const hosts = new Map<string, number>()
      for (const id of unique) {
        const host = hostFor(id)
        hosts.set(host, (hosts.get(host) ?? 0) + 1)
      }
      return {
        ...row,
        unique: unique.size,
        stars: hosts.size,
        hosts: [...hosts].sort(([a], [b]) => a.localeCompare(b)),
        reproduced: reproduced.size,
        firstRepeats: firstRepeats.size,
        windowIds: [...selected].sort((a, b) => a - b),
      }
    })
    .filter((row) => row[metric] > 0)
  // Secondary ordering makes pagination stable without breaking a tie.
  rows.sort(
    (a, b) =>
      b[metric] - a[metric] ||
      b.points - a.points ||
      a.player.localeCompare(b.player),
  )
  let rank = 0
  return rows.map((row, index) => {
    if (!index || rows[index - 1][metric] !== row[metric]) rank = index + 1
    return { ...row, rank }
  })
}
