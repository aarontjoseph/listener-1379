import type { Scan } from "./cadence.mjs"
export function bandWindows(id: number): number[]
export type Band = Array<{ id: number; scans: Scan[] }>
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
