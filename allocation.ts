export type Allowance = { daily: number; percent: number }
export type Approval = { provider: string; day: string; limit: number }

export const dayKey = (date = new Date()) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()].join("-")
export function allocation({ daily, percent }: Allowance) {
  return Number.isSafeInteger(daily) &&
    daily > 0 &&
    daily <= 1_000_000_000 &&
    Number.isInteger(percent) &&
    percent >= 1 &&
    percent <= 100
    ? Math.floor((daily * percent) / 100)
    : 0
}
export const preferenceKey = (provider: string) => "allocation:" + provider
export const ledgerKey = (provider: string) => "ledger:" + provider
export function preference(provider: string): Allowance {
  const saved = JSON.parse(
    localStorage.getItem(preferenceKey(provider)) || "null",
  )
  return saved && allocation(saved) ? saved : { daily: 0, percent: 20 }
}
export function ledger(provider: string, day = dayKey()) {
  const record = JSON.parse(localStorage.getItem(ledgerKey(provider)) || "null")
  if (!record || record.day !== day) return { day, used: 0, held: 0 }
  for (const n of [record.used, record.held])
    if (!Number.isSafeInteger(n) || n < 0)
      throw Error("Invalid usage record. Reviews paused.")
  return { day, used: Number(record.used), held: Number(record.held) }
}
export function available(approval: Approval) {
  if (approval.day !== dayKey()) return 0
  const record = ledger(approval.provider)
  return Math.max(
    0,
    Math.min(approval.limit, allocation(preference(approval.provider))) -
      record.used -
      record.held,
  )
}
export function reserveSize(provider: string, prompt: string) {
  // Allow for message framing. The plan API doesn't accept an output cap.
  return (
    new TextEncoder().encode(prompt).length +
    128 +
    (provider === "ChatGPT" ? 2048 : 400)
  )
}
export async function withAllocation<T extends { tokens?: number }>(
  approval: Approval,
  prompt: string,
  signal: AbortSignal,
  send: () => Promise<T>,
) {
  const { provider, day } = approval
  const key = ledgerKey(provider)
  if (!navigator.locks)
    throw Error("Budget tracking needs a secure browser with Web Locks.")
  return navigator.locks.request(key, { signal }, async () => {
    signal.throwIfAborted()
    const reserve = reserveSize(provider, prompt)
    if (day !== dayKey()) throw Error("New day. Enable reviews again.")
    if (available(approval) < reserve)
      throw Error(
        "This review needs a reserve of " +
          reserve.toLocaleString() +
          " tokens. Check today's allocation.",
      )
    const record = ledger(provider)
    // An interrupted request may still be charged. Keep its reserve on disk.
    localStorage.setItem(
      key,
      JSON.stringify({ ...record, held: record.held + reserve }),
    )
    const result = await send()
    if (Number.isSafeInteger(result.tokens) && Number(result.tokens) > 0)
      localStorage.setItem(
        key,
        JSON.stringify({
          ...record,
          used: record.used + Number(result.tokens),
        }),
      )
    return result
  })
}
