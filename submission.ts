import { checkedPoints } from "./replay.mjs"

type Lease = { player: string; probe: string; id: number; expires: number }
type Measurement = Parameters<typeof checkedPoints>[1]

export class RequestRefused extends Error {}

// A lost HTTP reply can hide a committed submission. Never claim a second
// window to recover it. Only the original live lease permits one more send.
export async function submitMeasurement(
  api: (action: string, body?: unknown) => Promise<any>,
  lease: Lease,
  result: Measurement,
) {
  const { player, probe, id, expires } = lease
  if (!player || !Number.isSafeInteger(expires) || !Number.isInteger(id))
    throw Error("Missing radio reservation.")
  const matches = (row: Lease) =>
    row.player === player && row.id === id && row.probe === probe
  for (let attempt = 0; ; attempt++) {
    let receipt
    try {
      receipt = await api("submit", { id, probe, expires, result })
    } catch (error) {
      if (error instanceof RequestRefused) throw error
      const state = await api("state")
      if (state.player !== player)
        throw Error("Pilot changed during submission.")
      receipt = state.runs.find(matches)
      if (!receipt) {
        if (
          attempt ||
          !state.active.some(
            (row: Lease) => matches(row) && row.expires === expires,
          )
        )
          throw error
        continue
      }
    }
    return checkedPoints(receipt, result)
  }
}
