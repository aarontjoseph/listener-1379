import type { Scan, Comparison } from "./cadence.mjs"
import type { analyze } from "./science.mjs"
export function same(a: unknown, b: unknown): boolean
export function checkedPoints(
  receipt: unknown,
  measurement: Comparison | ReturnType<typeof analyze>,
): 10 | 25
export function checkedPower(
  samples: Float32Array,
  id: number,
): ReturnType<typeof analyze>
export function checkedCadence(scans: Scan[], id: number): Comparison
export function observationPath(id: number): string
export function verifyBytes(id: number, bytes: ArrayBuffer): Promise<string>
export function fetchWindow(
  id: number,
  signal?: AbortSignal,
): Promise<ArrayBuffer>
export const packetLimit: number
export function createPacket(
  record: unknown,
  bytes: ArrayBuffer,
  expectedId: number,
): Promise<{
  packet: string
  verified: Awaited<ReturnType<typeof replay>>
}>
export function replayPacket(text: string): ReturnType<typeof replay>
export function replayBatch(
  files: Array<Pick<File, "size" | "text">>,
  signal?: AbortSignal,
  progress?: (completed: number) => void,
): Promise<{
  schema: "listener-replay-audit-1"
  files: number
  rejected: number[]
  duplicates: number
  flaggedWindows: number
  windows: Awaited<ReturnType<typeof replay>>[]
}>
export function replay(
  record: unknown,
  bytes: ArrayBuffer,
  expectedId?: number,
): Promise<{
  window: number
  host: string
  method: string
  hits: number
  windowSha256: string
  key: string
}>
