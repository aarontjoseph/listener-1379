import { checkedPoints } from "./replay.mjs"
import { contains, scope } from "./campaigns.mjs"
import { hostFor } from "./cadence.mjs"

type Api = (action: string, body?: unknown) => Promise<any>
type Lease = { player: string; probe: string; id: number; expires: number }
type Measurement = Parameters<typeof checkedPoints>[1]

export class RequestRefused extends Error {}

// The public tag identifies just this launch, even when three identical
// spacecraft leave for the same system in one frame. It is not a credential.
export const probeLabel = (probe: string) =>
  probe.replace(/ #[a-f0-9]{12}$/, "")

export async function claimWindow(
  api: Api,
  player: string,
  name: string,
  request:
    | { id: number; verify?: true }
    | { firstRepeatId: number; verify: true }
    | { host: string; campaign?: string; next?: boolean; verify?: boolean },
): Promise<Lease | null> {
  if (!player) throw Error("Missing pilot. Reconnect to the network.")
  const tag = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("")
  const probe = name + " #" + tag
  let reply
  try {
    reply = await api("claim", { ...request, probe, expectedPlayer: player })
  } catch (error) {
    if (error instanceof RequestRefused) throw error
    // An interrupted claim might already occupy a probe slot. Never send
    // a replacement or borrow a sibling's lease when the outcome is unclear.
    const state = await api("state")
    if (state.player !== player) throw Error("Pilot changed during launch.")
    const found = state.active.filter(
      (row: Lease) => row.player === player && row.probe === probe,
    )
    if (found.length !== 1)
      throw Error(
        "Could not confirm the reservation. Check active probes in Network.",
      )
    reply = found[0]
  }
  if (reply?.id === null && "next" in request && request.next) return null
  const range = scope("campaign" in request ? request.campaign : undefined)
  if (
    !range ||
    reply?.player !== player ||
    !Number.isSafeInteger(reply.expires) ||
    !contains(range, reply.id) ||
    ("id" in request
      ? reply.id !== request.id
      : "firstRepeatId" in request
        ? reply.id !== request.firstRepeatId
      : hostFor(reply.id) !== request.host)
  )
    throw Error("Reservation does not match this pilot, campaign or target.")
  return { player, probe, id: reply.id, expires: reply.expires }
}

// A lost HTTP reply can hide a committed submission. Never claim a second
// window to recover it. Only the original live lease permits one more send.
export async function submitMeasurement(
  api: Api,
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
