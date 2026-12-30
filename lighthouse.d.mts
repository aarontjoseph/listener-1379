import type { pulseOmissions } from "./methods"
export type PulseWindow = {
  id: number
  values: number[]
  gpuVerified: boolean
  omissions: ReturnType<typeof pulseOmissions>
}
export const pulseReportLimit: number
export const pulseBatchLimit: number
export type PulseSummary = {
  reports: number
  windows: number[]
  duplicates: number
  events: { sample: number; windows: number[] }[]
  shared: number
  sharedOnlyAfterMerge: number[]
}
export function previewPulses(texts: string[]): { numbers: number[]; duplicates: number }
export function reproducePulseBatch(
  texts: string[],
  read: (id: number) => Promise<ArrayBuffer>,
  signal?: AbortSignal,
): Promise<{ windows: PulseWindow[]; summary: PulseSummary }>
export function pulseReport(windows: PulseWindow[]): unknown
export function readPulseReport(text: string): { windows: { window: number }[] }
export function reproducePulses(
  text: string,
  read: (id: number) => Promise<ArrayBuffer>,
  signal?: AbortSignal,
): Promise<PulseWindow[]>
