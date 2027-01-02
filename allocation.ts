export type Allowance = { daily: number; percent: number }
export type Approval = {
  provider: string
  day: string
  limit: number
  revision?: string
  expired?: () => boolean
  sessionExpiresAt?: number
  runRemaining?: number
  // Private to one run. Shared daily totals can include other tabs.
  runUsage?: { held: number; tokens: number }
}

// Browser timers may pause during sleep. Check wall time on return too,
// and re-arm if the system clock was corrected while the timer ran.
export function watchSessionExpiry(expiresAt: number, expire: () => void) {
  let timer: number
  function stop() {
    window.clearTimeout(timer)
    window.removeEventListener("focus", check)
    document.removeEventListener("visibilitychange", check)
  }
  function check() {
    window.clearTimeout(timer)
    const remaining = expiresAt - Date.now()
    if (remaining > 0) {
      timer = window.setTimeout(check, Math.min(remaining, 2147483647))
      return
    }
    stop()
    expire()
  }
  window.addEventListener("focus", check)
  document.addEventListener("visibilitychange", check)
  check()
  return stop
}

export const dayKey = (date = new Date()) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()].join("-")

// The result lock can be queued before withAllocation starts watching the
// provider. Stop waiting on either lock as soon as that approval ends.
export async function reviewLock<T>(
  key: string, approval: Approval, parent: AbortSignal, run: () => Promise<T>,
): Promise<T> {
  const expired = new AbortController()
  const signal = AbortSignal.any([parent, expired.signal])
  const session = approval.provider === "ChatGPT" ? approval.sessionExpiresAt : undefined
  let timer: number | undefined
  function check() {
    const now = new Date()
    if (dayKey(now) !== approval.day)
      expired.abort(Error("New day. Enable reviews again."))
    else if (session !== undefined && !(session > Date.now()))
      expired.abort(Error("ChatGPT session expired. Sign in again to enable reviews."))
    else if (!currentBudget(approval))
      expired.abort(Error("Review approval ended. No tokens reserved for this review."))
    else if (typeof window !== "undefined") {
      window.clearTimeout(timer)
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      timer = window.setTimeout(check,
        Math.min(midnight.getTime(), session ?? Infinity) - now.getTime())
    }
  }
  function stop() {
    if (typeof window === "undefined") return
    window.clearTimeout(timer)
    window.removeEventListener("focus", check)
    window.removeEventListener("pageshow", check)
    window.removeEventListener("storage", check)
    window.removeEventListener("listener-budget", check)
    document.removeEventListener("visibilitychange", check)
  }
  if (typeof window !== "undefined") {
    window.addEventListener("focus", check)
    window.addEventListener("pageshow", check)
    window.addEventListener("storage", check)
    window.addEventListener("listener-budget", check)
    document.addEventListener("visibilitychange", check)
  }
  try {
    check()
    signal.throwIfAborted()
    return await navigator.locks.request(key, { signal }, () => {
      // The lock can be granted before a sibling tab's storage event arrives.
      check()
      stop()
      signal.throwIfAborted()
      return run()
    })
  } finally {
    stop()
  }
}
export function validPreference({ daily, percent }: Allowance) {
  return (
    Number.isSafeInteger(daily) &&
    daily >= 0 &&
    daily <= 1_000_000_000 &&
    Number.isInteger(percent) &&
    percent >= 1 &&
    percent <= 100
  )
}
export function allocation(setting: Allowance) {
  return validPreference(setting)
    ? Math.floor((setting.daily * setting.percent) / 100)
    : 0
}
// Invert the whole-token allocation, including usage above a reduced cap.
// This is only an estimate. It never writes preferences or grants consent.
export function dailyRequirement(provider: string, reserve: number) {
  const setting = preference(provider)
  const record = ledger(provider)
  if (budgetUnsaved(provider) || record.invalid || !validPreference(setting) ||
      !Number.isSafeInteger(reserve) || reserve <= 0) return null
  const required = record.used + record.held + reserve
  if (!Number.isSafeInteger(required)) return null
  const { percent } = setting
  const total = required <= 1_000_000_000
    ? Math.ceil(required * 100 / percent) : Infinity
  return {
    percent,
    gap: Math.max(0, required - allocation(setting)),
    total: validPreference({ daily: total, percent }) ? total : null,
  }
}
export const preferenceKey = (provider: string) => "allocation:" + provider
export const ledgerKey = (provider: string) => "ledger:" + provider
// A failed reduction must not silently fall back to an older, larger budget.
const unsaved = new Set<string>()
export function budgetUnsaved(provider: string) {
  return unsaved.has(provider)
}
export function savePreference(provider: string, next: Allowance) {
  persistPreference(provider, next)
}
// Rotate only the consent revision. Read the current setting here rather
// than reusing a possibly stale form value from a background tab.
export function stopProviderReviews(provider: string) {
  return persistPreference(provider)
}
export const reviewProviders = ["ChatGPT", "Ollama", "OpenAI", "OpenRouter"] as const

// Check every provider at click time. An unreadable setting must not hide
// a failed stop or prevent stopping reviews under the remaining providers.
export function stopAllProviderReviews() {
  return reviewProviders.filter(provider => {
    try {
      if (budgetUnsaved(provider)) return true
      const raw = localStorage.getItem(preferenceKey(provider))
      if (raw === null) return false
      const saved = JSON.parse(raw)
      if (!saved || !validPreference(saved)) return true
      return allocation(saved) > 0 && !stopProviderReviews(provider)
    } catch {
      return true
    }
  })
}
function persistPreference(provider: string, edit?: Allowance) {
  const key = preferenceKey(provider)
  try {
    const previous = preference(provider)
    if (!edit && !allocation(previous)) return false
    const next = edit ?? previous
    if (
      edit &&
      !unsaved.has(provider) &&
      previous.daily === next.daily &&
      previous.percent === next.percent &&
      allocation(next)
    )
      return true
    localStorage.setItem(
      key,
      JSON.stringify({
        daily: next.daily,
        percent: next.percent,
        revision: crypto.randomUUID(),
      }),
    )
    unsaved.delete(provider)
  } catch {
    unsaved.add(provider)
    // Removing a stale grant can still succeed when writes exceed quota.
    try {
      localStorage.removeItem(key)
    } catch {
      // Storage may be completely blocked. Keep this tab disarmed.
    }
  }
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event("listener-budget"))
  return !unsaved.has(provider)
}
export function preference(
  provider: string,
): Allowance & { revision?: string } {
  if (unsaved.has(provider)) return { daily: 0, percent: 20 }
  try {
    const saved = JSON.parse(
      localStorage.getItem(preferenceKey(provider)) || "null",
    )
    // A valid share can round down to zero while editing the daily total.
    // Preserve it across tabs without granting a single token.
    if (saved && validPreference(saved)) return saved
  } catch {
    // An unreadable preference grants no allowance.
  }
  return { daily: 0, percent: 20 }
}
export function approve(provider: string): Approval {
  const setting = preference(provider)
  return {
    provider,
    day: dayKey(),
    limit: allocation(setting),
    revision: setting.revision,
  }
}
function currentBudget(approval: Approval) {
  const setting = preference(approval.provider)
  return setting.revision === approval.revision ? allocation(setting) : 0
}
function calendarDay(value: string) {
  if (typeof value !== "string" || !/^\d{4}-\d{1,2}-\d{1,2}$/.test(value))
    throw Error()
  const [year, month, date] = value.split("-").map(Number)
  const stamp = new Date(Date.UTC(year, month - 1, date))
  if (
    stamp.getUTCFullYear() !== year ||
    stamp.getUTCMonth() !== month - 1 ||
    stamp.getUTCDate() !== date
  )
    throw Error()
  return stamp.getTime()
}
export function ledger(provider: string, day = dayKey()) {
  const empty = { day, used: 0, held: 0, invalid: false }
  try {
    const raw = localStorage.getItem(ledgerKey(provider))
    if (raw == null) return empty
    const record = JSON.parse(raw)
    const recorded = calendarDay(record?.day)
    const requested = calendarDay(day)
    if (recorded > requested) throw Error()
    for (const n of [record.used, record.held])
      if (!Number.isSafeInteger(n) || n < 0) throw Error()
    return recorded < requested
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
    Math.min(approval.limit, currentBudget(approval)) -
      record.used -
      record.held,
  )
}
// A smaller maximum must select the same leading targets as the preview.
// Never skip an expensive observation to substitute a cheaper one.
export function fittingReviews(
  plan: readonly { reserve: number }[],
  remaining: number,
  batchLimit: number,
) {
  let left = Math.min(remaining, batchLimit === 0 ? remaining : batchLimit)
  if (!Number.isSafeInteger(left)) return 0
  let count = 0
  for (const { reserve } of plan) {
    if (!Number.isSafeInteger(reserve) || reserve <= 0 || reserve > left) break
    left -= reserve
    count++
  }
  return count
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
// Only add complete, non-overlapping counters from a single provider receipt.
// Cached and reasoning tokens are breakdowns, never additional line items.
export function receiptTokens(usage: unknown): number | undefined {
  if (!usage || typeof usage !== "object" || Array.isArray(usage)) return
  const fields = usage as Record<string, unknown>
  if (Object.hasOwn(fields, "total_tokens"))
    return reportedTokens(fields.total_tokens) ? fields.total_tokens : undefined
  let total: number | undefined
  for (const [input, output] of [
    ["input_tokens", "output_tokens"],
    ["prompt_tokens", "completion_tokens"],
  ]) {
    if (!Object.hasOwn(fields, input) && !Object.hasOwn(fields, output))
      continue
    const a = fields[input],
      b = fields[output]
    if (!(a === 0 || reportedTokens(a)) || !(b === 0 || reportedTokens(b)))
      return
    const sum = a + b
    if (!reportedTokens(sum) || (total !== undefined && total !== sum)) return
    total = sum
  }
  return total
}
export class RunBudgetError extends Error {}
export class IncompleteReview extends Error {
  readonly tokens?: number
  constructor(tokens?: number, status?: number) {
    super(
      (status ? "Provider returned " + status + ". " : "") +
        (tokens
          ? "No complete review. Provider reported " +
            tokens.toLocaleString() +
            " tokens used."
          : "No complete review. Provider usage unknown."),
    )
    this.tokens = tokens
  }
}
// A successful HTTP response may still contain truncated text or a refusal.
// Keep the usage receipt, never an unfinished suggestion or provider error.
export function completedReview(
  data: {
    choices?: {
      finish_reason?: unknown
      message?: { content?: unknown; refusal?: unknown }
    }[]
    usage?: unknown
    error?: unknown
  } | null,
) {
  const choice = Array.isArray(data?.choices) ? data.choices[0] : undefined
  const ai = choice?.message?.content
  const tokens = receiptTokens(data?.usage)
  if (
    data?.error ||
    choice?.message?.refusal ||
    (choice?.finish_reason !== undefined && choice.finish_reason !== "stop") ||
    typeof ai !== "string" ||
    !ai.trim()
  )
    throw new IncompleteReview(tokens)
  return { ai, tokens }
}
export class ChatReviewError extends Error {
  readonly reviewRetryAt?: number
  readonly status: number
  readonly notSent: boolean
  readonly tokens?: number
  constructor(
    message: string,
    status: number,
    notSent: boolean,
    tokens?: number,
    reviewRetryAt?: number,
  ) {
    super(message)
    this.status = status
    this.notSent = notSent
    this.reviewRetryAt = reviewRetryAt
    this.tokens = tokens
  }
}
export async function chatFailure(response: Response): Promise<never> {
  const result = await response.json().catch(() => null)
  const tokens = reportedTokens(result?.tokens) ? result.tokens : undefined
  throw new ChatReviewError(
    typeof result?.error === "string"
      ? result.error
      : "ChatGPT review unavailable.",
    response.status,
    !tokens &&
      result?.notSent === true &&
      [400, 401, 409, 429].includes(response.status),
    tokens,
    response.status === 429 ? result?.reviewRetryAt : undefined,
  )
}
// A failed HTTP response can still include a usage receipt. Never treat
// its choices as a review or surface provider text and JSON parse errors.
export async function readProviderReview(response: Response, chat = false) {
  if (chat && !response.ok) return chatFailure(response)
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    throw new IncompleteReview(receiptTokens(data?.usage), response.status)
  }
  return completedReview(
    chat
      ? {
          error: data?.error,
          choices: [{ message: { content: data?.ai } }],
          usage: { total_tokens: data?.tokens },
        }
      : data,
  )
}
export async function withAllocation<T extends { tokens?: number }>(
  approval: Approval,
  prompt: string,
  parent: AbortSignal,
  send: (signal: AbortSignal) => Promise<T>,
) {
  const changed = new AbortController()
  const signal = AbortSignal.any([parent, changed.signal])
  const check = () => {
    if (!currentBudget(approval))
      changed.abort(
        Error("Review approval ended. Check the allocation and opt in again."),
      )
  }
  if (typeof window !== "undefined") {
    window.addEventListener("storage", check)
    window.addEventListener("listener-budget", check)
  }
  try {
    return await dispatch(approval, prompt, signal, send)
  } finally {
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", check)
      window.removeEventListener("listener-budget", check)
    }
  }
}
async function dispatch<T extends { tokens?: number }>(
  approval: Approval,
  prompt: string,
  signal: AbortSignal,
  send: (signal: AbortSignal) => Promise<T>,
) {
  const { provider, day } = approval
  const key = ledgerKey(provider)
  if (!navigator.locks)
    throw Error("Budget tracking needs a secure browser with Web Locks.")
  return reviewLock(key, approval, signal, async () => {
    signal.throwIfAborted()
    // Another tab may have held the lock past the end of a timed scan.
    if (approval.expired?.()) throw Error("Scan time limit reached.")
    if (provider === "ChatGPT" && approval.sessionExpiresAt !== undefined &&
        !(approval.sessionExpiresAt > Date.now()))
      throw Error("ChatGPT session expired. Sign in again to enable reviews.")
    const reserve = reserveSize(provider, prompt)
    if (day !== dayKey()) throw Error("New day. Enable reviews again.")
    if (
      approval.runRemaining !== undefined &&
      (!Number.isSafeInteger(approval.runRemaining) ||
        approval.runRemaining < reserve)
    )
      throw new RunBudgetError(
        "Next review needs a reserve of " +
          reserve.toLocaleString() +
          " tokens.",
      )
    if (available(approval) < reserve)
      throw Error(
        "This review needs a reserve of " +
          reserve.toLocaleString() +
          " tokens. Check today's allocation.",
      )
    const record = ledger(provider)
    function write(next: typeof record, reserving = false) {
      // Allow the final receipt to grow from one digit to any safe integer
      // even if another tab fills the remaining quota while the model runs.
      const { day, used, held } = next
      const value = JSON.stringify({ day, used, held })
      try {
        const extra = reserving
          ? String(Number.MAX_SAFE_INTEGER).length - String(used).length
          : 0
        localStorage.setItem(key, value.padEnd(value.length + extra))
      } catch {
        if (reserving)
          throw Error(
            "Cannot save the token reserve. No request sent. Check browser storage.",
          )
        // A provider may have exceeded its reserve. Revoke existing grants
        // before another tab can acquire the ledger lock with stale usage.
        savePreference(provider, {
          daily: 0,
          percent: preference(provider).percent,
        })
        throw Error(
          "Could not save the token receipt. " +
            (used > record.used
              ? "Provider reported " +
                (used - record.used).toLocaleString() +
                " tokens. "
              : "") +
            "Check browser storage, other tabs and provider usage before setting a new budget.",
        )
      }
      // Report the change from this request's baseline, before notifying
      // the UI. A receipt replaces its own hold, including on a refusal.
      if (approval.runUsage) {
        approval.runUsage.held += held - record.held - previousHold
        previousHold = held - record.held
        approval.runUsage.tokens += used - record.used
      }
      // Storage events only reach other tabs. The survey and evidence
      // controls in this tab also share the same allowance.
      if (typeof window !== "undefined")
        window.dispatchEvent(new Event("listener-budget"))
    }
    let previousHold = 0
    // An interrupted request may still be charged. Keep its reserve on disk.
    write({ ...record, held: record.held + reserve }, true)
    if (signal.aborted) {
      write(record)
      signal.throwIfAborted()
    }
    let result: T
    try {
      result = await send(signal)
    } catch (error) {
      // A terminal response can report usage even without a usable review.
      if (error instanceof IncompleteReview && reportedTokens(error.tokens)) {
        write({ ...record, used: record.used + error.tokens })
      } else if (provider === "ChatGPT" && error instanceof ChatReviewError) {
        if (error.notSent) write(record)
        else if (reportedTokens(error.tokens))
          write({ ...record, used: record.used + error.tokens })
      }
      throw error
    }
    if (reportedTokens(result.tokens))
      write({ ...record, used: record.used + Number(result.tokens) })
    return result
  })
}
