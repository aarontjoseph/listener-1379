import type { Comparison } from "./cadence.mjs"
import type { analyze } from "./science.mjs"
export function registry(
  runs: readonly {
    id: number
    player: string
    points: number
    result: Comparison | ReturnType<typeof analyze>
  }[],
): { schema: "listener-registry-1"; results: unknown[] }
