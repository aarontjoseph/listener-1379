export const gridIds: number[]
export type GridCheck = {
  version: string
  method: string
  sourceSha256: string
  window: number
  inputHashes: string[]
  channel: number
  frequencyMHz: number
  comparisons: {
    offset: number
    firstChannel: number
    score: number
    persistent: number
    qualifies: boolean
    neighbors: number[]
  }[]
}
export function gridCheck(
  id: number,
  previous: ArrayBuffer,
  current: ArrayBuffer,
): Promise<GridCheck>
export type Timing = {
  version: string
  method: string
  window: number
  duration: number
  starts: number
  channels: number[]
  trials: { channel: number; percent: number; trace: string }[]
}
export function summarizeTiming(reports: Timing[]): {
  percent: number
  positions: number
  always: number
  sometimes: number
  never: number
  recovered: number
  attempts: number
  counts: number[]
}[]
export type Calibration = {
  timing: Timing
  version: string
  method: string
  sourceSha256: string
  windowSha256: string
  window: number
  channels: number[]
  control: number[]
  intervalMethod: string
  intervalHits: {
    channel: number
    frequency: number
    first: number
    last: number
    bright: number
    trace: string
  }[]
  originalHits: {
    channel: number
    frequency: number
    score: number
    persistent: number
  }[]
  trials: {
    channel: number
    duration: number
    percent: number
    recovered: boolean
    interval: boolean | null
    strongest: boolean
  }[]
}
export function calibrate(bytes: ArrayBuffer, id: number): Promise<Calibration>
export function summarize(reports: Calibration[]): {
  duration: number
  percent: number
  attempts: number
  recovered: number
  strongest: number
  paired: number
  persistentFound: number
  intervalFound: number
  either: number
}[]
