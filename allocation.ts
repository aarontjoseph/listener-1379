export type Allowance = { daily: number; percent: number }
export type Approval = {
  provider: string
  day: string
  limit: number
  expired?: () => boolean
}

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
  try {
    const saved = JSON.parse(
      localStorage.getItem(preferenceKey(provider)) || "null",
    )
    if (saved && allocation(saved)) return saved
  } catch {
    // An unreadable preference grants no allowance.
  }
  return { daily: 0, percent: 20 }
}
export function ledger(provider: string, day = dayKey()) {
  const empty = { day, used: 0, held: 0, invalid: false }
  try {
    const raw = localStorage.getItem(ledgerKey(provider))
    if (raw == null) return empty
    const record = JSON.parse(raw)
    if (
      typeof record?.day !== "string" ||
      !/^\d{4}-\d{1,2}-\d{1,2}$/.test(record.day)
    )
      throw Error()
    for (const n of [record.used, record.held])
      if (!Number.isSafeInteger(n) || n < 0) throw Error()
    return record.day !== day
      ? empty
      : { ...empty, used: Number(record.used), held: Number(record.held) }
  } catch {
    return { ...empty, invalid: true }
  }
}
export function available(approval: Approval) {
  if (approval.day !== dayKey()) return 0
  const record = ledger(approval.provider)
  if (record.invalid) return 0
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
export function reportedTokens(tokens: unknown): tokens is number {
  return (
    typeof tokens === "number" && Number.isSafeInteger(tokens) && tokens > 0
  )
}
class LocalRejection extends Error {}
export async function chatFailure(response: Response): Promise<never> {
  const result = await response.json()
  if (result.notSent === true && [400, 401, 409].includes(response.status))
    throw new LocalRejection(result.error)
  throw Error(result.error || "ChatGPT review unavailable.")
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
    // Another tab may have held the lock past the end of a timed scan.
    if (approval.expired?.()) throw Error("Scan time limit reached.")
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
    let result: T
    try {
      result = await send()
    } catch (error) {
      // Only a definite loopback refusal before dispatch can undo this hold.
      if (provider === "ChatGPT" && error instanceof LocalRejection)
        localStorage.setItem(key, JSON.stringify(record))
      throw error
    }
    if (reportedTokens(result.tokens))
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
