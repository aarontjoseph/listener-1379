export const source: string,
  sha: string,
  method: string,
  width: number,
  rows: number,
  count: number
export function mhz(channel: number): number
export function band(id: number): string
export function channelProfile(samples: Float32Array): {
  score: number
  persistent: number
  qualifies: boolean
}[]
export function analyze(
  samples: Float32Array,
  id: number,
): {
  method: string
  channel: number
  frequency: number
  score: number
  persistent: number
  hits: number
}
export function stability(data: Float32Array, channel: number): number[]
export function channelTrace(
  data: Float32Array,
  id: number,
  channel: number,
): {
  row: number
  power: number
  baseline: number
  ratio: number
  bright: boolean
}[]
export function peakTiming(
  data: Float32Array,
  channel: number,
): {
  thirds: number[]
  runs: number
  longest: number
  startRow: number | null
  onGrid: boolean
}
export function describeTiming(timing: ReturnType<typeof peakTiming>): string
export function timingContext(timing: ReturnType<typeof peakTiming>): {
  aboveThresholdByThird: number[]
  archiveGrid?: string
  peakIntervals: {
    threshold: string
    runs: number
    longestSamples: number
    firstLongestStartRowZeroBased: number | null
  }
}
export function crossings(
  data: Float32Array,
  id: number,
): {
  result: ReturnType<typeof analyze>
  channels: number[]
  details: {
    channel: number
    frequency: number
    score: number
    persistent: number
  }[]
}
