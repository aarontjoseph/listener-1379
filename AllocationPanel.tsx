import { useEffect, useState } from "react"
import {
  allocation,
  dayKey,
  ledger,
  ledgerKey,
  preference,
  preferenceKey,
} from "./allocation"

export function AllocationPanel({
  provider,
  locked = false,
}: {
  provider: string
  locked?: boolean
}) {
  const [setting, change] = useState(() => preference(provider))
  const [, update] = useState(0)
  useEffect(() => {
    const refresh = (e: StorageEvent) => {
      if (e.key === preferenceKey(provider)) change(preference(provider))
      if (e.key === ledgerKey(provider)) update((n) => n + 1)
    }
    window.addEventListener("storage", refresh)
    const timer = setInterval(() => update((n) => n + 1), 30000)
    return () => {
      window.removeEventListener("storage", refresh)
      clearInterval(timer)
    }
  }, [provider])
  function set(next: typeof setting) {
    localStorage.setItem(preferenceKey(provider), JSON.stringify(next))
    change(next)
  }
  const { used, held, invalid } = ledger(provider, dayKey()),
    cap = allocation(setting)
  if (invalid)
    return (
      <p role="alert">
        Cannot read today's {provider} usage. AI reviews are paused. Numerical
        scans remain available.
      </p>
    )
  return (
    <fieldset className="allocation" disabled={locked}>
      <legend>Today's {provider} research</legend>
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
        {Math.max(0, cap - used - held).toLocaleString()} of{" "}
        {cap.toLocaleString()} tokens left
      </strong>
      <p>
        {used.toLocaleString()} reported · {held.toLocaleString()} reserved
        <br />
        This browser only · resets at local midnight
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
    </fieldset>
  )
}
