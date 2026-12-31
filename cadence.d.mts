export type Scan = {
  file: string
  target: string
  mjd: number
  ra: string
  dec: string
  host?: string
  hash: string
  hits: number[][]
}
export type Comparison = {
  method: "cadence-1"
  host: string
  input: number
  recurring: number
  vetoed: number
  hits: number
  frequency: number | null
  drift: number | null
  snr: number | null
}
export const archive: string, targets: string[], total: number
export function hostFor(id: number): string
export function radioPlan(hosts: Iterable<string>): { schema: string; hosts: string[] }
export function parseRadioPlan(text: string): Set<string>
export function fleetFlags(packet: unknown): Map<number, number>
export function nextPrimary(
  occupied: ReadonlySet<number> | ReadonlyMap<number, unknown>,
  host?: string,
  range?: { start: number; end: number },
  allowed?: ReadonlySet<string>,
): number | undefined
export function windowLabel(id: number): string
export function rangeFor(id: number): number
export function compare(
  scans: Scan[],
  id: number,
  retained?: number[][],
): Comparison
export function describe(id: number, result: Comparison): string
type Hit = { hz: number; drift: number; snr: number; qualifies: boolean }
export function tracks(
  scans: Scan[],
  id: number,
): Array<{
  freq: number
  drift: number
  snr: number
  inconsistent: boolean
  residuals: {
    listed: number
    reversed: number
    stationary: number
    ambiguous: boolean
  } | null
  offsets: Array<{
    matches: number
    expected: number
    nearest: Hit | undefined
    neighbors: Hit[]
  }>
}>
