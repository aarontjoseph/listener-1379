import type { Comparison } from "./cadence.mjs"
export const traceBytes: number
export function registryFlags(
  input: unknown,
): Map<number, ReturnType<typeof prepareRegistry>[number]["matches"]>
export function mergeRegistries(inputs: unknown[]): {
  packet: ReturnType<typeof registry>
  overlaps: number
  files: number
}
export function tracePacket(
  id: number,
  channel: number,
  trace: ReturnType<typeof import("./science.mjs").channelTrace>,
): object
export function verifyTrace(
  packet: unknown,
  buffer: ArrayBuffer,
): Promise<{
  window: number
  channel: number
  verifiedRows: number
  brightRows: number
}>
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
