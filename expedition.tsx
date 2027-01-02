import { DriftPlot } from "./DriftPlot"
import {
  RequestRefused,
  claimWindow,
  probeLabel,
  submitMeasurement,
} from "./submission"
import { campaigns, identity } from "./campaigns.mjs"
import { registry, tracePacket } from "./registry.mjs"
import { archiveMatch, wideControlHits } from "./radio-review"
import { Interference } from "./InterferencePanel"
import { caseIndex } from "./cases.mjs"
import historyEvents from "./case-history.json"
const cases = caseIndex(historyEvents)
const stageLabels: Record<string, string> = {
  investigating: "Under investigation",
  "needs-data": "More data requested",
  interference: "Resolved · interference",
  instrument: "Resolved · instrument",
  processing: "Resolved · processing",
}
import { fetchWindow, createPacket, observationPath } from "./replay.mjs"
import { Laboratory, Worksheet } from "./Laboratory"
import { RadioChecks, radioContext, gridContext } from "./RadioChecks"
import {
  fleetSummary,
  type Coverage,
  pilotProgress,
  rankContributions,
  verificationWindows,
  standings,
  type Metric,
} from "./standings"
import {
  archive,
  targets,
  hostFor,
  windowLabel,
  describe,
  total,
  type Comparison,
  type Scan,
} from "./cadence.mjs"
import {
  channelTrace,
  crossings,
  peakTiming,
  describeTiming,
  timingContext,
} from "./science.mjs"
import { useState, useEffect, useRef, useMemo } from "react"
import { Vessel, hulls, factory, type Ship } from "./Fleet"
import { flightDuration, launch as launchRoute } from "./routes"
import { measureWithEvidence } from "./probe"
import { AllocationPanel, useModelWait, useReviewWait } from "./AllocationPanel"
import { OllamaModels } from "./OllamaModels"
import {
  approve,
  reserveSize,
  withAllocation,
  watchSessionExpiry,
  ChatReviewError,
  readProviderReview,
} from "./allocation"
import { analyze, source, band, count, width, rows } from "./science.mjs"
import {
  X,
  ArrowRight,
  Radio,
  ShieldCheck,
  Sunrise,
  Orbit,
  Telescope,
  AudioLines,
  Radar,
  Award,
} from "lucide-react"
import "./expedition.css"
type Result = ReturnType<typeof analyze>
const archiveLabels = {
  matched: "Close match",
  unmatched: "No close match",
  unknown: "Comparison unavailable",
  quiet: "Below threshold",
}
async function downloadRegistry(runs: Run[], filename: string) {
  const snapshot = registry(runs)
  const link = document.createElement("a")
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" }),
  )
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
type Run = {
  team?: string | null
  player: string
  id: number
  probe: string
  points: number
  result: Result | Comparison
  at: number
}
type Network = {
  firstRepeatClaims?: boolean
  team: string
  reviews: {
    id: number
    player: string
    provider: string
    model: string
    followup: string
  }[]
  player: string
  runs: Run[]
  active: { id: number; player: string; probe: string; expires: number }[]
  leaderboard: {
    player: string
    points: number
    runs: number
    checks: number
  }[]
}
const empty: Network = {
  team: "",
  reviews: [],
  player: "",
  active: [],
  runs: [],
  leaderboard: [],
}
import {
  chatChanges,
  loopback,
  publicMode,
  listenerRequest,
  networkPath,
  providerOptions,
  notifyPilotChange,
  onPilotChange,
  switchNetwork,
  workspaceKey,
} from "./workspace"
export class ClaimDeferred extends RequestRefused {}

export class SignInWait extends Error {
  constructor(readonly until: number) {
    super("ChatGPT is limiting sign-in requests.")
  }
}
export async function api(
  action: string,
  body?: unknown,
  signal?: AbortSignal,
  canRetryClaim?: () => boolean,
) {
  // Serialize cookie changes across tabs. A second guest launch must send
  // the cookie from the first response, even if both tabs opened anonymously.
  if (navigator.locks && ["pilot", "account", "logout"].includes(action)) {
    const deadline = AbortSignal.timeout(30000)
    const changed = new AbortController()
    const unsubscribe =
      action === "pilot"
        ? onPilotChange(() =>
            changed.abort(Error("Pilot changed during launch.")),
          )
        : undefined
    try {
      const guard = AbortSignal.any([
        deadline,
        changed.signal,
        ...(signal ? [signal] : []),
      ])
      return await navigator.locks.request(
        workspaceKey("listener-pilot-cookie"),
        { signal: guard },
        () => requestApi(action, body, guard),
      )
    } finally {
      unsubscribe?.()
    }
  }
  return requestApi(action, body, signal, canRetryClaim)
}

async function requestApi(
  action: string,
  body?: unknown,
  signal?: AbortSignal,
  canRetryClaim?: () => boolean,
) {
  const path = networkPath(action)
  const options = body
    ? {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    : {}
  for (let attempt = 0; ; attempt++) {
    let requestSignal = signal
    if (["state", "submit", "stop", "claim", "pilot"].includes(action)) {
      const timeout = AbortSignal.timeout(
        ["submit", "claim"].includes(action) ? 30000 : 15000,
      )
      requestSignal =
        action === "pilot" && signal
          ? AbortSignal.any([signal, timeout])
          : timeout
    }
    const res = await listenerRequest(path, { ...options, signal: requestSignal })
    if (
      res.status >= 400 &&
      res.status < 500 &&
      ![408, 409].includes(res.status) &&
      (action === "submit" || action === "claim")
    )
      throw new RequestRefused(
        (await res.json().catch(() => null))?.error ||
          "Research request rejected.",
      )
    if (!res.headers.get("Content-Type")?.includes("application/json"))
      throw Error(
        "Research requires the Node server. Open the shared preview on port 5190.",
      )
    const data = await res.json()
    if (res.ok) {
      if (action === "account" || action === "logout") notifyPilotChange()
      return data
    }
    // A tab can miss another tab's sign-in callback while suspended.
    if (action === "chat/start" && res.status === 429 &&
        Number.isSafeInteger(data?.signInRetryAt) &&
        data.signInRetryAt > Date.now() && data.signInRetryAt <= Date.now() + 86400000)
      throw new SignInWait(data.signInRetryAt)
    // Only the shared store's explicit version conflict guarantees the
    // request did not commit. Never repeat inference or ambiguous writes.
    if (
      res.status !== 409 ||
      !["claim", "submit", "stop"].includes(action) ||
      attempt >= 2
    )
      throw res.status === 409
        ? new RequestRefused(data.error)
        : Error(data.error)
    await new Promise((resolve) =>
      setTimeout(resolve, 400 * 2 ** attempt + Math.random() * 250),
    )
    // A conflict left no lease. Recheck launch permission after the delay,
    // without interrupting retries for work already assigned.
    if (action === "claim" && canRetryClaim && !canRetryClaim())
      throw new ClaimDeferred()
  }
}
export async function chatSetup(
  action: string,
  body: unknown,
  parent?: AbortSignal,
) {
  // The local model catalog has a 15-second deadline. Bound the browser
  // wait too, including a stalled response body.
  const deadline = AbortSignal.timeout(20000)
  try {
    const data = await api(
      action,
      body,
      parent ? AbortSignal.any([parent, deadline]) : deadline,
    )
    if (action === "chat/status") {
      // An old or interrupted local app response must not turn a timed
      // session into an approval without an expiry, or expose stale models.
      const timestamp = (n: number) =>
        Number.isSafeInteger(n) && n > 0 && n <= 8640000000000000
      if (
        typeof data?.connected !== "boolean" ||
        [data.signInRetryAt, data.modelRetryAt, data.reviewRetryAt, data.expiresAt]
          .some(value => value !== undefined && !timestamp(value)) ||
        (data.modelError !== undefined && typeof data.modelError !== "string") ||
        (data.labels !== undefined && (
          !data.labels || typeof data.labels !== "object" || Array.isArray(data.labels) ||
          Object.values(data.labels).some(label => typeof label !== "string")
        )) ||
        (!data.connected && (data.models !== undefined || data.connectionId !== undefined)) ||
        (data.connected &&
          (!timestamp(data.expiresAt) ||
            data.modelError ||
            typeof data.connectionId !== "string" ||
            !data.connectionId.trim() ||
            !Array.isArray(data.models) ||
            !data.models.length ||
            !data.models.every(
              (id: unknown) => typeof id === "string" && id.trim(),
            )))
      )
        throw Error("Incomplete ChatGPT status. Retry the connection. If this repeats, restart the latest local Listener app.")
      if (data.expiresAt !== undefined && data.expiresAt <= Date.now())
        throw Error("ChatGPT session expired during setup. Check your computer’s clock and sign in again.")
      if (data.connected)
        data.labels = Object.assign(Object.create(null), data.labels)
    }
    return data
  } catch (error) {
    if (!deadline.aborted) throw error
    throw Error(
      "Local ChatGPT setup timed out. Check that Listener is running on this computer, then retry the connection.",
    )
  }
}
export function useResearch() {
  // A completed refresh can precede React's next render. Check the latest
  // identity before a finished scan enters the review queue.
  const snapshot = useRef(empty)
  const version = useRef(""),
    history = useRef<{ cursor: string; reviewCursor?: string; runs: Run[] }>({
      cursor: "start",
      runs: [],
    }),
    latest = useRef(0),
    pending = useRef<Promise<boolean> | null>(null)
  const [network, set] = useState(empty),
    [offline, error] = useState("")
  const [foreground, setForeground] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const pollTimer = useRef<number | undefined>(undefined)
  const failures = useRef(0)
  const mounted = useRef(false)
  const reading = useRef(false)
  function refresh() {
    window.clearTimeout(pollTimer.current)
    reading.current = true
    if (failures.current) setRetrying(true)
    const request = ++latest.current
    return (pending.current = readState(request).then((ok) => {
      // Only the latest read schedules another poll. A post-claim refresh
      // supersedes a timer read even if its response arrives first.
      if (request !== latest.current) return ok
      reading.current = false
      if (failures.current) setRetrying(false)
      failures.current = ok ? 0 : Math.min(4, failures.current + 1)
      if (mounted.current && !document.hidden) {
        const delay = ok ? 18000 :
          Math.min(120000, 18000 * 2 ** (failures.current - 1)) * (1 + Math.random() / 4)
        pollTimer.current = window.setTimeout(() => {
          if (!document.hidden) void refresh()
        }, delay)
      }
      return ok
    }))
  }
  function retryNetwork() {
    if (!reading.current && failures.current && !document.hidden) void refresh()
  }
  async function readState(request: number): Promise<boolean> {
    try {
      const previous = history.current
      const response = await listenerRequest(networkPath("state"), {
        headers: {
          "X-Listener-Runs": previous.cursor,
          "X-Listener-Reviews": previous.reviewCursor ?? "start",
          ...(version.current ? { "If-None-Match": version.current } : {}),
        },
        signal: AbortSignal.timeout(15000),
      })
      if (request !== latest.current) return pending.current!
      if (response.status !== 304) {
        if (
          !response.ok ||
          !response.headers.get("Content-Type")?.includes("application/json")
        )
          throw Error("Research server unavailable.")
        const data = await response.json()
        if (request !== latest.current) return pending.current!
        if (data.cursor !== undefined) {
          if (
            !/^[a-f0-9]{64}$/.test(data.cursor) ||
            (data.reviewCursor !== undefined &&
              (typeof data.reviewCursor !== "string" ||
                !/^[a-f0-9]{64}$/.test(data.reviewCursor))) ||
            (!Array.isArray(data.reviews) &&
              !(data.reviews === null && previous.reviewCursor &&
                data.reviewCursor === previous.reviewCursor)) ||
            (data.base !== null && data.base !== previous.cursor)
          ) {
            history.current = { cursor: "start", runs: [] }
            version.current = ""
            throw Error("History changed. Refreshing on the next poll.")
          }
          if (data.base !== null) data.runs = previous.runs.concat(data.runs)
          if (data.reviews === null) data.reviews = snapshot.current.reviews
          data.leaderboard = standings(data.runs, 0, false)
        }
        history.current = {
          cursor: data.cursor || "start",
          reviewCursor: data.cursor ? data.reviewCursor : undefined,
          runs: data.runs,
        }
        version.current = response.headers.get("ETag") || ""
        snapshot.current = data
        set(data)
      }
      error("")
      setForeground(!document.hidden)
      return true
    } catch (e) {
      if (request !== latest.current) return pending.current!
      error(String(e))
      return false
    }
  }
  useEffect(() => {
    mounted.current = true
    refresh()
    const poll = () => {
      if (!document.hidden) void refresh()
      else {
        window.clearTimeout(pollTimer.current)
        setForeground(false)
      }
    }
    window.addEventListener("online", retryNetwork)
    const unsubscribe = onPilotChange((event) => {
      // The account panel already refreshes its own tab after each action.
      if (event.type === "remote") void refresh()
    })
    document.addEventListener("visibilitychange", poll)
    return () => {
      unsubscribe()
      mounted.current = false
      window.clearTimeout(pollTimer.current)
      window.removeEventListener("online", retryNetwork)
      document.removeEventListener("visibilitychange", poll)
    }
  }, [])
  return {
    network,
    refresh,
    retryNetwork,
    retrying,
    offline,
    foreground,
    ready: network !== empty,
    latestPlayer: () => snapshot.current.player,
    latestNetwork: () => snapshot.current,
  }
}
function ChannelProfile({
  data,
  id,
  channel,
}: {
  data: Float32Array
  id: number
  channel: number
}) {
  const trace = useMemo(
    () => channelTrace(data, id, channel),
    [data, id, channel],
  )
  const [row, setRow] = useState(0)
  const sample = trace[row]
  const top = Math.max(1.5, ...trace.map((r) => r.ratio))
  const y = (ratio: number) => 96 - (92 * ratio) / top
  function download() {
    const packet = tracePacket(id, channel, trace)
    const link = document.createElement("a")
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(packet, null, 2)], { type: "application/json" }),
    )
    link.download = "listener-channel-" + channel + ".json"
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  return (
    <details>
      <summary>Inspect power over time</summary>
      <p>
        Channel {channel} · Power relative to each row’s median. The dashed line
        marks 1.25×. Time runs left to right.
      </p>
      <svg
        viewBox="-3 0 278 100"
        role="img"
        aria-label={
          "Relative power for channel " + channel + " across 273 rows"
        }
        style={{
          width: "100%",
          height: "auto",
          strokeWidth: 1,
          background: "#070f18",
        }}
      >
        <line
          x2={rows - 1}
          y1={y(1.25)}
          y2={y(1.25)}
          stroke="#ffc470"
          strokeDasharray="3 2"
        />
        <polyline
          points={trace.map((r) => r.row + "," + y(r.ratio)).join(" ")}
          stroke="#57ffe1"
          fill="none"
        />
        <line x1={row} x2={row} y2="100" stroke="white" opacity=".65" />
        <circle cx={row} cy={y(sample.ratio)} r="2" fill="white" />
      </svg>
      <input
        aria-label="Observation row"
        style={{ width: "100%" }}
        type="range"
        min={0}
        max={rows - 1}
        step={1}
        value={row}
        onChange={(e) => setRow(Number(e.target.value))}
      />
      <p aria-live="polite">
        Row {row} · {sample.ratio.toFixed(4)}× ·{" "}
        {sample.bright ? "At or above threshold" : "Below threshold"}
      </p>
      <button onClick={download}>Download channel trace</button>
    </details>
  )
}
function Waterfall({
  data,
  id,
  result,
  peak,
}: {
  data: Float32Array
  id: number
  result: Result
  peak: ReturnType<typeof peakTiming>
}) {
  const [channel, selectChannel] = useState(result.channel)
  const [guide, setGuide] = useState(true)
  const hits = useMemo(
    () => (result.hits > 1 ? crossings(data, id).details : []),
    [data, id, result.hits],
  )
  const selected = hits.find((hit) => hit.channel === channel) ?? result
  const primary = selected.channel === result.channel
  const timing = useMemo(
    () => (primary ? peak : peakTiming(data, selected.channel)),
    [primary, peak, data, selected.channel],
  )
  const left = (((selected.channel % width) + 0.5) * 100) / width + "%"
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const g = ref.current!.getContext("2d")!,
      img = g.createImageData(width, rows)
    const sorted = data.slice().sort(),
      mid = sorted[sorted.length >> 1]
    data.forEach((v, i) => {
      const l = Math.max(0, Math.min(1, 0.21 + Math.log2(v / mid) * 1.9))
      img.data.set(
        [255 * l * l, 185 * l, 60 + 130 * l - 180 * l ** 4, 255],
        i * 4,
      )
    })
    g.putImageData(img, 0, 0)
  }, [data])
  return (
    <>
      {hits.length > 1 && (
        <label>
          Inspect channel
          <select
            aria-label="Inspect qualifying channel"
            value={selected.channel}
            onChange={(e) => selectChannel(Number(e.target.value))}
          >
            {hits.map((hit) => (
              <option key={hit.channel} value={hit.channel}>
                {hit.channel}
                {hit.channel === result.channel ? " · Peak" : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="powerTrace">
        <canvas
          ref={ref}
          width={width}
          height={rows}
          aria-label="Power by channel and time, bright amber indicates stronger power"
        />
        {guide && <span aria-hidden="true" style={{ left }} />}
        {guide && timing.startRow !== null && (
          <i
            aria-hidden="true"
            style={{
              left,
              top: (timing.startRow * 100) / rows + "%",
              height: (timing.longest * 100) / rows + "%",
            }}
          />
        )}
      </div>
      <label>
        <input
          type="checkbox"
          checked={guide}
          onChange={(e) => setGuide(e.target.checked)}
        />
        Show channel guide
      </label>
      <ChannelProfile data={data} id={id} channel={selected.channel} />
      <div aria-live="polite">
        <p>
          Channel {selected.channel} · {selected.frequency.toFixed(6)} MHz ·
          Score {selected.score} · {selected.persistent} of {rows} rows at or
          above threshold.
        </p>
        <p>
          {primary ? "Peak" : "Selected channel"} above threshold in successive
          91-sample blocks · {timing.thirds.join(" / ")}
        </p>
        <p>{describeTiming(timing)}</p>
        {timing.onGrid && <p>{gridContext(selected.channel)}</p>}
        {!primary && (
          <p>
            Only the display changed. Scoring, verification and AI review still
            use peak channel {result.channel}.
          </p>
        )}
      </div>
      {guide && (
        <p>
          The guide marks the selected channel. Its solid segment marks the
          earliest of the longest stretches at or above threshold.
        </p>
      )}
    </>
  )
}
export async function samples(id: number) {
  return new Float32Array(await fetchWindow(id))
}
async function pointings(id: number): Promise<Scan[]> {
  return JSON.parse(new TextDecoder().decode(await fetchWindow(id)))
}
function EvidenceCheck({ id, network }: { id: number; network: Network }) {
  const [checking, setChecking] = useState(false)
  const [checked, setChecked] = useState<Awaited<
    ReturnType<typeof createPacket>
  > | null>(null)
  const hash = checked?.verified.windowSha256
  function downloadReplay() {
    if (!checked) return
    const link = document.createElement("a")
    link.href = URL.createObjectURL(
      new Blob([checked.packet], { type: "application/json" }),
    )
    link.download = "listener-replay-" + checked.verified.window + ".json"
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  const [error, fail] = useState("")
  const submissions = network.runs
    .filter((r) => r.id === id)
    .sort((a, b) => a.at - b.at)
  const reviews = network.reviews.filter((v) => v.id === id)
  const repeats = Math.max(
    0,
    new Set(submissions.map((r) => r.player)).size - 1,
  )
  async function check() {
    setChecking(true)
    fail("")
    setChecked(null)
    try {
      const [record, response] = await Promise.all([
        api("evidence/" + id),
        fetch(observationPath(id), {
          cache: "no-store",
          signal: AbortSignal.timeout(60000),
        }),
      ])
      if (!response.ok) throw Error("Could not retrieve the original input.")
      setChecked(await createPacket(record, await response.arrayBuffer(), id))
    } catch (e) {
      fail(String(e))
    } finally {
      setChecking(false)
    }
  }
  return (
    <section className="evidenceCheck">
      <strong>
        Window #{id + 1} ·{" "}
        {repeats
          ? "Repeated by " +
            repeats +
            " other " +
            (repeats === 1 ? "account" : "accounts")
          : submissions[0]?.result.hits
            ? "Awaiting a repeat"
            : "Below threshold"}
      </strong>
      {submissions.map((r) => (
        <div className="record" key={r.player}>
          <span>
            {r.player} · {r.points === 25 ? "Repeat" : "First pass"}
          </span>
          <time dateTime={new Date(r.at).toISOString()}>
            {new Date(r.at).toLocaleString()}
          </time>
        </div>
      ))}
      {reviews.map((v) => (
        <p key={v.player}>
          Self-reported · {v.player} · {v.provider} / {v.model} · {v.followup}
        </p>
      ))}
      {cases.get(id)?.map((event) => (
        <p key={event.decision}>
          {event.at.slice(0, 10)} · {stageLabels[event.stage]} ·{" "}
          <a
            target="_blank"
            rel="noreferrer"
            href={
              "https://github.com/aarontjoseph/listener-1379/issues/" +
              event.decision
            }
          >
            Decision #{event.decision}
          </a>
        </p>
      ))}
      <p>
        Recalculate from the archived input on this device. This checks the
        published measurement, awards no points and uses no AI.
      </p>
      <button disabled={checking} onClick={check}>
        {checking ? "Checking…" : "Replay measurement"}
      </button>
      {hash && (
        <p role="status">
          Input, provenance and measurement match. Two implementations agree on
          the same recording. Signal origin remains unknown.
          <br />
          Window SHA-256 · <code>{hash}</code>
          <br />
          Campaign key · <code>{identity(id).key}</code>
        </p>
      )}
      {checked && (
        <div>
          <button onClick={downloadReplay}>Download replay file</button>
          <p>
            Includes the verified observation and measurement. Excludes pilot
            names and AI reviews. Open it in Research lab → Replay file.
          </p>
        </div>
      )}
      {checked && checked.verified.hits > 0 && (
        <div>
          <Worksheet packet={checked.packet} number={checked.verified.window} />
          <p>
            Complete it privately. To request scientific review, remove private
            information and open a{" "}
            <a
              target="_blank"
              rel="noreferrer"
              href="https://github.com/aarontjoseph/listener-1379/issues/new?template=measurement-review.yml"
            >
              public GitHub issue
            </a>
            .
          </p>
        </div>
      )}
      {error && <p role="alert">Replay failed. {error}</p>}
    </section>
  )
}
function radioPrompt(result: Result | Comparison, timing: ReturnType<typeof peakTiming> | undefined, id: number) {
  return "host" in result
      ? "Critique this GBT turboSETI reanalysis. Three target pointings and three adjacent controls. Matches use a 200 Hz linear drift tolerance, controls veto within 600 Hz, input S/N at least 10. State a likely interference mechanism and a follow-up test in 75 words. No claims of life. Begin with one line chosen from Control pointing, Instrument check, Repeat observation, No follow-up. " +
        JSON.stringify({ ...result, archiveChecks: radioContext(id) })
      : "Review the HIP 35136 Green Bank radio observation as a skeptical SETI researcher. Give one follow-up and one uncertainty in 75 words. No alien probability. Single pointing, no off-source control, 2861 Hz bins, 273 rows. Score is robust deviation. Persistent counts rows above 1.25 times row median. Begin with one line chosen from Control pointing, Instrument check, Repeat observation, No follow-up. " +
        JSON.stringify(
          timing
            ? {
                ...result,
                ...timingContext(timing),
                archiveChecks: gridContext(result.channel),
              }
            : result,
        )
}
function Review({
  result,
  timing,
  id,
  canShare,
  refresh,
}: {
  result: Result | Comparison
  timing?: ReturnType<typeof peakTiming>
  id: number
  canShare: boolean
  refresh: () => Promise<unknown>
}) {
  return <ReviewForm input={radioPrompt(result, timing, id)}
    vote={canShare ? { id, refresh } : undefined} />
}
function ReviewForm({ input, vote }: {
  input: string
  vote?: { id: number; refresh: () => Promise<unknown> }
}) {
  const [review, setReview] = useState<{
    provider: string
    model: string
    followup: string
  } | null>(null)
  const [status, notify] = useState("")
  const [provider, set] = useState("Ollama"),
    [model, modelSet] = useState(""),
    [key, keySet] = useState(""),
    [output, reply] = useState(""),
    [busy, wait] = useState(false)
  const controller = useRef<AbortController | null>(null)
  function discardReview() {
    controller.current?.abort()
    controller.current = null
    wait(false)
    keySet("")
    clearReview()
  }
  useEffect(() => onPilotChange(discardReview), [])
  useEffect(() => {
    const freeze = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      discardReview()
    }
    window.addEventListener("pagehide", freeze)
    return () => {
      controller.current?.abort()
      window.removeEventListener("pagehide", freeze)
    }
  }, [])
  const [models, setModels] = useState<string[]>([])
  const [connectionId, setConnectionId] = useState("")
  const [retry, retryConnection] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [checking, setChecking] = useState(false)
  const [expiresAt, setExpiresAt] = useState<number>()
  const [retryAt, setRetryAt] = useState<number>()
  const reviewWait = useReviewWait(provider === "ChatGPT" ? retryAt : undefined, expiresAt)
  const [modelError, setModelError] = useState("")
  const [modelRetryAt, setModelRetryAt] = useState<number>()
  const modelWait = useModelWait(modelRetryAt, expiresAt)
  const [connectionError, setConnectionError] = useState("")
  const [labels, setLabels] = useState<Record<string, string>>({})
  function clearConnection() {
    setConnectionError("")
    setModelError("")
    setConnectionId("")
    setModels([])
    setExpiresAt(undefined)
    setRetryAt(undefined)
    setModelRetryAt(undefined)
    modelSet("")
  }
  function clearReview() {
    setReview(null)
    reply("")
    notify("")
  }
  useEffect(() => {
    if (!expanded || provider !== "ChatGPT") return
    const lookup = new AbortController()
    let current = true
    const changed = () => {
      current = false
      discardReview()
      clearConnection()
      retryConnection((n) => n + 1)
    }
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) changed()
    }
    window.addEventListener("pageshow", restored)
    chatChanges?.addEventListener("message", changed)
    setChecking(true)
    setConnectionError("")
    chatSetup("chat/status", {}, lookup.signal)
      .then((status) => {
        if (current) {
          if (!status.connected) {
            clearConnection()
            setModelRetryAt(status.modelRetryAt)
            setModelError(status.modelRetryAt
              ? "The model lookup wait has ended. Check the connection to load your models."
              : status.modelError || "")
            setExpiresAt(status.expiresAt)
            return
          }
          setConnectionId(status.connectionId || "")
          setModelRetryAt(undefined)
          setRetryAt(status.reviewRetryAt)
          setModelError(status.modelError || "")
          setExpiresAt(status.expiresAt)
          setModels(status.models || [])
          setLabels(status.labels || {})
          modelSet(status.models?.[0] || "")
        }
      })
      .catch(() => {
        if (current)
          setConnectionError(
            "Could not check the ChatGPT session. Check that the local app is running and retry.",
          )
      })
      .finally(() => {
        if (current) setChecking(false)
      })
    return () => {
      current = false
      lookup.abort()
      window.removeEventListener("pageshow", restored)
      chatChanges?.removeEventListener("message", changed)
    }
  }, [expanded, provider, retry])
  useEffect(() => {
    if (!expiresAt || provider !== "ChatGPT") return
    return watchSessionExpiry(expiresAt, () => {
      discardReview()
      clearConnection()
      setConnectionError("Your ChatGPT session expired. Sign in again in AI setup.")
    })
  }, [expiresAt, provider])
  async function request() {
    wait(true)
    clearReview()
    const url =
      provider === "Ollama"
        ? "http://localhost:11434/v1"
        : provider === "OpenAI"
          ? "https://api.openai.com/v1"
          : "https://openrouter.ai/api/v1"
    const requestController = new AbortController()
    controller.current = requestController
    try {
      const chat = provider === "ChatGPT"
      if (chat && expiresAt && expiresAt <= Date.now()) {
        clearConnection()
        throw Error("Session expired. Connect ChatGPT again.")
      }
      const signal = AbortSignal.any([
        requestController.signal,
        AbortSignal.timeout(60000),
      ])
      const send = async (requestSignal = signal) => {
        const response = chat
          ? await listenerRequest("/api/chat/review", {
              method: "POST",
              signal: requestSignal,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ input, model, connectionId }),
            })
          : await fetch(url + "/chat/completions", {
              method: "POST",
              ...providerOptions,
              signal: requestSignal,
              headers: {
                "Content-Type": "application/json",
                ...(provider === "Ollama"
                  ? {}
                  : { Authorization: "Bearer " + key }),
              },
              body: JSON.stringify({
                model,
                ...(provider === "OpenAI"
                  ? { max_completion_tokens: 400 }
                  : { max_tokens: 400 }),
                messages: [
                  {
                    role: "user",
                    content: input,
                  },
                ],
              }),
            })
        if (
          chat &&
          controller.current === requestController &&
          [401, 403, 404, 409].includes(response.status)
        )
          clearConnection()
        return readProviderReview(response, chat)
      }
      const { ai, tokens } =
        provider === "Ollama"
          ? await send()
          : await withAllocation(
              { ...approve(provider), sessionExpiresAt: expiresAt },
              input,
              signal,
              send,
            )
      signal.throwIfAborted()
      const followup = ai.split("\n")[0].trim()
      if (
        [
          "Control pointing",
          "Instrument check",
          "Repeat observation",
          "No follow-up",
        ].includes(followup)
      )
        setReview({ provider, model, followup })
      reply(ai + " · " + (tokens ?? "Unknown") + " tokens")
    } catch (e) {
      if (controller.current === requestController) {
        if (e instanceof ChatReviewError && e.reviewRetryAt)
          setRetryAt(e.reviewRetryAt)
        reply(String(e))
      }
    } finally {
      if (controller.current === requestController) {
        controller.current = null
        wait(false)
        keySet("")
      }
    }
  }
  return (
    <details
      onToggle={(event) => {
        if (event.target !== event.currentTarget) return
        setExpanded(event.currentTarget.open)
        if (!event.currentTarget.open) {
          discardReview()
          if (provider === "ChatGPT") clearConnection()
        }
      }}
    >
      <summary>Request an AI review</summary>
      <p>
        Optional, unverified and private to this view. Sends the measurements
        directly to the selected service. Your key stays in memory until
        submission finishes or you close this view. Closing this panel clears
        the suggestion and cancels pending work. Sent requests may still use
        tokens.
      </p>
      <select
        aria-label="Evidence review provider"
        disabled={busy}
        value={provider}
        onChange={(e) => {
          set(e.target.value)
          clearConnection()
          clearReview()
          keySet("")
        }}
      >
        {["ChatGPT", "Ollama", "OpenAI", "OpenRouter"]
          .filter((p) => p !== "ChatGPT" || loopback)
          .map((p) => (
            <option key={p}>{p}</option>
          ))}
      </select>
      {provider === "ChatGPT" ? (
        models.length ? (
          <select
            aria-label="Evidence review model"
            disabled={busy}
            value={model}
            onChange={(e) => {
              clearReview()
              modelSet(e.target.value)
            }}
          >
            {models.map((id) => (
              <option key={id} value={id}>
                {labels[id] || id}
              </option>
            ))}
          </select>
        ) : checking ? (
          <p>Checking local session…</p>
        ) : (
          <>
            {connectionError ? (
              <p role="alert">{connectionError}</p>
            ) : modelError ? (
              <p role="alert">
                Signed in. {modelWait || modelError} You can switch accounts in AI setup.
              </p>
            ) : (
              <p>Connect ChatGPT in AI setup.</p>
            )}
            <p>
              <a href="/?setup=ai" target="_blank" rel="noopener noreferrer">
                Open AI setup in a new tab
              </a>
              . Return here after signing in and check the connection if needed.
              Your evidence stays open. Sending a review is a separate step.
            </p>
            <button
              disabled={busy || !!modelWait}
              onClick={() => {
                clearReview()
                retryConnection((n) => n + 1)
              }}
            >
              Check ChatGPT connection
            </button>
          </>
        )
      ) : (
        <input
          placeholder="Model ID"
          disabled={busy}
          value={model}
          onChange={(e) => {
            clearReview()
            modelSet(e.target.value)
          }}
        />
      )}
      {expanded && provider === "Ollama" && !busy && (
        <OllamaModels model={model} choose={name => {
          clearReview()
          modelSet(name)
        }} />
      )}
      {provider !== "Ollama" && provider !== "ChatGPT" && (
        <input
          autoComplete="off"
          type="password"
          placeholder="Provider API key"
          disabled={busy}
          value={key}
          onChange={(e) => keySet(e.target.value)}
        />
      )}
      <p>
        {provider === "ChatGPT"
          ? "One review uses your ChatGPT plan allowance or credits. Output length varies."
          : "One request with up to 400 output tokens."}{" "}
        {provider === "ChatGPT"
          ? ""
          : provider === "Ollama"
            ? "Choose a local model. Cloud models can send measurements off this computer."
            : "Provider charges apply at your model’s rates."}
      </p>
      <details>
        <summary>Preview review prompt</summary>
        <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {input}
        </pre>
      </details>
      {reviewWait && <p role="status">{reviewWait}</p>}
      {provider !== "Ollama" && (
        <AllocationPanel
          key={provider}
          provider={provider}
          locked={busy}
          reserve={reserveSize(provider, input)}
          onReview={
            !reviewWait && model && (provider === "ChatGPT" ? connectionId : key)
              ? request
              : undefined
          }
        />
      )}
      {busy ? (
        <button onClick={() => controller.current?.abort()}>
          Stop request
        </button>
      ) : (
        provider === "Ollama" && (
          <button disabled={!model} onClick={request}>
            Send for review
          </button>
        )
      )}
      <p>{output}</p>
      {vote && review && (
        <>
          <p>
            Share only “{review.followup}”, your pilot name and{" "}
            {review.provider} / {review.model} with this network. This replaces
            your previous suggestion.
          </p>
          <button
            onClick={async () => {
              try {
                await api("review", { id: vote.id, ...review })
                await vote.refresh()
                notify("Suggestion shared")
              } catch (e) {
                notify(String(e))
              }
            }}
          >
            Share follow-up vote
          </button>
          <p>{status}</p>
        </>
      )}
    </details>
  )
}
export const pages = [
  "Research lab",
  "Briefing",
  "Missions",
  "Hangar",
  "Network",
  "Evidence",
  "Cadence",
  "Account",
]
function metricLabel(metric: Metric, value: number) {
  if (metric === "firstRepeats")
    return value + (value === 1 ? " first repeat" : " first repeats")
  if (metric === "stars")
    return value + (value === 1 ? " distinct star" : " distinct stars")
  if (metric === "unique")
    return value + (value === 1 ? " distinct window" : " distinct windows")
  if (metric === "reproduced")
    return (
      value +
      (value === 1 ? " reproduced first pass" : " reproduced first passes")
    )
  const noun =
    metric === "firsts"
      ? value === 1
        ? "first pass"
        : "first passes"
      : metric === "checks"
        ? value === 1
          ? "check"
          : "checks"
        : "pts"
  return value + " " + noun
}
const patchIcons = [Sunrise, ShieldCheck, Radio, AudioLines, Orbit, Telescope]
function PilotRecord({
  player,
  runs,
  inspect,
}: {
  player: string
  runs: Run[]
  inspect: (run: Run) => void
}) {
  const { next, points, title, patches, earned } = pilotProgress(runs, player)
  return (
    <details className="pilotProgress">
      <summary>
        <Award aria-hidden="true" /> {player} · Game rank {title} · {earned}/
        {patches.length} patches
      </summary>
      <div className="levelStatus">
        <strong>{points.toLocaleString()} lifetime points</strong>
        {next ? (
          <span>
            {(next[0] - points).toLocaleString()} pts to {next[1]}
          </span>
        ) : (
          <span>Highest game rank</span>
        )}
      </div>
      {next && (
        <progress
          aria-label={"Progress toward " + next[1]}
          value={points}
          max={next[0]}
        />
      )}
      <p>
        Game ranks use validated radio work across all campaigns and dates on
        this network. Select an earned patch to inspect its evidence.
      </p>
      <div className="patchGrid">
        {patches.map(({ name, goal, id }, i) => {
          const Icon = patchIcons[i]
          const run =
            id === undefined
              ? undefined
              : runs.find((r) => r.player === player && r.id === id)
          return (
            <button
              key={name}
              disabled={!run}
              onClick={() => run && inspect(run)}
            >
              <span className="patchIcon">
                <Icon aria-hidden="true" />
              </span>
              <span>
                <strong>{name}</strong>
                <span>{goal}</span>
                <span>
                  {run ? "Earned · Window #" + (run.id + 1) : "Locked"}
                </span>
              </span>
            </button>
          )
        })}
      </div>
      <p>
        Repeat checks use the same archived observation. Patches grant no points
        or research privileges.
      </p>
    </details>
  )
}
export function Expedition({
  coverage,
  focusHost,
  planRepeats,
  running,
  page,
  go,
  state,
}: {
  coverage: ReadonlyMap<string, Coverage>
  focusHost: (host: string) => void
  planRepeats: (packet: ReturnType<typeof registry>, source?: "Leaderboard") => void
  running: boolean
  page: string
  go: (p: string) => void
  state: ReturnType<typeof useResearch>
}) {
  const { network: n, refresh, offline } = state
  const [ship, change] = useState<Ship>(
    () =>
      JSON.parse(localStorage.getItem(workspaceKey("ship")) || "null") ||
      factory,
  )
  const [selected, select] = useState(-1),
    [notice, say] = useState(""),
    [busy, lock] = useState(false),
    [evidence, view] = useState<{
      id: number
      data: Float32Array
      result: Result
    } | null>(null)
  const timing = useMemo(
    () =>
      evidence ? peakTiming(evidence.data, evidence.result.channel) : null,
    [evidence],
  )
  const [user, username] = useState(""),
    [pass, password] = useState(""),
    [tab, open] = useState("Leaderboard")
  const [groupCode, setGroupCode] = useState("")
  const [days, period] = useState(0),
    [teams, groupByTeam] = useState(false)
  const [metric, setMetric] = useState<Metric>("points")
  const [boardCampaign, setBoardCampaign] = useState("")
  const [limit, setLimit] = useState(25)
  const [expandedLeader, expandLeader] = useState<string | null>(null)
  useEffect(() => {
    setLimit(25)
    expandLeader(null)
  }, [days, teams, metric, boardCampaign])
  const leaders =
    page === "Network" && tab === "Leaderboard"
      ? rankContributions(n.runs, days, teams, boardCampaign, metric)
      : []
  const placement = leaders.find(
    (r) => r.player === (teams ? n.team : n.player),
  )
  const firstRepeatIds = page === "Network" && tab === "Leaderboard" &&
    (metric === "firstRepeats" || expandedLeader !== null) && n.firstRepeatClaims && !offline
    ? verificationWindows(n, true).filter(id =>
        !boardCampaign || identity(id).campaign === boardCampaign)
    : []
  // A row follows the selected period as well as the campaign. Eligibility
  // still uses the entire network, including repeats outside this view.
  const expandedWindows = new Set(leaders.find(r => r.player === expandedLeader)?.windowIds)
  const rowRepeats = firstRepeatIds.filter(id => expandedWindows.has(id))
  const [comparison, display] = useState<{
    id: number
    result: Comparison
    scans: Scan[]
  } | null>(null)
  const jobs = Array.from({ length: total }, (_, id) => ({
    id,
    runs: [] as Run[],
    active: [] as Network["active"],
  }))
  for (const run of n.runs) jobs[run.id]?.runs.push(run)
  for (const lease of n.active) jobs[lease.id]?.active.push(lease)
  function prepareFirstRepeats(ids: number[]) {
    try {
      planRepeats(registry(ids.flatMap(id => jobs[id].runs)), "Leaderboard")
    } catch {
      say("Could not prepare first repeats. Refresh Network and try again.")
    }
  }
  const flagged = jobs.filter((j) => j.runs[0]?.result.hits),
    done = jobs.filter((j) => j.runs.length)
  const [campaign, switchCampaign] = useState("HIP 35136")
  const [stage, setStage] = useState("All")
  const [archiveFilter, setArchiveFilter] = useState("")
  const wide = archiveFilter === "no-control-100"
  const investigations = flagged
    .map((j) => ({
      ...j,
      comparison: archiveMatch(j.id, j.runs[0].result),
      qualifying: wide ? wideControlHits(j.id, j.runs[0].result) : [],
    }))
    .filter((j) => wide ? j.qualifying.length > 0 : !archiveFilter || j.comparison === archiveFilter)
  const queues = {
    All: investigations,
    "Needs first repeat": investigations.filter((j) => j.runs.length === 1),
    Repeated: investigations.filter((j) => j.runs.length > 1),
    "Open to me": investigations.filter(
      (j) =>
        j.runs.length + j.active.length < 4 &&
        ![...j.runs, ...j.active].some((r) => r.player === n.player),
    ),
  }
  const visibleInvestigations = queues[stage as keyof typeof queues]
  const openJobs = new Set(queues["Open to me"])
  const openInvestigations = visibleInvestigations.filter((job) =>
    openJobs.has(job),
  )
  const group = jobs.filter((j) => hostFor(j.id) === campaign)
  const free = group.filter((j) => !j.runs.length && !j.active.length)
  const job =
      jobs[selected] ||
      free[0] ||
      flagged.find(
        (j) =>
          hostFor(j.id) === campaign &&
          j.runs.length + j.active.length < 4 &&
          !j.runs.some((r) => r.player === n.player),
      ),
    mine =
      n.active.find((a) => a.player === n.player && a.id === selected) ||
      n.active.find((a) => a.player === n.player)
  const allow =
    job &&
    !job.runs.some((r) => r.player === n.player) &&
    (!job.runs.length
      ? !job.active.length
      : job.runs[0].result.hits && job.runs.length + job.active.length < 4)
  const probe = hulls[ship.id] + " / " + ship.name
  function edit(p: Partial<Ship>) {
    localStorage.setItem(workspaceKey("hull:" + ship.id), JSON.stringify(ship))
    const next: Ship =
      p.id === undefined
        ? { ...ship, ...p }
        : JSON.parse(
            localStorage.getItem(workspaceKey("hull:" + p.id)) || "null",
          ) || {
            ...factory,
            id: p.id,
          }
    localStorage.setItem(workspaceKey("hull:" + next.id), JSON.stringify(next))
    change(next)
    localStorage.setItem(workspaceKey("ship"), JSON.stringify(next))
  }
  function nav(p: string) {
    say("")
    go(p)
  }
  async function perform(fn: () => Promise<void>) {
    lock(true)
    say("")
    try {
      await fn()
    } catch (e) {
      say(String(e))
    } finally {
      await refresh()
      lock(false)
    }
  }
  async function launch(id: number) {
    const reservation =
      mine?.id === id
        ? mine
        : await claimWindow(
            api,
            n.player || (await api("pilot", {})).player,
            probe,
            { id },
          )
    if (!reservation) throw Error("Window unavailable.")
    const land = launchRoute(hostFor(id), {
      started: performance.now(),
      paint: ship.paint,
      engine: ship.light,
    })
    try {
      const arrival = new Promise<void>((resolve) =>
        setTimeout(resolve, flightDuration),
      )
      const [measurement] = await Promise.all([
        measureWithEvidence(id),
        refresh(),
        arrival,
      ])
      const points = await submitMeasurement(api, reservation, measurement.result)
      if ("scans" in measurement) {
        display({ id, ...measurement })
        nav("Cadence")
      } else {
        view({ id, ...measurement })
        nav("Evidence")
      }
      say("Measurement validated · +" + points + " points")
    } catch (e) {
      await api("stop", {
        id,
        probe: reservation.probe,
        expires: reservation.expires,
      }).catch(() => {})
      throw e
    } finally {
      land()
    }
  }
  useEffect(() => {
    document.querySelector(".console")?.scrollTo(0, 0)
  }, [page, busy])
  const close = () => {
    localStorage.setItem("briefed", "yes")
    nav("")
  }
  const inspect = (run: Run) =>
    perform(async () => {
      if ("host" in run.result) {
        display({
          id: run.id,
          result: run.result,
          scans: await pointings(run.id),
        })
        nav("Cadence")
        return
      }
      view({ id: run.id, result: run.result, data: await samples(run.id) })
      nav("Evidence")
    })
  useEffect(() => {
    if (!page.startsWith("Inspect/")) return
    const id = Number(page.slice(8))
    const run = n.runs.find((item) => item.id === id)
    if (run) {
      switchCampaign(hostFor(id))
      select(id)
      void inspect(run)
    } else {
      switchCampaign(hostFor(id))
      select(id)
      nav("Missions")
    }
  }, [page])
  if (!pages.includes(page)) return null
  return (
    <div className={"missionShade " + (page === "Briefing" ? "welcome" : "")}>
      <div className="console" role="dialog" aria-label={page}>
        <div className="cap">
          <small>
            <Radio /> LISTENER 1379 &nbsp; / &nbsp; {page.toUpperCase()}
          </small>
          <button disabled={busy} title="Close mission" onClick={close}>
            <X />
          </button>
        </div>
        {offline && <p role="alert">{offline}</p>}
        {notice && (
          <p className="notice" role="status">
            {notice}
          </p>
        )}
        {busy ? (
          <div className="launch">
            <Vessel ship={ship} launch />
            <h2>Transmitting…</h2>
          </div>
        ) : (
          <>
            {page === "Briefing" && (
              <div className="how">
                <h1>Start at the Sun</h1>
                <p>
                  Select any star to screen its planets using NASA catalog data.
                  Select several in a row to build a queue. Dotted lines show
                  active research only. Teal stars have results.
                </p>
                <p>
                  Amber targets favor small planets with Earth-like incident
                  energy. Blue targets have radio observations. Select one to
                  analyze a frequency window and share the result under your
                  pilot name.
                </p>
                <p>
                  Use AI setup before selecting targets to add model-based
                  reviews. Models suggest follow-up work. They do not establish
                  evidence of life.
                </p>
                <button className="primary" onClick={close}>
                  Explore the star cloud <ArrowRight />
                </button>
              </div>
            )}
            {page === "Hangar" && (
              <>
                <div className="tabs">
                  {hulls.map((h, i) => (
                    <button
                      className={i === ship.id ? "active" : ""}
                      key={h}
                      onClick={() => edit({ id: i })}
                    >
                      {h}
                    </button>
                  ))}
                </div>
                <div className="split">
                  <Vessel ship={ship} />
                  <div>
                    <small>HULL 0{ship.id + 1} / 06</small>
                    <h1>{hulls[ship.id]}</h1>
                    <p>
                      Drag to inspect. All six probes run the same analysis.
                    </p>
                    <label>
                      Call sign
                      <input
                        value={ship.name}
                        maxLength={18}
                        onChange={(e) => edit({ name: e.target.value })}
                      />
                    </label>
                    <label>
                      Decal
                      <input
                        value={ship.mark}
                        maxLength={6}
                        onChange={(e) => edit({ mark: e.target.value })}
                      />
                    </label>
                    {(["paint", "trim", "light"] as const).map((t) => (
                      <label key={t}>
                        {t}
                        <input
                          type="color"
                          value={ship[t]}
                          onChange={(e) => edit({ [t]: e.target.value })}
                        />
                      </label>
                    ))}
                    <button className="primary" onClick={() => nav("Missions")}>
                      Use this probe <ArrowRight />
                    </button>
                  </div>
                </div>
                <small>SHIP LOG</small>
                {n.runs
                  .filter(
                    (r) =>
                      r.player === n.player &&
                      r.probe.startsWith(hulls[ship.id] + " / "),
                  )
                  .map((r) => (
                    <button key={r.id} onClick={() => inspect(r)}>
                      {probeLabel(r.probe)} · {hostFor(r.id)} · Window{" "}
                      {r.id + 1} · {r.points} pts
                    </button>
                  ))}
              </>
            )}
            {page === "Research lab" && <Laboratory ReviewPanel={ReviewForm} />}
            {page === "Missions" && (
              <>
                <button onClick={() => nav("Research lab")}>
                  Research lab · Explore seven methods →
                </button>
                <div className="split">
                  <div>
                    <small>BREAKTHROUGH LISTEN &nbsp; / &nbsp; GBT</small>
                    <div className="tabs">
                      <select
                        aria-label="Radio target"
                        value={campaign}
                        onChange={(e) => {
                          switchCampaign(e.target.value)
                          select(-1)
                        }}
                      >
                        {["HIP 35136", ...targets].map((t) => (
                          <option key={t} value={t}>
                            {t} ·{" "}
                            {
                              jobs.filter(
                                (j) => hostFor(j.id) === t && j.runs.length,
                              ).length
                            }{" "}
                            / {t === "HIP 35136" ? count : 9}
                          </option>
                        ))}
                      </select>
                    </div>
                    <h1>{campaign}</h1>
                    <p>
                      {campaign === "HIP 35136"
                        ? "Search a five-minute recording for persistent peaks. Each square covers 256 channels."
                        : "Compare three target scans against three control pointings. Each square covers 100 MHz of archived turboSETI hits."}
                    </p>
                    <div
                      className="grid"
                      style={
                        campaign === "HIP 35136"
                          ? {}
                          : { gridTemplateColumns: "repeat(3,1fr)" }
                      }
                    >
                      {group.map((j) => (
                        <button
                          aria-label={"Window " + (j.id + 1)}
                          title={j.id < count ? band(j.id) : windowLabel(j.id)}
                          onClick={() => select(j.id)}
                          className={
                            (j.active.length
                              ? "working"
                              : j.runs[0]?.result.hits
                                ? "flag"
                                : j.runs.length
                                  ? "done"
                                  : "") + (job === j ? " focus" : "")
                          }
                          key={j.id}
                        />
                      ))}
                    </div>
                    <p className="legend">
                      Gray · open &nbsp; White · active &nbsp; Teal · checked
                      &nbsp; Amber · flagged
                    </p>
                  </div>
                  <div>
                    <button className="shipLink" onClick={() => nav("Hangar")}>
                      {probe} &nbsp; / &nbsp; Customize →
                    </button>
                    <Vessel ship={ship} />
                    {job && (
                      <>
                        <small>
                          WINDOW {job.id + 1} / {total}
                        </small>
                        <h2>
                          {job.id < count ? band(job.id) : windowLabel(job.id)}
                        </h2>
                        <p>
                          {job.active.length
                            ? "Assigned to " +
                              job.active.map((a) => a.player).join(", ")
                            : job.runs.length
                              ? job.runs.length + " completed analyses"
                              : job.id < count
                                ? "256 channels × 273 time samples"
                                : "6 archived hit lists"}
                        </p>
                        {job.runs[0] && (
                          <button onClick={() => inspect(job.runs[0])}>
                            Review evidence →
                          </button>
                        )}
                      </>
                    )}
                    {mine ? (
                      <>
                        <button
                          className="primary"
                          onClick={() => perform(() => launch(mine.id))}
                        >
                          Resume #{mine.id + 1}
                        </button>
                        <button
                          onClick={() =>
                            perform(() =>
                              api("stop", {
                                id: mine.id,
                                expires: mine.expires,
                                probe: mine.probe,
                              }),
                            )
                          }
                        >
                          Release window
                        </button>
                      </>
                    ) : (
                      <button
                        className="primary"
                        disabled={!allow || !!offline}
                        onClick={() => perform(() => launch(job.id))}
                      >
                        {allow
                          ? job.runs.length
                            ? "Verify measurement"
                            : "Deploy probe"
                          : "Unavailable"}
                        <ArrowRight />
                      </button>
                    )}
                    {selected >= 0 && (
                      <button onClick={() => select(-1)}>Next available</button>
                    )}
                    <p>
                      Free browser compute · No API key needed. Results and
                      pilot names appear on this server’s leaderboard.
                    </p>
                  </div>
                </div>
                <div className="tabs">
                  <button onClick={() => nav("Account")}>
                    {n.player || "Sign in or fly as guest"}
                  </button>
                  <button onClick={() => nav("Network")}>Network</button>
                  <button onClick={() => nav("Briefing")}>
                    Mission briefing
                  </button>
                </div>
              </>
            )}
            {page === "Cadence" && comparison && (
              <>
                <h1>{windowLabel(comparison.id)}</h1>
                <p>{describe(comparison.id, comparison.result)}</p>
                <p>
                  Initial hits need S/N ≥ 10 and absolute drift 0.01–4 Hz/s.
                  Look for recurrence in both later target scans within 200 Hz
                  of a linear drift prediction and 0.15 Hz/s of the original
                  drift. Reject repeats within 600 Hz of the original or
                  predicted frequency in any control.
                </p>
                <p>
                  Interference can survive these filters. Remaining hits are for
                  follow-up only. Absence from a published list does not
                  establish an empty sky.
                </p>
                <RadioChecks id={comparison.id} />
                <DriftPlot
                  key={comparison.id}
                  scans={comparison.scans}
                  id={comparison.id}
                  retained={comparison.result.hits}
                />
                {comparison.result.hits > 0 && (
                  <Interference
                    key={comparison.id}
                    id={comparison.id}
                    scans={comparison.scans}
                  />
                )}
                {comparison.scans.map((scan, i) => (
                  <div className="record" key={scan.file}>
                    <span>
                      {i % 2 ? "Control" : "Target"} · {scan.target}
                    </span>
                    <span>
                      MJD {scan.mjd.toFixed(6)} · {scan.hits.length} rows
                    </span>
                  </div>
                ))}
                <p>
                  Green Bank Telescope · RA {comparison.scans[0].ra} · Dec{" "}
                  {comparison.scans[0].dec} · Row totals include 20 kHz of
                  padding per edge.
                </p>
                <a href={archive} target="_blank" rel="noreferrer">
                  Price et al. · Source archive
                </a>{" "}
                ·{" "}
                <a
                  download={"window-" + comparison.id + ".json"}
                  href={"/api/cadence/" + comparison.id}
                >
                  Download hit lists
                </a>
                <p>
                  <a
                    download={"evidence-" + (comparison.id + 1) + ".json"}
                    href={networkPath("evidence/" + comparison.id)}
                  >
                    Download evidence and provenance
                  </a>
                </p>
                <EvidenceCheck
                  key={comparison.id}
                  id={comparison.id}
                  network={n}
                />
                <Review
                  key={"cadence-" + comparison.id + "-" + n.player}
                  id={comparison.id}
                  result={comparison.result}
                  canShare={jobs[comparison.id].runs.some(
                    (r) => r.player === n.player,
                  )}
                  refresh={refresh}
                />
                <button
                  className="primary"
                  onClick={() => {
                    switchCampaign(comparison.result.host)
                    select(-1)
                    nav("Missions")
                  }}
                >
                  Next window <ArrowRight />
                </button>
                <button onClick={() => nav("Network")}>View network</button>
              </>
            )}
            {page === "Evidence" && evidence && timing && (
              <div className="split">
                <div>
                  <small>HIP 35136 / WINDOW {evidence.id + 1}</small>
                  <h1>
                    {evidence.result.hits
                      ? "Follow-up needed"
                      : "No persistent peak"}
                  </h1>
                  <Waterfall key={evidence.id} {...evidence} peak={timing} />
                  <p>Green Bank Telescope · RA 108.9586° · Dec +47.2389°</p>
                  <p>
                    High to low frequency → &nbsp; Time ↓ &nbsp; Brightness
                    shows power
                  </p>
                  <p>{band(evidence.id)} · MJD 57563.808588 · 1.074 s/sample</p>
                  <a
                    href={"/api/data/" + evidence.id}
                    download={"hip-" + evidence.id + ".f32"}
                  >
                    Download samples
                  </a>{" "}
                  · <a href={source}>Original filterbank</a>
                  <p>
                    <a
                      download={"evidence-" + (evidence.id + 1) + ".json"}
                      href={networkPath("evidence/" + evidence.id)}
                    >
                      Download evidence and provenance
                    </a>
                  </p>
                </div>
                <div>
                  <small>
                    <ShieldCheck /> PERSISTENT-1
                  </small>
                  <h2>{evidence.result.frequency.toFixed(6)} MHz</h2>
                  <p>
                    Peak robust score {evidence.result.score} ·{" "}
                    {evidence.result.persistent} / 273 rows above threshold ·{" "}
                    {evidence.result.hits} qualifying channels
                  </p>
                  <p>
                    We flag a channel when its mean normalized power scores at
                    least 8 robust deviations above the median and its power
                    exceeds 1.25× the row median in at least 60% of samples.
                  </p>
                  <p>
                    Interference is a likely explanation for peaks. No
                    off-target comparison is available. These 2.86 kHz bins
                    cannot resolve fine drift or establish extraterrestrial
                    origin.
                  </p>
                  <Review
                    key={"power-" + evidence.id + "-" + n.player}
                    result={evidence.result}
                    timing={timing}
                    id={evidence.id}
                    canShare={jobs[evidence.id].runs.some(
                      (r) => r.player === n.player,
                    )}
                    refresh={refresh}
                  />
                  <EvidenceCheck
                    key={evidence.id}
                    id={evidence.id}
                    network={n}
                  />
                  <button
                    className="primary"
                    onClick={() => {
                      select(-1)
                      nav("Missions")
                    }}
                  >
                    Next window <ArrowRight />
                  </button>
                  <button onClick={() => nav("Network")}>View network</button>
                </div>
              </div>
            )}
            {page === "Network" && (
              <>
                <h1>Research network</h1>
                {loopback && (
                  <section>
                    <p>
                      {publicMode
                        ? "Public beta · Radio results go to the shared leaderboard. Your AI session stays on this computer."
                        : "Local only · Join the public beta in this tab to share new radio results, pilot, team and probe names. Previous work and AI text stay private."}
                    </p>
                    <button disabled={busy || running} onClick={switchNetwork}>
                      {publicMode ? "Return to local" : "Join public beta"}
                    </button>
                    <p>
                      {running
                        ? "Finish scanning to switch networks."
                        : "Switching reloads this tab and turns off AI reviews. Each network has its own pilot account."}
                    </p>
                  </section>
                )}
                <p>
                  {done.length} / {total} windows checked · {n.active.length}{" "}
                  active probes · {n.leaderboard.length} contributors ·{" "}
                  {flagged.length} flagged windows
                </p>
                <div className="tabs">
                  {["Leaderboard", "Investigations", "History", "Active"].map(
                    (t) => (
                      <button
                        key={t}
                        className={tab === t ? "active" : ""}
                        onClick={() => open(t)}
                      >
                        {t}
                      </button>
                    ),
                  )}
                  <button onClick={() => nav("Account")}>
                    {n.player || "Account"}
                  </button>
                </div>
                {tab === "Leaderboard" && (
                  <>
                    {n.player && (
                      <PilotRecord
                        key={n.player}
                        player={n.player}
                        runs={n.runs}
                        inspect={inspect}
                      />
                    )}
                    <p>
                      10 points per validated first pass. 25 per independent
                      account repeating a flagged window. Repetition confirms
                      the calculation only.
                    </p>
                    <div className="tabs">
                      <button
                        className={!teams ? "active" : ""}
                        onClick={() => groupByTeam(false)}
                      >
                        Pilots
                      </button>
                      <button
                        className={teams ? "active" : ""}
                        onClick={() => groupByTeam(true)}
                      >
                        Teams
                      </button>
                      {[0, 7, 30].map((d) => (
                        <button
                          key={d}
                          className={days === d ? "active" : ""}
                          onClick={() => period(d)}
                        >
                          {d ? d + " days" : "All time"}
                        </button>
                      ))}
                    </div>
                    <div className="tabs">
                      <label>
                        Rank by{" "}
                        <select
                          value={metric}
                          onChange={(e) => setMetric(e.target.value as Metric)}
                        >
                          <option value="points">Points</option>
                          <option value="unique">Distinct windows</option>
                          <option value="stars">Distinct stars</option>
                          <option value="reproduced">
                            Reproduced first passes
                          </option>
                          <option value="firsts">First passes</option>
                          <option value="checks">Repeat checks</option>
                          <option value="firstRepeats">First repeat checks</option>
                        </select>
                      </label>
                      <label>
                        Campaign{" "}
                        <select
                          aria-label="Leaderboard campaign"
                          value={boardCampaign}
                          onChange={(e) => setBoardCampaign(e.target.value)}
                        >
                          <option value="">All campaigns</option>
                          {campaigns.map((c) => (
                            <option key={c.name} value={c.name}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    {metric === "stars" && (
                      <p>
                        Each radio target counts once per {teams ? "team" : "pilot"}.
                        A single window covers only part of an observation.
                        Open the windows to center the map without launching a probe.
                      </p>
                    )}
                    {metric === "unique" && (
                      <p>
                        Each window counts once per {teams ? "team" : "pilot"}{" "}
                        in this view. Repeats add no new sky coverage.
                      </p>
                    )}
                    {metric === "firstRepeats" && (
                      <>
                        <p>
                          The first different pilot to repeat a flagged calculation
                          earns this distinction. The repeat date sets the period.
                          Tied timestamps share credit. No extra points or new
                          telescope data.
                        </p>
                        {firstRepeatIds.length > 0 && (
                          <>
                            <button
                              disabled={busy || running || !!mine}
                              onClick={() => prepareFirstRepeats(firstRepeatIds)}
                            >
                              Plan first repeats · {firstRepeatIds.length}
                            </button>
                            <p>
                              All unclaimed flags open to you in this campaign,
                              regardless of age. Review them before launching probes.
                            </p>
                          </>
                        )}
                      </>
                    )}
                    {metric === "reproduced" && (
                      <p>
                        Each first pass counts once after a different pilot
                        account repeats its calculation. Both submissions must
                        fall within the selected period. A repeat uses the same
                        telescope data.
                      </p>
                    )}
                    {teams && (
                      <button onClick={() => nav("Account")}>
                        {n.team ? "Your team · " + n.team : "Join a team"} →
                      </button>
                    )}
                    {placement && (
                      <p role="status">
                        {teams ? "Your team" : "Your rank"} · #{placement.rank}{" "}
                        of {leaders.length} · {placement.player} ·{" "}
                        {metricLabel(metric, placement[metric])}
                      </p>
                    )}
                    {leaders.slice(0, limit).map((r) => (
                      <div className="record" key={r.player}>
                        #{r.rank} {r.player}
                        <span>
                          {(metric === "unique" || metric === "stars" || metric === "reproduced" || metric === "firstRepeats") && (
                            <>{metricLabel(metric, r[metric])} · </>
                          )}
                          {metricLabel("firsts", r.firsts)} ·{" "}
                          {metricLabel("checks", r.checks)} · {r.points} pts
                        </span>
                        <button
                          aria-expanded={expandedLeader === r.player}
                          aria-label={"Windows for " + r.player}
                          onClick={() =>
                            expandLeader(
                              expandedLeader === r.player ? null : r.player,
                            )
                          }
                        >
                          {expandedLeader === r.player
                            ? "Hide windows"
                            : "View windows"}{" "}
                          · {r.windowIds.length}
                        </button>
                        {expandedLeader === r.player &&
                          !teams &&
                          r.player !== n.player && (
                            <PilotRecord
                              player={r.player}
                              runs={n.runs}
                              inspect={inspect}
                            />
                          )}
                        {expandedLeader === r.player && (
                          <div className="rankWindows">
                            {rowRepeats.length > 0 && (
                              <button
                                disabled={busy || running || !!mine}
                                onClick={() => prepareFirstRepeats(rowRepeats)}
                              >
                                Plan first repeats for {r.player} · {rowRepeats.length}
                              </button>
                            )}
                            {metric === "stars" && r.hosts.map(([host, count]) => (
                              <button key={host} onClick={() => focusHost(host)}>
                                Center on {host} · {count} {count === 1 ? "window" : "windows"}
                              </button>
                            ))}
                            {r.windowIds.map((id) => (
                              <button
                                key={id}
                                onClick={() => inspect(jobs[id].runs[0])}
                              >
                                {hostFor(id)} · #{id + 1}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                    {leaders.length > limit && (
                      <button onClick={() => setLimit(limit + 25)}>
                        Show more · {limit} of {leaders.length}
                      </button>
                    )}
                    {!leaders.length && <p>No submissions in this view yet.</p>}
                  </>
                )}
                {tab === "Active" && (
                  <>
                    {offline ? (
                      <p>Live reservations unavailable.</p>
                    ) : !n.active.length ? (
                      <p>No active reservations.</p>
                    ) : (
                      <>
                        <p>
                          Updated about every 18 seconds while visible.
                          Centering the map does not launch a probe.
                        </p>
                        {[...coverage]
                          .filter(([, row]) => row.probes)
                          .sort(([, a], [, b]) => b.probes - a.probes)
                          .map(([host, row]) => (
                            <section key={host} aria-label={host + " activity"}>
                              <div className="record">
                                <strong>{host}</strong>
                                <span>{fleetSummary(row)}</span>
                                <button onClick={() => focusHost(host)}>
                                  Center on {host}
                                </button>
                              </div>
                              {n.active
                                .filter((r) => hostFor(r.id) === host)
                                .map((r) => (
                                  <p key={r.player + ":" + r.id}>
                                    #{r.id + 1} ·{" "}
                                    {jobs[r.id].runs.length
                                      ? "Repeat check"
                                      : "First pass"}{" "}
                                    · {r.player} · {probeLabel(r.probe)}
                                  </p>
                                ))}
                            </section>
                          ))}
                      </>
                    )}
                  </>
                )}
                {tab === "Investigations" && (
                  <>
                    <p>
                      Validated threshold crossings need checks. Each check
                      repeats the same data. Terrestrial interference remains
                      possible.
                    </p>
                    <label>
                      Archive comparison{" "}
                      <select
                        aria-label="Archive comparison"
                        value={archiveFilter}
                        onChange={(e) => setArchiveFilter(e.target.value)}
                      >
                        <option value="">All flags</option>
                        <option value="unmatched">No close match</option>
                        <option value="no-control-100">No control within ±100 Hz</option>
                        <option value="matched">Close match</option>
                        <option value="unknown">Comparison unavailable</option>
                      </select>
                    </label>
                    {wide && (
                      <p role="status">
                        Cadence only. Each frequency shown has zero control matches
                        within ±100 Hz in the other sequences. Check the wider
                        ±600 Hz counts for possible interference. Repeats and
                        downloads cover the entire window.
                      </p>
                    )}
                    <details>
                      <summary>How close matches are counted</summary>
                      <p>
                        For HIP 35136, a close match means the peak frequency
                        passed in either earlier HIP 28267 pointing. These
                        observations were taken at different times. For cadence,
                        every retained hit must have another control within ±10
                        Hz. One hit without a match puts the window in No close
                        match. Missing comparisons are separate. These filters
                        do not determine the source of a signal.
                      </p>
                    </details>
                    <div className="tabs">
                      {Object.entries(queues).map(([name, items]) => (
                        <button
                          key={name}
                          className={stage === name ? "active" : ""}
                          aria-pressed={stage === name}
                          onClick={() => setStage(name)}
                        >
                          {name} · {items.length}
                        </button>
                      ))}
                    </div>
                    {openInvestigations.length > 0 && (
                      <>
                        <button
                          disabled={busy || running || !!offline || !!mine}
                          onClick={() => {
                            try {
                              planRepeats(
                                registry(
                                  openInvestigations.flatMap((job) => job.runs),
                                ),
                              )
                            } catch {
                              say(
                                "Could not prepare these checks. Refresh Network and try again.",
                              )
                            }
                          }}
                        >
                          Plan repeats in star cloud ·{" "}
                          {openInvestigations.length}
                        </button>
                        <p>
                          {running || mine
                            ? "Finish current work before planning repeats."
                            : "Only flags open to you in this view. Review the list before launching probes."}
                        </p>
                      </>
                    )}
                    {!visibleInvestigations.length ? (
                      <p>No windows in this view.</p>
                    ) : (
                      <button
                        disabled={busy}
                        onClick={() =>
                          perform(() =>
                            downloadRegistry(
                              visibleInvestigations.flatMap((j) => j.runs),
                              "listener-investigations.json",
                            ),
                          )
                        }
                      >
                        Download filtered registry ·{" "}
                        {visibleInvestigations.length}
                      </button>
                    )}
                    {visibleInvestigations.map((j) => (
                      <div className="record" key={j.id}>
                        <small>{archiveLabels[j.comparison]}</small>
                        {cases.has(j.id) && (
                          <small>
                            {stageLabels[cases.get(j.id)!.at(-1)!.stage]}
                          </small>
                        )}
                        <button onClick={() => inspect(j.runs[0])}>
                          {hostFor(j.id)} · #{j.id + 1} ·{" "}
                          {!wide && <>{j.runs[0].result.frequency?.toFixed(4)} MHz · </>}
                          {j.runs[0].player}
                        </button>
                        {j.qualifying.map((hit, index) => (
                          <p key={index} style={{ flexBasis: "100%" }}>
                            <strong>{hit.frequencyMHz.toFixed(6)} MHz</strong>
                            {" · "}Drift {hit.driftHzPerSecond} Hz/s · S/N {hit.snr.toFixed(2)}
                            <br />
                            Control matches within ±600 Hz · {hit.controlMatchesWithin600Hz}
                          </p>
                        ))}
                        {wide && (
                          <button onClick={() => focusHost(hostFor(j.id))}>
                            Center on {hostFor(j.id)}
                          </button>
                        )}
                        {!j.runs.some((r) => r.player === n.player) &&
                          j.runs.length + j.active.length < 4 &&
                          !mine && (
                            <button onClick={() => perform(() => launch(j.id))}>
                              Run check · +25
                            </button>
                          )}
                        <button
                          onClick={() => {
                            switchCampaign(hostFor(j.id))
                            select(j.id)
                            nav("Missions")
                          }}
                        >
                          {j.runs.length - 1}/3 checks →
                        </button>
                      </div>
                    ))}
                  </>
                )}
                {tab === "History" && (
                  <>
                    {!n.runs.length && <p>No completed windows yet.</p>}
                    {!!n.runs.length && (
                      <>
                        <p>
                          {done.length} distinct windows · {flagged.length}{" "}
                          flagged ·{" "}
                          {done.filter((j) => j.runs.length > 1).length} checked
                          again. Export the latest loaded results from this
                          network without pilot names, teams or AI reviews.
                        </p>
                        <button
                          disabled={busy}
                          onClick={() =>
                            perform(() =>
                              downloadRegistry(
                                n.runs,
                                "listener-registry.json",
                              ),
                            )
                          }
                        >
                          Download radio registry
                        </button>
                        <p>
                          Open Research lab → Radio registry to check this file.
                          To verify offline, run{" "}
                          <code>
                            node verify-registry.mjs listener-registry.json
                          </code>{" "}
                          in the local app folder with the recording available.
                        </p>
                      </>
                    )}
                    {n.runs
                      .slice()
                      .reverse()
                      .map((r) => (
                        <button
                          key={r.id + r.player}
                          onClick={() => inspect(r)}
                        >
                          {hostFor(r.id)} · #{r.id + 1} · {probeLabel(r.probe)}{" "}
                          · {r.player} · {new Date(r.at).toLocaleString()}
                        </button>
                      ))}
                  </>
                )}
                <button className="primary" onClick={() => nav("Missions")}>
                  Find research <ArrowRight />
                </button>
                <p>
                  <a
                    href="https://github.com/aarontjoseph/listener-1379"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Contribute on GitHub
                  </a>{" "}
                  ·{" "}
                  <a href="/listener-source.tar.gz" download>
                    Download source code · AGPL v3
                  </a>
                  {" · "}
                  <a href="/campaigns.json" download>
                    Download campaign manifest
                  </a>
                </p>
              </>
            )}
            {page === "Account" && (
              <>
                <h1>{n.player || "Pilot account"}</h1>
                <p>
                  Use pseudonyms for your pilot, team and probe.{" "}
                  <a href="/privacy.html" target="_blank" rel="noreferrer">
                    Public data and privacy
                  </a>
                </p>
                {n.player ? (
                  <>
                    <p>
                      Guest identities stay in this browser for up to 30 days.
                      Signing out loses guest access. Registered pilots can sign
                      in again. Scores stay with the original identity.
                    </p>
                    <h2>
                      {n.team ? "Team · " + n.team : "Join a research team"}
                    </h2>
                    <p>
                      Teams are public groups open to anyone with the same code.
                      Use 3–20 letters, digits, underscores or hyphens. Only
                      future submissions count toward your new team. Affiliation
                      is self-reported.
                    </p>
                    <input
                      aria-label="Team code"
                      placeholder="Team code"
                      maxLength={20}
                      value={groupCode}
                      onChange={(e) => setGroupCode(e.target.value)}
                    />
                    <div className="tabs">
                      <button
                        disabled={groupCode.length < 3}
                        onClick={() =>
                          perform(async () => {
                            await api("team", { team: groupCode })
                            setGroupCode("")
                          })
                        }
                      >
                        {n.team ? "Switch team" : "Join team"}
                      </button>
                      {n.team && (
                        <button
                          onClick={() =>
                            perform(() => api("team", { team: "" }))
                          }
                        >
                          Leave team
                        </button>
                      )}
                    </div>
                    <button onClick={() => perform(() => api("logout", {}))}>
                      Sign out
                    </button>
                  </>
                ) : (
                  <>
                    <p>
                      Fly as a guest by deploying a probe or register first to
                      keep your score across devices. Your call sign is public
                      on this server.
                    </p>
                    <input
                      placeholder="Call sign"
                      value={user}
                      onChange={(e) => username(e.target.value)}
                    />
                    <input
                      placeholder="Passphrase (10+ characters)"
                      type="password"
                      value={pass}
                      onChange={(e) => password(e.target.value)}
                    />
                    <div className="tabs">
                      {[false, true].map((register) => (
                        <button
                          key={String(register)}
                          onClick={() =>
                            perform(async () => {
                              await api("account", {
                                name: user,
                                password: pass,
                                register,
                              })
                              password("")
                              nav("Missions")
                            })
                          }
                        >
                          {register ? "Register" : "Sign in"}
                        </button>
                      ))}
                    </div>
                  </>
                )}
                <button className="primary" onClick={() => nav("Missions")}>
                  Missions →
                </button>
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}
