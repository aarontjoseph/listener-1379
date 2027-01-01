import type { Scan } from "./cadence.mjs"
export function bandWindows(id: number): number[]
export const archiveReportLimit: number
export function checkArchive(text: string, reports: ReturnType<typeof interferenceReport>[]): string
export type Band = Array<{ id: number; scans: Scan[] }>
export function recoveryReport(band: Band): {
  method: "cadence-ideal-repeat-1"
  lowMHz: number
  highMHz: number
  source: string
  limitations: string
  windows: Array<{
    window: number
    sha256: string
    host: string
    input: number
    observedRepeats: number
    observedRetained: number
    idealVetoed: number
    idealRetained: number
    contaminatedRetained: number
  }>
}
export function interferenceReport(
  id: number,
  band: Band,
): {
  window: number
  host: string
  limitations: string
  comparisonDirections: number
  candidates: Array<{
    frequencyMHz: number
    nearbyMedian: number
    nearby: Array<{ offsetHz: number; directions: number }>
    sensitivity: Array<{
      toleranceHz: number
      any: number
      target: number
      control: number
    }>
    matches: Array<{
      host: string
      role: string
      pointing: number
      window: number
      nearest: { deltaHz: number }
    }>
  }>
}
