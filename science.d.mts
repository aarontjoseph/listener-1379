export const source: string,
  sha: string,
  method: string,
  width: number,
  rows: number,
  count: number
export function mhz(channel: number): number
export function band(id: number): string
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
