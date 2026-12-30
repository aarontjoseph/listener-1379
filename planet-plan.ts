import { same } from "./replay.mjs"

const schema = "listener-planet-plan-1"
export const planLimit = 65536

// Source order comes from the catalog, never from the participant's log.
export function planetPlan(
  catalog: readonly string[],
  saved: readonly string[],
) {
  const selected = new Set(saved)
  const hosts = catalog.filter((host) => selected.has(host))
  if (!hosts.length) throw Error("No planet systems selected.")
  return { schema, hosts }
}

export function parsePlan(text: string, catalog: readonly string[]) {
  if (new TextEncoder().encode(text).length > planLimit)
    throw Error("Plan too large.")
  const input = JSON.parse(text)
  if (
    input?.schema !== schema ||
    Object.keys(input).length !== 2 ||
    !Array.isArray(input.hosts) ||
    input.hosts.length > catalog.length
  )
    throw Error("Invalid plan.")
  const { hosts } = planetPlan(catalog, input.hosts)
  if (
    hosts.length !== input.hosts.length ||
    hosts.some((h, i) => h !== input.hosts[i])
  )
    throw Error("Target list differs from this release.")
  return hosts
}

// Partition before skipping completed systems so different local histories
// never cause two pilots to take the same system.
export function assignment(
  hosts: readonly string[],
  size: number,
  part: number,
) {
  if (
    !Number.isInteger(size) ||
    !Number.isInteger(part) ||
    size < 1 ||
    size > hosts.length ||
    part < 1 ||
    part > size
  )
    throw Error("Invalid assignment.")
  return hosts.filter((_, i) => i % size === part - 1)
}

// Reports contain only catalog-derived measurements. The private log supplies
// the set of completed hosts, never a measurement, label or free-text field.
type Screen = (host: string) => readonly {
  planet: string
  radiusEarth: number | null
  estimatedRadius: boolean
  fluxEarth: number | null
  match: boolean
}[]

export function partReport(
  plan: readonly string[],
  size: number,
  part: number,
  completed: ReadonlySet<string>,
  screen: Screen,
) {
  const results = assignment(plan, size, part)
    .filter((host) => completed.has(host))
    .map((host) => ({ host, planets: screen(host) }))
  if (!results.length) throw Error("Empty part.")
  return {
    schema: "listener-planet-part-1",
    method: "catalog-screen-1",
    plan,
    size,
    part,
    results,
  }
}

export const reportLimit = 256 * 1024
export const criteria = {
  maxRadiusEarth: 1.8,
  minFluxEarth: 0.25,
  maxFluxEarth: 1.75,
  excludeLimits: true,
}

// A sensitivity check can only narrow the original matches. Keep the
// catalog method and its reproducible team reports independent of these cuts.
export const radiusCuts = [criteria.maxRadiusEarth, 1.5, 1.25, 1]
export const fluxCuts = [
  [criteria.minFluxEarth, criteria.maxFluxEarth],
  [0.5, 1.5],
  [0.75, 1.25],
] as const

export function compareCuts(
  catalog: readonly string[],
  hosts: readonly string[],
  screen: Screen,
  maxRadius: number,
  band: number,
  publishedOnly: boolean,
) {
  if (!radiusCuts.includes(maxRadius) || !Number.isInteger(band) || !fluxCuts[band])
    throw Error("Unknown planet screen.")
  const [minFlux, maxFlux] = fluxCuts[band]
  const matches = planetPlan(catalog, hosts).hosts.flatMap(host =>
    screen(host).filter(p => p.match).map(p => {
      const radius = p.radiusEarth !== null && p.radiusEarth > 0 && p.radiusEarth <= maxRadius
      const flux = p.fluxEarth !== null && p.fluxEarth >= minFlux && p.fluxEarth <= maxFlux
      const source = !publishedOnly || !p.estimatedRadius
      return {
        host, planet: p.planet, estimated: p.estimatedRadius, radius, flux, source,
        radiusEarth: p.radiusEarth, fluxEarth: p.fluxEarth,
        kept: radius && flux && source,
      }
    }),
  )
  const kept = matches.filter(p => p.kept)
  return {
    matches, kept,
    hosts: [...new Set(kept.map(p => p.host))],
  }
}

// The file describes completed targets only. Its host list can be reused
// as a plan after every field has been reproduced from this release.
export function planetRun(
  catalog: readonly string[],
  completed: readonly string[],
  screen: Screen,
) {
  const { hosts } = planetPlan(catalog, completed)
  return {
    schema: "listener-planet-run-1",
    method: "catalog-screen-1",
    criteria,
    results: hosts.map((host) => ({ host, planets: screen(host) })),
  }
}

export function parseSurvey(
  text: string,
  catalog: readonly string[],
  screen: Screen,
) {
  if (new TextEncoder().encode(text).length > reportLimit)
    throw Error("Survey too large.")
  const input = JSON.parse(text)
  if (input?.schema === schema)
    return { hosts: parsePlan(text, catalog), verified: false }
  if (
    input?.schema !== "listener-planet-run-1" ||
    !Array.isArray(input.results) ||
    input.results.length > catalog.length
  )
    throw Error("Invalid survey.")
  const hosts: string[] = input.results.map((row: { host: string }) => row.host)
  if (!same(planetRun(catalog, hosts, screen), input))
    throw Error("Catalog measurements differ.")
  return { hosts, verified: true }
}

export function combineReports(
  plan: readonly string[],
  size: number,
  files: readonly string[],
  screen: Screen,
) {
  if (!files.length || files.length > 512)
    throw Error("Invalid number of reports.")
  const checked = new Set<string>()
  let duplicates = 0,
    matches = 0,
    estimated = 0,
    bytes = 0
  for (const text of files) {
    const length = new TextEncoder().encode(text).length
    bytes += length
    if (length > reportLimit || bytes > 4 * 1024 * 1024)
      throw Error("Reports too large.")
    const input = JSON.parse(text)
    if (!Array.isArray(input?.results) || input.results.length > plan.length)
      throw Error("Invalid results.")
    const hosts = new Set<string>(
      input.results.map((row: { host: string }) => row.host),
    )
    const expected = partReport(plan, size, input.part, hosts, screen)
    if (!same(expected, input))
      throw Error("Unexpected assignment or measurement.")
    for (const { host, planets } of expected.results) {
      if (checked.has(host)) {
        duplicates++
        continue
      }
      checked.add(host)
      for (const planet of planets) {
        if (!planet.match) continue
        matches++
        if (planet.estimatedRadius) estimated++
      }
    }
  }
  // Derive coverage from unique validated hosts, never from file counts.
  const parts = Array.from({ length: size }, (_, index) => ({
    part: index + 1,
    completed: 0,
    remaining: [] as string[],
  }))
  plan.forEach((host, index) => {
    const row = parts[index % size]
    if (checked.has(host)) row.completed++
    else row.remaining.push(host)
  })
  return {
    checked,
    parts,
    estimated,
    duplicates,
    matches,
    remaining: plan.filter((host) => !checked.has(host)),
  }
}
