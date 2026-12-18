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
