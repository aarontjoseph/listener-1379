import { useEffect, useState } from "react"
import {
  allocation,
  budgetUnsaved,
  savePreference,
  dayKey,
  ledger,
  ledgerKey,
  preference,
  preferenceKey,
  validPreference,
  watchSessionExpiry,
} from "./allocation"

export function useRetryUntil(retryAt?: number) {
  const [, refresh] = useState(0)
  const until = retryAt && Number.isSafeInteger(retryAt) && retryAt > Date.now()
    ? retryAt : undefined
  useEffect(() => {
    if (until)
      return watchSessionExpiry(until, () => refresh((n) => n + 1))
  }, [until])
  return until
}

export function useModelWait(retryAt?: number, expiresAt?: number) {
  const until = useRetryUntil(retryAt)
  if (!until) return ""
  return expiresAt && until >= expiresAt
    ? "ChatGPT is limiting model lookups through the end of this session. You can continue numerical scans."
    : "ChatGPT is limiting model lookups until " + new Date(until).toLocaleTimeString() +
        ". Retry the connection after that time."
}

export function useReviewWait(retryAt?: number, expiresAt?: number) {
  const until = useRetryUntil(retryAt)
  if (!until) return ""
  return expiresAt && until >= expiresAt
    ? "ChatGPT is limiting reviews through the end of this session. Numerical scans can continue."
    : "ChatGPT is limiting reviews until " + new Date(until).toLocaleTimeString() +
        ". Retry manually after that time. Numerical scans can continue."
}

export function AllocationPanel({
  provider,
  locked = false,
  reserve,
  onReview,
}: {
  provider: string
  locked?: boolean
  reserve?: number
  onReview?: () => void
}) {
  const [setting, change] = useState(() => preference(provider))
  const [, update] = useState(0)
  useEffect(() => {
    const refresh = (e: StorageEvent) => {
      if (e.key === null || e.key === preferenceKey(provider))
        change(preference(provider))
      if (e.key === null || e.key === ledgerKey(provider)) update((n) => n + 1)
    }
    window.addEventListener("storage", refresh)
    const local = () => change(preference(provider))
    window.addEventListener("listener-budget", local)
    const timer = setInterval(() => update((n) => n + 1), 30000)
    return () => {
      window.removeEventListener("storage", refresh)
      window.removeEventListener("listener-budget", local)
      clearInterval(timer)
    }
  }, [provider])
  function set(next: typeof setting) {
    savePreference(provider, next)
    change(next)
  }
  const { used, held, invalid } = ledger(provider, dayKey()),
    cap = budgetUnsaved(provider) ? 0 : allocation(setting),
    left = Math.max(0, cap - used - held)
  if (invalid)
    return (
      <p role="alert">
        Cannot verify today's {provider} usage. Check the device date and time
        zone. AI reviews are paused. Numerical scans remain available.
      </p>
    )
  return (
    <fieldset className="allocation" disabled={locked}>
      {!navigator.locks && (
        <p role="alert">
          AI reviews require Web Locks to protect your daily budget. Open
          Listener in a browser with Web Locks on HTTPS or the local app.
          Numerical scans still work.
        </p>
      )}
      <legend>Today's {provider} research</legend>
      {budgetUnsaved(provider) && (
        <p role="alert">
          Budget could not be saved. Reviews are paused in this tab. Check other
          tabs and browser storage before setting a new budget.
        </p>
      )}
      <label>
        Daily token budget
        <input
          type="number"
          inputMode="numeric"
          placeholder="Enter your total"
          min="1"
          max="1000000000"
          step="1"
          value={setting.daily || ""}
          onChange={(e) => set({ ...setting, daily: Number(e.target.value) })}
        />
      </label>
      <label>
        Share for Listener · <b>{setting.percent}%</b>
        <input
          type="range"
          aria-label="Share for Listener"
          min="1"
          max="100"
          step="1"
          value={setting.percent}
          onChange={(e) => set({ ...setting, percent: Number(e.target.value) })}
        />
      </label>
      <strong>
        {left.toLocaleString()} of {cap.toLocaleString()} tokens left
      </strong>
      {!budgetUnsaved(provider) && setting.daily !== 0 && cap === 0 && (
        <p role="status">
          {validPreference(setting)
            ? "This share rounds down to zero tokens. AI reviews are off."
            : "Enter a whole number from 1 to 1,000,000,000. AI reviews are off."}
        </p>
      )}
      {used > cap && (
        <p role="alert">
          Reported usage exceeds the current allocation by{" "}
          {(used - cap).toLocaleString()} tokens. Further reviews are blocked
          under this allocation. Numerical scans can continue.
        </p>
      )}
      {!locked && cap > 0 && (
        <button type="button" onClick={() => set({ ...setting, daily: 0 })}>
          Clear {provider} budget across tabs
        </button>
      )}
      <p>
        Changing this budget stops {provider} reviews in other Listener tabs on
        this site. Sent requests may still use tokens.
      </p>
      {reserve !== undefined && !locked && (
        <p role="status">
          This review reserves {reserve.toLocaleString()} tokens.{" "}
          {left < reserve
            ? `Short by ${(reserve - left).toLocaleString()} tokens. No request can be sent.`
            : "Reported usage replaces the reserve after completion."}
        </p>
      )}
      <p>
        {used.toLocaleString()} reported · {held.toLocaleString()} reserved
        <br />
        This browser only · resets at local midnight
        <br />
        Your share stays saved. Automatic reviews need fresh approval each day.
      </p>
      {provider === "ChatGPT" && (
        <p>
          Enter your own daily estimate. Listener cannot read your plan balance.
          A review can exceed the estimate and consume plan credits.
        </p>
      )}
      <p>
        Interrupted or unmetered requests keep their estimated reserve for
        today.
      </p>
      {reserve !== undefined && !locked && (
        <button
          onClick={onReview}
          disabled={!navigator.locks || !onReview || left < reserve}
        >
          Send for review
        </button>
      )}
    </fieldset>
  )
}
