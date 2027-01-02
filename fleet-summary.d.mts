export function fleetReport(streams: Iterable<string>): {
  schema: "listener-fleet-summary-1"
  source: string
  streams: Record<"finished" | "drained" | "failed" | "cancelled" | "incomplete", number>
  uniqueWindows: number
  firstPassWindows: number
  repeatedWindows: number
  flaggedWindows: number
  flagsWithoutLoggedRepeat: { window: number; host: string; hits: number }[]
}
export function inspectFleet(streams: Iterable<string>, runs: readonly {
  id: number; points: number; result: { hits: number }
}[]): {
  summary: ReturnType<typeof fleetReport>
  issues: { window: number; host: string; reason: string }[]
}
