export const benchmark: string
export const maxBytes: number
export function score(prediction: unknown): {
  benchmark: string
  method: string
  synthetic: {
    recovered: number
    planted: number
    extra: number
    nonTargets: number
  }
  results: {
    name: string
    offsets: number[]
    missed?: number[]
    extra?: number[]
    groundTruth?: string
  }[]
}
