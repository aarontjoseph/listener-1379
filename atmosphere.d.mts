import type { Band, spectralChecks } from "./methods"
export const atmosphereLimit: number
export function atmosphereReport(): {
  samples: Band[]
  medianContrastPpm: number
  checks: ReturnType<typeof spectralChecks>
}
export function reproduceAtmosphere(text: string): {
  samples: number
  omissions: number
  bands: { widthNm: number; contrastPpm: number; errorPpm: number }[]
}
