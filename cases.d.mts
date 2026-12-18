type Event = {
  window: number
  sha256: string
  at: string
  decision: number
  stage: string
}
export function caseIndex(events: unknown): Map<number, Event[]>
export function reviewSheet(id: number, verifiedHash: string): string
export function replayWorksheet(text: string): Promise<string>
import type { replayBatch } from "./replay.mjs"
export function reviewBatch(...args: Parameters<typeof replayBatch>): Promise<{
  audit: Awaited<ReturnType<typeof replayBatch>>
  markdown: string
}>
