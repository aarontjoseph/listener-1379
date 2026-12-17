import type { Comparison } from "./cadence.mjs"
import type { analyze } from "./science.mjs"
export function prepareRegistry(input: unknown): {
  id: number
  power: boolean
  matches(actual: Comparison | ReturnType<typeof analyze>): boolean
}[]
export function registry(
  runs: readonly {
    id: number
    player: string
    points: number
    result: Comparison | ReturnType<typeof analyze>
  }[],
): { schema: "listener-registry-1"; results: unknown[] }
