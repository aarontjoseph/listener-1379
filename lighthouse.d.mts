import type { pulseOmissions } from "./methods"
export type PulseWindow = {
  id: number
  values: number[]
  gpuVerified: boolean
  omissions: ReturnType<typeof pulseOmissions>
}
export const pulseReportLimit: number
export function pulseReport(windows: PulseWindow[]): unknown
export function readPulseReport(text: string): { windows: { window: number }[] }
export function reproducePulses(
  text: string,
  read: (id: number) => Promise<ArrayBuffer>,
  signal?: AbortSignal,
): Promise<PulseWindow[]>
