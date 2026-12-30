import type { screenInfrared, infraredSensitivity } from "./methods"
type Screen = ReturnType<typeof screenInfrared>
export const infraredLimit: number
export function infraredExport<T extends Screen | ReturnType<typeof infraredSensitivity>>(
  data: T, local: boolean,
): T & { input: string }
export function checkInfrared(text: string, batch: Screen | null): {
  method: string
  accepted: number
}
