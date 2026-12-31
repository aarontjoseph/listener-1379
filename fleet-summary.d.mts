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
