export type Calibration = {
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
