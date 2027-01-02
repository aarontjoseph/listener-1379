import { count, rows as powerRows, width as powerWidth } from "./science.mjs"
import { createProbe } from "./compute.mjs"
import { scope, contains, identity } from "./campaigns.mjs"
import { hostFor, nextPrimary, parseRadioPlan, section, total } from "./cadence.mjs"
import { pathToFileURL } from "node:url"
import {
  existsSync,
  readFileSync,
  writeFileSync,
  openSync,
  closeSync,
  fsyncSync,
  linkSync,
  unlinkSync,
  statSync,
  accessSync,
  constants,
} from "node:fs"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { randomBytes } from "node:crypto"
import { checkedPoints, createPacket } from "./replay.mjs"
import { archiveMatch, controlReason, matchesRepeat, prioritizeControls } from "./radio-review.ts"
import { campaignCoverage, systemPlan, teamFirstPasses, verificationWindows } from "./standings.ts"
import { registryFlags, registry } from "./registry.mjs"
import { fleetSelection } from "./fleet-report.mjs"

// Only use the validated window IDs and measurement predicates. The report
// cannot direct a download, name a pilot, or authorize a repeat.
function readSelection(file, inScope) {
  try {
    const stat = statSync(file)
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw Error()
    const packet = JSON.parse(readFileSync(file, "utf8"))
    return new Map(
      [...registryFlags(packet)].filter(
        ([id]) => inScope(id),
      ),
    )
  } catch {
    throw Error(
      "Invalid VERIFY_REGISTRY. Use a compatible radio registry up to 2 MiB.",
    )
  }
}

class Rejection extends Error {
  constructor(action, status) {
    super("Server rejected " + action + " (" + status + ")")
    this.status = status
  }
}

export async function work({
  plan = false,
  origin = "http://127.0.0.1:5190",
  limit = 1,
  observationBudget,
  slots = 1,
  team,
  continuous = false,
  newFlagsOnly = false,
  firstRepeatOnly = false,
  minutes,
  host,
  targetPlan,
  campaign,
  verify = false,
  verifyTeam,
  controlPriority = false,
  verifyWindow,
  verifyRegistry,
  verifyFleet,
  verifyFilter = "all",
  stopOnFlag = false,
  replayDir,
  registryDir,
  sessionFile,
  signal,
  finishSignal,
  onValidated,
  log = console.log,
} = {}) {
  const target = new URL(origin)
  const range = scope(campaign)
  if (!range) throw Error("Unknown CAMPAIGN.")
  let allowed
  if (targetPlan !== undefined) {
    try {
      const stat = statSync(targetPlan)
      if (!stat.isFile() || stat.size > 4096) throw Error()
      allowed = parseRadioPlan(readFileSync(targetPlan, "utf8"))
    } catch {
      throw Error("Invalid TARGET_PLAN. Use an unchanged radio targets file up to 4 KiB.")
    }
    if (host) throw Error("Use TARGET_PLAN or TARGET_STAR, not both.")
  }
  const accepts = name => allowed ? allowed.has(name) : !host || host === name
  const inScope = id => contains(range, id) && accepts(hostFor(id))
  if (
    host &&
    !Array.from({ length: range.end - range.start }, (_, i) =>
      hostFor(i + range.start),
    ).includes(host)
  )
    throw Error("Unknown radio target for this campaign.")
  if (
    target.origin !== origin.replace(/\/$/, "") ||
    (target.protocol !== "https:" &&
      !(
        target.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(target.hostname)
      ))
  )
    throw Error("Use an HTTPS origin or HTTP loopback.")
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 400)
    throw Error("Set WINDOWS to 1–400.")
  if (observationBudget !== undefined &&
      (!Number.isSafeInteger(observationBudget) || observationBudget < 1))
    throw Error("Set OBSERVATION_BYTES to a positive whole number.")
  if (!Number.isInteger(slots) || slots < 1 || slots > 3)
    throw Error("Set PROBES to 1–3.")
  if (
    minutes !== undefined &&
    (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 1440)
  )
    throw Error("Set RUN_MINUTES to 1–1440 or leave it unset.")
  // Some platforms pause the monotonic clock during system sleep.
  const duration = minutes === undefined ? Infinity : minutes * 60000
  const deadline = performance.now() + duration
  const wallDeadline = Date.now() + duration
  // A graceful stop closes the launch window without cancelling claims
  // already sent, receipt recovery, or the final evidence export.
  const remainingMs = () =>
    finishSignal?.aborted
      ? 0
      : Math.max(
          0,
          Math.min(deadline - performance.now(), wallDeadline - Date.now()),
        )
  const wake =
    signal && finishSignal
      ? AbortSignal.any([signal, finishSignal])
      : (finishSignal ?? signal)
  async function waitForLaunch(ms) {
    try {
      await delay(Math.min(ms, Math.ceil(remainingMs())), undefined, {
        signal: wake,
      })
    } catch (error) {
      signal?.throwIfAborted()
      if (!finishSignal?.aborted) throw error
    }
  }
  if (![false, true, "priority"].includes(verify))
    throw Error("Set VERIFY to 0, 1 or priority.")
  const exact = verifyWindow !== undefined
  if (typeof controlPriority !== "boolean" || (controlPriority && (!verify || exact)))
    throw Error("CONTROL_PRIORITY=1 requires VERIFY=1 or priority and no VERIFY_WINDOW.")
  const teamScope = verifyTeam !== undefined
  if (teamScope && (verify !== true || exact || typeof verifyTeam !== "string" ||
      !/^[a-zA-Z0-9_-]{3,20}$/.test(verifyTeam)))
    throw Error("VERIFY_TEAM requires a valid team code, VERIFY=1 and no VERIFY_WINDOW.")
  const originalTeam = verifyTeam?.toUpperCase()
  const fleet = verifyFleet !== undefined
  if (fleet && (verify !== true || firstRepeatOnly !== true || exact ||
      verifyRegistry !== undefined || continuous))
    throw Error("VERIFY_FLEET requires VERIFY=1, FIRST_REPEAT_ONLY=1, no other repeat file or window and WAIT_FOR_WORK off.")
  if (typeof firstRepeatOnly !== "boolean" || (firstRepeatOnly && !verify))
    throw Error("FIRST_REPEAT_ONLY=1 requires VERIFY=1 or priority. Set 0 to disable.")
  const maxAssignments = firstRepeatOnly ? 2 : 4
  if (
    typeof newFlagsOnly !== "boolean" ||
    (newFlagsOnly && (!continuous || verify !== true || !(minutes >= 2) ||
      exact || verifyRegistry !== undefined))
  )
    throw Error(
      "NEW_FLAGS_ONLY=1 requires VERIFY=1, WAIT_FOR_WORK=1, RUN_MINUTES of at least 2 and no fixed window or registry. Set 0 to disable.",
    )
  const filtered = verifyFilter !== "all"
  if (verifyRegistry !== undefined && (verify !== true || exact || continuous))
    throw Error(
      "VERIFY_REGISTRY requires VERIFY=1, no VERIFY_WINDOW and WAIT_FOR_WORK off.",
    )
  const selection = fleet
    ? fleetSelection(verifyFleet, inScope)
    : verifyRegistry === undefined
      ? null
      : readSelection(verifyRegistry, inScope)
  const selectionName = fleet ? "VERIFY_FLEET" : "VERIFY_REGISTRY"
  const scoped = controlPriority || teamScope || firstRepeatOnly || newFlagsOnly || filtered || selection !== null ||
    (!!allowed && !!verify)
  if (
    filtered &&
    (!verify ||
      exact ||
      !["matched", "unmatched", "unknown", "no-control-100"].includes(verifyFilter))
  )
    throw Error(
      "VERIFY_FILTER needs matched, unmatched, unknown or no-control-100 with VERIFY=1 or priority and no VERIFY_WINDOW.",
    )
  if (
    exact &&
    (verify !== true ||
      limit !== 1 ||
      continuous ||
      !Number.isSafeInteger(verifyWindow) ||
      !inScope(verifyWindow - 1))
  )
    throw Error(
      "VERIFY_WINDOW needs a window number in the selected campaign and target, VERIFY=1, WINDOWS=1 and WAIT_FOR_WORK off.",
    )
  if (
    ![false, true, "unmatched", "no-control-100"].includes(stopOnFlag) ||
    (stopOnFlag && verify === true)
  )
    throw Error(
      "Use STOP_ON_FLAG=1, unmatched or no-control-100 with first passes or priority, or 0 to disable.",
    )
  for (const [setting, directory] of [
    ["FLAG_REPLAY_DIR", replayDir],
    ["REGISTRY_DIR", registryDir],
  ]) {
    if (directory === undefined) continue
    try {
      if (typeof directory !== "string" || !statSync(directory).isDirectory())
        throw Error()
      accessSync(directory, constants.W_OK)
    } catch {
      throw Error("Set " + setting + " to an existing writable folder.")
    }
  }
  if (continuous && !sessionFile)
    throw Error("Continuous work requires a persistent session.")
  if (team && !/^[a-zA-Z0-9_-]{3,20}$/.test(team))
    throw Error("Invalid team code.")
  let cookie = "",
    savedPlayer
  if (sessionFile && existsSync(sessionFile)) {
    let saved
    try {
      saved = JSON.parse(readFileSync(sessionFile, "utf8"))
    } catch {
      // Node's JSON diagnostics can include fragments of the private session.
      throw Error(
        "Cannot read the private worker session. Check WORKER_SESSION.",
      )
    }
    if (
      saved?.origin !== target.origin ||
      (saved.player !== undefined &&
        (typeof saved.player !== "string" || !saved.player.trim())) ||
      typeof saved.cookie !== "string" ||
      !/^(?:__Host-)?listener=[a-f0-9]{48}$/.test(saved.cookie)
    )
      throw Error("Worker session belongs to a different origin or is invalid.")
    cookie = saved.cookie
    savedPlayer = saved.player
  }
  let halted = false
  let cadences, charged = 0, budgetStop = false
  const sizes = new Map()
  function observationSize(id) {
    if (id < count) return powerRows * powerWidth * Float32Array.BYTES_PER_ELEMENT
    if (!sizes.has(id)) {
      cadences ??= JSON.parse(readFileSync(new URL("./cadences.json", import.meta.url), "utf8"))
      sizes.set(id, Buffer.byteLength(JSON.stringify(section(cadences, id))))
    }
    return sizes.get(id)
  }
  const exhausted = Error("Observation budget reached.")
  function stopForBudget(detail) {
    if (budgetStop) return
    halted = budgetStop = true
    log({ stoppedOnObservationBudget: true, observationBudget, chargedBytes: charged, ...detail })
  }
  // Before a lease exists, only the smallest possible payload is known.
  // Use that lower bound to avoid creating pilots or polling forever when
  // even the cheapest window in the selected scope cannot fit.
  let minimumBytes = Infinity
  function affordableSlots() {
    if (observationBudget === undefined) return slots
    const possible = Math.floor((observationBudget - charged) / minimumBytes)
    if (!possible) stopForBudget({ minimumObservationBytes: minimumBytes })
    return Math.min(slots, possible)
  }
  let capacity = slots
  // Only scheduling polls share a snapshot. Lost writes, lease cleanup and
  // registry exports always ask for a fresh, complete history.
  let snapshot
  async function attempt(action, body, cleanup) {
    // Finish leases already held, including any necessary receipt recovery.
    if (action === "claim" && (halted || !capacity || !remainingMs() || !affordableSlots()))
      return { id: null }
    // Debit synchronously before every attempt, including retries. A lost
    // response may already have transferred the full observation.
    if (observationBudget !== undefined &&
        (action.startsWith("data/") || action.startsWith("cadence/"))) {
      const bytes = observationSize(Number(action.split("/")[1]))
      if (budgetStop || bytes > observationBudget - charged) {
        stopForBudget({ nextObservationBytes: bytes })
        throw exhausted
      }
      charged += bytes
    }
    const timeout = AbortSignal.timeout(cleanup ? 5000 : 30000)
    const polling = action === "poll"
    const previous = polling ? snapshot : undefined
    const headers = { "Content-Type": "application/json", cookie }
    if (polling) {
      headers["X-Listener-Runs"] = previous?.cursor ?? "start"
      headers["X-Listener-View"] = "worker"
      if (previous?.etag) headers["If-None-Match"] = previous.etag
    }
    const res = await fetch(target.origin + "/api/" + (polling ? "state" : action), {
      method: body ? "POST" : "GET",
      redirect: "error",
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: cleanup || !signal ? timeout : AbortSignal.any([signal, timeout]),
    })
    if (polling && res.status === 304) {
      const tag = res.headers.get("etag")
      if (!previous?.etag || (tag && tag !== previous.etag))
        throw Error("Unconfirmed network snapshot. No new work assigned.")
      return previous.state
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {})
      throw new Rejection(action, res.status)
    }
    if (action.startsWith("data/") || action.startsWith("cadence/"))
      return res.arrayBuffer()
    let payload
    try {
      payload = await res.json()
    } catch (error) {
      if (error instanceof SyntaxError)
        throw new SyntaxError("Invalid JSON response from the research server.")
      throw error
    }
    if (polling) {
      if (payload?.cursor !== undefined || payload?.base !== undefined) {
        if (
          typeof payload.cursor !== "string" ||
          !/^[a-f0-9]{64}$/.test(payload.cursor) ||
          !Array.isArray(payload.runs) ||
          (payload.base !== null && (!previous?.cursor || payload.base !== previous.cursor))
        )
          throw Error("Network history does not match the previous poll. Restart the worker.")
        if (payload.base !== null)
          payload.runs = previous.state.runs.concat(payload.runs)
      }
      const tag = res.headers.get("etag")
      snapshot = {
        state: payload,
        cursor: payload.cursor,
        etag: /^(?:W\/)?"[a-f0-9]{64}"$/.test(tag) ? tag : undefined,
      }
    }
    if (action === "pilot") {
      // A preflight may have read the network anonymously.
      snapshot = undefined
      if (typeof payload?.player !== "string" || !payload.player.trim())
        throw Error("Invalid pilot response.")
      const issued = res.headers.get("set-cookie")?.split(";")[0]
      if (issued) {
        if (!/^(?:__Host-)?listener=[a-f0-9]{48}$/.test(issued))
          throw Error("Invalid guest cookie.")
        cookie = issued
      }
      if (!cookie) throw Error("No worker session.")
    }
    return payload
  }
  async function request(action, body, cleanup = false) {
    for (let n = 0; ; n++) {
      try {
        return await attempt(action, body, cleanup)
      } catch (error) {
        if (cleanup) throw error
        signal?.throwIfAborted()
        const busy = error.status === 409
        const transient =
          error instanceof Rejection
            ? [408, 500, 502, 503, 504].includes(error.status)
            : ["TypeError", "TimeoutError", "SyntaxError"].includes(error.name)
        // A conflict means no write committed. Other lost writes must be
        // reconciled by probe tag before we can safely continue.
        if (n >= 2 || !(busy || (!body && transient))) throw error
        await delay(400 * 2 ** n + Math.random() * 250, undefined, { signal })
      }
    }
  }
  // Reserve the path before creating a guest. Otherwise two simultaneous
  // starts can each receive a different pilot and overwrite the same session.
  async function createPilot() {
    if (!sessionFile) return request("pilot", {})
    const temporary = sessionFile + ".tmp"
    let fd
    try {
      fd = openSync(temporary, "wx", 0o600)
    } catch (error) {
      throw Error(error.code === "EEXIST"
        ? "Worker session setup already in progress or interrupted. Check WORKER_SESSION and its private .tmp file."
        : "Cannot create the private worker session. Check WORKER_SESSION and folder permissions.")
    }
    try {
      // A sibling may have finished between the initial read and openSync.
      if (existsSync(sessionFile))
        throw Error("Worker session appeared during startup. Restart to resume the saved pilot.")
      const pilot = await request("pilot", {})
      const data = JSON.stringify({ origin: target.origin, cookie, player: pilot.player })
      try {
        writeFileSync(fd, data)
        fsyncSync(fd)
        closeSync(fd)
        fd = undefined
        try {
          linkSync(temporary, sessionFile)
        } catch (error) {
          // Some portable volumes lack hard links. Still never replace an
          // existing session, including one restored during the request.
          if (!["EPERM", "ENOSYS", "ENOTSUP", "EOPNOTSUPP", "EXDEV"].includes(error.code))
            throw error
          writeFileSync(sessionFile, data, { mode: 0o600, flag: "wx", flush: true })
        }
      } catch {
        throw Error("Cannot save the private worker session. Check WORKER_SESSION before restarting. No probes launched.")
      }
      return pilot
    } finally {
      if (fd !== undefined) {
        try { closeSync(fd) } catch {}
      }
      try { unlinkSync(temporary) } catch {
        throw Error("Cannot clean up private worker session setup. Check WORKER_SESSION and its private .tmp file.")
      }
    }
  }
  // A guest-creating POST would silently replace an expired identity and
  // could make this pilot's previous flags eligible for self-verification.
  signal?.throwIfAborted()
  if (finishSignal?.aborted || (!plan && selection?.size === 0)) return 0
  if (!plan && observationBudget !== undefined) {
    for (let id = range.start; id < range.end; id++) {
      if (!inScope(id) || (exact && id !== verifyWindow - 1) ||
          (selection && !selection.has(id))) continue
      minimumBytes = Math.min(minimumBytes, observationSize(id))
    }
    if (!Number.isFinite(minimumBytes) || !affordableSlots() || !remainingMs()) return 0
  }
  function checkSupport(state) {
    if (firstRepeatOnly && state?.firstRepeatClaims !== true)
      throw Error("This server cannot confirm exclusive first repeats. Update the server or explicitly disable FIRST_REPEAT_ONLY.")
  }
  // Check support before a new guest or team can be created. A resumed
  // session and a read-only preview can share this same initial snapshot.
  const initial = cookie || plan || firstRepeatOnly || allowed || (teamScope && !continuous)
    ? await request("poll") : null
  const resumed = cookie ? initial : null
  if (
    cookie &&
    (typeof resumed?.player !== "string" ||
      !resumed.player.trim() ||
      (savedPlayer !== undefined && savedPlayer !== resumed.player))
  )
    throw Error(
      "Worker session expired or pilot changed. Check WORKER_SESSION. No replacement pilot was created.",
    )
  checkSupport(initial)
  if (finishSignal?.aborted || (!plan && !remainingMs())) return 0
  function freeProbes(state) {
    if (!Array.isArray(state.active))
      throw Error("Cannot confirm active probes. Check the network snapshot.")
    const busy = state.active.filter((r) => r.player === state.player).length
    return Math.max(0, Math.min(slots, 3 - busy))
  }
  // Capture every measured window, including those temporarily unavailable
  // to this pilot. A released lease or another repeat cannot make one new.
  const baseline = new Set()
  function startWatch(state) {
    if (!Array.isArray(state.runs) || state.runs.some((r) =>
      !Number.isInteger(r?.id) || r.id < 0 || r.id >= total))
      throw Error("Cannot establish the initial window list. Check the network snapshot.")
    for (const { id } of state.runs)
      if (inScope(id)) baseline.add(id)
    return { newFlagsOnly: true, excludedWindows: baseline.size, pollSeconds: 60 }
  }
  if (plan) {
    // Read once without joining as a guest or changing the saved session.
    const state = initial
    const watch = newFlagsOnly ? startWatch(state) : undefined
    const occupied = new Set([...state.runs, ...state.active].map((r) => r.id))
    const { rows, checks } = campaignCoverage(state, range)
    const repeats = verify ? repeatCandidates(state, firstRepeatOnly ? undefined : checks) : []
    // Keep coverage visible even when a filter leaves this pilot no work.
    const systems = systemPlan(rows, repeats, verify !== true).filter(
      (row) => accepts(row.host),
    )
    const firstPasses = systems.reduce((n, row) => n + row.firstPasses, 0)
    const available = firstPasses + repeats.length
    const freeSlots = freeProbes(state)
    const launchableNow = Math.min(freeSlots, limit, available)
    // Simulate the bounded run against this snapshot only. Each predicted
    // first pass counts toward host coverage before selecting the next one.
    // Keep the legacy next suggestion even when all pilot slots are busy.
    const forecast = []
    const controlForecast = []
    const measurements = controlPriority ? new Map(state.runs.map(r => [r.id, r.result])) : null
    const byHost = new Map()
    let observationBytes = 0, budgetedBytes = 0, firstOverBudget = null
    const budgetedWindows = []
    for (let i = 0; i < Math.min(available, limit); i++) {
      const id = repeats[i] ?? nextPrimary(occupied, host || undefined, range, allowed)
      if (id === undefined) throw Error("Inconsistent campaign coverage.")
      occupied.add(id)
      const name = hostFor(id)
      if (!byHost.has(name))
        byHost.set(name, { host: name, firstPassWindows: [], repeatWindows: [], observationBytes: 0 })
      const row = byHost.get(name)
      const repeat = i < repeats.length
      const reason = repeat && measurements ? controlReason(id, measurements.get(id)) : undefined
      if (reason) controlForecast.push({ window: id + 1, reason })
      const windows = repeat ? row.repeatWindows : row.firstPassWindows
      windows.push(id + 1)
      // Mirror the server's uncompressed observation body. Only open the
      // bundled archive when needed. Planning never fetches telescope data.
      const bytes = observationSize(id)
      row.observationBytes += bytes
      observationBytes += bytes
      const assignment = {
        window: id + 1,
        host: name,
        task: repeat ? "repeat" : "first pass",
        ...(reason ? { controlReason: reason } : {}),
      }
      forecast.push(assignment)
      // A worker stops at the first unaffordable observation. Never skip a
      // priority repeat to make a cheaper first pass appear affordable.
      if (observationBudget !== undefined && !firstOverBudget) {
        const item = { ...assignment, observationBytes: bytes }
        if (observationBytes <= observationBudget) {
          budgetedBytes = observationBytes
          budgetedWindows.push(item)
        } else {
          firstOverBudget = { ...item, shortByBytes: observationBytes - observationBudget }
        }
      }
    }
    return {
      mode: "read-only",
      ...(teamScope ? { verifyTeam: originalTeam } : {}),
      ...(controlPriority ? { controlPriority, controlForecast } : {}),
      ...(firstRepeatOnly ? { firstRepeatOnly: true } : {}),
      ...watch,
      session: cookie ? "resumed" : "new guest",
      firstPasses,
      repeatChecks: repeats.length,
      systems,
      launchableNow,
      firstWave: forecast.slice(0, launchableNow),
      eligibleWithinLimit: forecast.length,
      forecast: { observationBytes, systems: [...byHost.values()] },
      ...(observationBudget === undefined ? {} : {
        observationBudget, withinBudget: budgetedWindows.length, budgetedBytes,
        remainingBytes: observationBudget - budgetedBytes,
        budgetedFirstWave: budgetedWindows.slice(0, launchableNow),
        budgetedWindows, firstOverBudget,
      }),
      next: forecast[0] ?? null,
    }
  }
  // The local forecast spreads concurrent claims across selected systems.
  // The server still chooses and leases the actual window at each host.
  let forecast, openHosts
  function forecastTargets(state) {
    if (!allowed) return
    forecast = new Set([...state.runs, ...state.active].map(row => row.id))
    openHosts = new Set(allowed)
  }
  forecastTargets(initial)
  // Nothing on the shortlist may still need its first independent check.
  // Avoid creating an idle guest or changing a team in that case.
  if ((fleet || (teamScope && !continuous)) && !repeatCandidates(initial).length) return 0
  if (allowed && !Array.from({ length: range.end - range.start },
      (_, i) => range.start + i).some(inScope)) return 0
  // Earlier processes can still hold leases for this pilot. Never take over
  // or release those probes, even when this process uses the same session.
  if (resumed) capacity = freeProbes(resumed)
  if (!capacity && !continuous) {
    log({ availableProbes: 0, reason: "All three pilot probes are busy." })
    return 0
  }
  const pilot = resumed
    ? { player: resumed.player }
    : await createPilot()
  if (finishSignal?.aborted) return 0
  if (newFlagsOnly) {
    const state = resumed ?? (await request("poll"))
    checkSupport(state)
    if (state.player !== pilot.player)
      throw Error("Pilot changed before starting watch.")
    log(startWatch(state))
  }
  if (exact) {
    // Check older servers too. Never silently turn a targeted repeat into
    // a first pass, a different investigation or a poll for future work.
    const state = resumed ?? (await request("poll"))
    checkSupport(state)
    if (state.player !== pilot.player)
      throw Error("Pilot changed before verification.")
    const matches = (row) => row.id === verifyWindow - 1
    const prior = state.runs.filter(matches)
    const assigned = [...prior, ...state.active.filter(matches)]
    if (
      !prior.some((r) => r.result?.hits > 0) ||
      assigned.length >= maxAssignments ||
      assigned.some((r) => r.player === pilot.player)
    )
      return 0
  }
  if (finishSignal?.aborted) return 0
  if (team) await request("team", { team })
  let completed = 0
  const accepted = new Map()
  // Concurrent probes share an in-flight read, then reserve different IDs
  // synchronously. Keep our picks excluded even if a later snapshot lags.
  const picked = new Set()
  const contested = new Set()
  let reading, wakeSnapshot
  async function repeatSnapshot() {
    // A capacity check just made on wake already includes current work.
    // Share it for this wave only, even if several probes start together.
    reading ??= (wakeSnapshot ? Promise.resolve(wakeSnapshot) : request("poll")).finally(() => {
      reading = undefined
    })
    wakeSnapshot = undefined
    return reading
  }
  function repeatCandidates(state, checks = verificationWindows(state, firstRepeatOnly)) {
    if (selection) {
      for (const row of state.runs) {
        const matches = selection.get(row.id)
        if (matches && !matches(row.result))
          throw Error(
            selectionName + " differs from network history. Check the release and measurements.",
          )
      }
    }
    const teamWindows = teamScope ? teamFirstPasses(state.runs, originalTeam) : null
    const results = new Map(state.runs.map((r) => [r.id, r.result]))
    const eligible = checks.filter(
      (id) =>
        !baseline.has(id) &&
        (!teamWindows || teamWindows.has(id)) &&
        (!exact || id === verifyWindow - 1) &&
        (!selection || selection.has(id)) &&
        inScope(id) &&
        (!filtered || matchesRepeat(verifyFilter, id, results.get(id))),
    )
    return controlPriority ? prioritizeControls(eligible, results) : eligible
  }
  function selectRepeat(state, rejected) {
    if (state.player !== pilot.player)
      throw Error("Pilot changed before verification.")
    checkSupport(state)
    const eligible = repeatCandidates(state)
    // A rejected claim can indicate bad input or pilot capacity. Only
    // redirect when a fresh snapshot confirms that this flag filled up.
    if (rejected) {
      const id = rejected.id
      const assigned = [...state.runs, ...state.active].filter(
        (r) => r.id === id,
      )
      if (
        eligible.includes(id) ||
        !state.runs.some((r) => r.id === id && r.result.hits) ||
        assigned.length < maxAssignments ||
        assigned.some((r) => r.player === pilot.player)
      )
        throw rejected.error
      contested.add(id)
    }
    const id = eligible.find((id) => !picked.has(id))
    if (id !== undefined) picked.add(id)
    return id
  }
  async function windowTask(compute) {
    signal?.throwIfAborted()
    let repeatId = exact
      ? verifyWindow - 1
      : scoped
        ? selectRepeat(await repeatSnapshot())
        : undefined
    const probe = "Listener CPU " + randomBytes(6).toString("hex")
    const mine = (row) => row.player === pilot.player && row.probe === probe
    async function reconcile(error) {
      signal?.throwIfAborted()
      if (
        error instanceof Rejection &&
        error.status < 500 &&
        error.status !== 408
      )
        throw error
      const state = await request("state")
      if (state.player !== pilot.player) throw error
      return state
    }
    let rejectedState
    let requestedHost = host
    const claim = async (repeat) => {
      rejectedState = undefined
      try {
        if (repeat && repeatId !== undefined)
          return await request("claim", {
            ...(firstRepeatOnly ? { firstRepeatId: repeatId } : { id: repeatId }),
            expectedPlayer: pilot.player,
            verify: true,
            campaign,
            probe,
          })
        return await request("claim", {
          next: true,
          expectedPlayer: pilot.player,
          campaign,
          host: requestedHost || undefined,
          verify: repeat,
          probe,
        })
      } catch (error) {
        if (signal?.aborted) {
          // The server may have committed before cancellation hid the reply.
          // A fresh probe tag identifies this task among the pilot's slots.
          try {
            const state = await request("state", undefined, true)
            const found = state.active.filter(mine)
            if (
              state.player === pilot.player &&
              found.length === 1 &&
              contains(range, found[0].id) &&
              Number.isSafeInteger(found[0].expires)
            ) {
              await request(
                "stop",
                { id: found[0].id, probe, expires: found[0].expires },
                true,
              )
            }
          } catch {
            // Unreachable servers still expire abandoned leases.
          }
          throw error
        }
        // A sibling process can fill the last pilot slot between the
        // startup snapshot and a claim, including a priority fallback.
        if (continuous && error instanceof Rejection && error.status === 400) {
          rejectedState = await request("state")
          checkSupport(rejectedState)
          if (rejectedState.player !== pilot.player)
            throw Error("Pilot changed while checking probe capacity.")
          if (!freeProbes(rejectedState) && !rejectedState.active.some(mine)) {
            if (capacity)
              log({
                availableProbes: 0,
                reason: "Pilot busy. Waiting for a free probe.",
              })
            capacity = 0
            return { id: null }
          }
        }
        const matches = (await reconcile(error)).active.filter(mine)
        if (matches.length !== 1) throw error
        return matches[0]
      }
    }
    let lease = { id: null }
    for (let retries = 0; (!allowed && !scoped) || repeatId !== undefined; retries++) {
      try {
        lease = await claim(verify !== false)
        break
      } catch (error) {
        if (
          !scoped || exact ||
          !(error instanceof Rejection) ||
          error.status !== 400 ||
          (!firstRepeatOnly && retries >= 2) ||
          halted ||
          !remainingMs()
        )
          throw error
        repeatId = selectRepeat(rejectedState ?? (await request("state")), {
          id: repeatId,
          error,
        })
        // A fleet can win several first checks in one wave. These confirmed
        // losses consume no work allowance. Each ID is picked at most once
        // per wave, and every three losses give other probes time to finish.
        if (firstRepeatOnly && repeatId !== undefined && retries % 3 === 2)
          await waitForLaunch(1000)
      }
    }
    if (allowed && verify !== true && repeatId === undefined) {
      while (capacity && !halted && remainingMs()) {
        const predicted = nextPrimary(forecast, undefined, range, openHosts)
        if (predicted === undefined) return false
        forecast.add(predicted)
        requestedHost = hostFor(predicted)
        lease = await claim(false)
        if (lease.id !== null) break
        // A different pilot filled this host. Try another listed star only.
        openHosts.delete(requestedHost)
      }
    } else if (
      lease.id === null &&
      !allowed &&
      capacity &&
      verify === "priority" &&
      repeatId === undefined
    )
      lease = await claim(false)
    const { id } = lease
    const reservation = { id, probe, expires: lease.expires }
    if (id === null) {
      if (!capacity && repeatId !== undefined) contested.add(repeatId)
      return false
    }
    if (!Number.isInteger(id) || id < 0 || id >= total)
      throw Error("Invalid assignment.")
    let committed = false
    try {
      if (
        !inScope(id) ||
        (repeatId !== undefined && id !== repeatId) ||
        lease.player !== pilot.player ||
        (requestedHost && hostFor(id) !== requestedHost)
      )
        throw Error("Assignment does not match the current pilot or target.")
      const bytes = await request((id < count ? "data/" : "cadence/") + id)
      // A worker thread takes ownership of its input. Keep the original for
      // evidence checks only when the operator has requested local files.
      const result = await compute(
        id,
        replayDir && slots > 1 ? bytes.slice(0) : bytes,
      )
      signal?.throwIfAborted()
      if (selection && !selection.get(id)?.(result))
        throw Error(
          "Recomputed measurement differs from " + selectionName + ". Check the observation.",
        )
      const comparison =
        typeof stopOnFlag === "string" || scoped
          ? archiveMatch(id, result)
          : undefined
      if (filtered && repeatId !== undefined && !matchesRepeat(verifyFilter, id, result))
        throw Error(
          "Recomputed flag does not match VERIFY_FILTER. Check the observation.",
        )
      let receipt
      const matches = (row) => mine(row) && row.id === id
      for (let n = 0; n < 2; n++) {
        try {
          receipt = await request("submit", { ...reservation, result })
          break
        } catch (error) {
          const state = await reconcile(error)
          receipt = state.runs.find(matches)
          if (receipt) break
          if (
            n ||
            !state.active.some(
              (row) => matches(row) && row.expires === lease.expires,
            )
          )
            throw error
        }
      }
      const points = checkedPoints(receipt, result)
      committed = true
      completed++
      if (registryDir) accepted.set(id, { probe, result, points })
      const trigger =
        !halted &&
        points === 10 &&
        result.hits > 0 &&
        (stopOnFlag === true ||
          (stopOnFlag === "unmatched" && comparison === "unmatched") ||
          (stopOnFlag === "no-control-100" && matchesRepeat(stopOnFlag, id, result)))
      if (trigger) halted = true
      // A local export can fail after the server has credited the window.
      // Report the checked receipt independently of optional file writes.
      onValidated?.({
        window: id + 1,
        host: hostFor(id),
        points,
        hits: result.hits,
        stoppedOnFlag: trigger,
      })
      let replayFile
      if (replayDir && result.hits > 0) {
        try {
          const record = await request("evidence/" + id)
          const { packet } = await createPacket(record, bytes, id)
          replayFile =
            "listener-replay-" +
            (id + 1) +
            "-" +
            randomBytes(6).toString("hex") +
            ".json"
          writeFileSync(join(replayDir, replayFile), packet, {
            flag: "wx",
            mode: 0o600,
          })
        } catch {
          throw Error(
            "Window " +
              (id + 1) +
              " was validated. Could not verify or save its replay. Check the evidence and FLAG_REPLAY_DIR.",
          )
        }
      }
      log({
        player: pilot.player,
        host: hostFor(id),
        window: id + 1,
        key: identity(id).key,
        points,
        hits: result.hits,
        ...(comparison ? { archiveMatch: comparison } : {}),
        ...(trigger ? { stoppedOnFlag: true } : {}),
        ...(observationBudget === undefined ? {} : { observationBudget, chargedBytes: charged }),
        ...(replayFile ? { replayFile } : {}),
      })
    } catch (error) {
      // Stop other probes from refilling while this lease is released.
      halted = true
      if (!committed) await request("stop", reservation, true).catch(() => {})
      if (error === exhausted) return false
      throw error
    }
    return true
  }
  // Count each launch against the run limit before awaiting its claim. A
  // validated result keeps its place, while an empty claim gives it back.
  let reserved = 0
  async function probeLoop() {
    const thread = createProbe(slots > 1, signal)
    try {
      while (!halted && capacity && reserved < limit && remainingMs()) {
        signal?.throwIfAborted()
        reserved++
        if (!(await windowTask(thread.compute))) {
          reserved--
          return
        }
        if (halted || reserved >= limit || !remainingMs() || !affordableSlots()) return
        await waitForLaunch(1000)
      }
    } catch (error) {
      halted = true
      throw error
    } finally {
      // Continuous workers release all threads before the idle poll delay.
      await thread.close()
    }
  }
  // Use the same eligibility and pilot limits on restart and after idle
  // waits. The server still selects and leases each assignment atomically.
  function prepareWave(state) {
    if (state.player !== pilot.player)
      throw Error("Pilot changed while waiting for a free probe.")
    checkSupport(state)
    const free = freeProbes(state)
    if (!Array.isArray(state.runs))
      throw Error("Cannot confirm available work. Check the network snapshot.")
    let available = free && verify ? repeatCandidates(state).length : 0
    if (verify !== true && available < free) {
      const occupied = new Set([...state.runs, ...state.active].map((r) => r.id))
      for (let id = range.start; id < range.end && available < free; id++)
        if (!occupied.has(id) && inScope(id)) available++
    }
    capacity = Math.min(free, available)
    forecastTargets(state)
    if (capacity && scoped) wakeSnapshot = state
  }
  let failedProbe
  // Watch starts with every existing measurement excluded. Even a pilot
  // with free slots must wait and recheck capacity before the first claim.
  if (newFlagsOnly) capacity = 0
  else if (continuous && resumed) prepareWave(resumed)
  while (completed < limit && remainingMs()) {
    signal?.throwIfAborted()
    const outcomes = await Promise.allSettled(
      Array.from({ length: Math.min(capacity, limit - completed, affordableSlots()) }, probeLoop),
    )
    failedProbe = outcomes.find((item) => item.status === "rejected")
    // All sibling probes have settled. Preserve their confirmed results
    // before propagating the error, without retrying any assignments.
    if (failedProbe) break
    if (halted || !continuous || completed >= limit || !remainingMs() || !affordableSlots()) break
    // All slots are now idle. Share one wake-up across the fleet.
    await waitForLaunch(60000)
    if (remainingMs()) {
      try {
        prepareWave(await request("poll"))
      } catch (reason) {
        // Preserve the evidence export path for earlier completed probes.
        failedProbe = { reason }
        break
      }
    }
    // A competing lease can expire. Keep our own completed IDs excluded.
    for (const id of contested) picked.delete(id)
    contested.clear()
  }
  signal?.throwIfAborted()
  if (registryDir && completed) {
    // Include all repeats for these windows so the normal registry verifier
    // can check them. Require the exact credited probe for every local result.
    const registryFile =
      (failedProbe ? "listener-partial-" : "listener-run-") +
      randomBytes(8).toString("hex") +
      ".json"
    try {
      const state = await request("state")
      if (state.player !== pilot.player || accepted.size !== completed)
        throw Error()
      const history = state.runs.filter((row) => accepted.has(row.id))
      for (const [id, local] of accepted) {
        const row = history.find(
          (item) =>
            item.id === id &&
            item.player === pilot.player &&
            item.probe === local.probe,
        )
        if (checkedPoints(row, local.result) !== local.points) throw Error()
      }
      const packet = registry(history)
      signal?.throwIfAborted()
      writeFileSync(
        join(registryDir, registryFile),
        JSON.stringify(packet, null, 2),
        {
          flag: "wx",
          mode: 0o600,
        },
      )
    } catch (exportError) {
      signal?.throwIfAborted()
      const message =
        completed +
        " validated. Could not confirm the full history or save the run registry. Check Network and REGISTRY_DIR."
      if (failedProbe)
        throw new AggregateError(
          [failedProbe.reason, exportError],
          "A probe failed. " + message,
        )
      throw Error(message)
    }
    log({
      registryFile,
      validatedWindows: completed,
      ...(failedProbe ? { partial: true } : {}),
    })
  }
  if (failedProbe) throw failedProbe.reason
  return completed
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const controller = new AbortController()
  const finish = new AbortController()
  const graceful = process.env.FINISH_ON_STOP ?? "0"
  const jsonl = process.argv.length === 3 && process.argv[2] === "--jsonl"
  const totals = { validatedWindows: 0, firstPasses: 0, repeatChecks: 0, points: 0 }
  // Emit only fields derived locally or checked against the measurement.
  // Never forward raw worker logs, pilot names, paths or error messages.
  const emit = (event, fields) =>
    console.log(JSON.stringify({ version: 1, event, ...fields }))
  function receipt(row) {
    totals.validatedWindows++
    totals.points += row.points
    if (row.points === 10) totals.firstPasses++
    else totals.repeatChecks++
    emit("validated", row)
  }
  function progress(row) {
    if (row.stoppedOnObservationBudget)
      emit("observation-limit", {
        observationBudget: row.observationBudget, chargedBytes: row.chargedBytes,
      })
    if (row.newFlagsOnly)
      emit("watch", { excludedWindows: row.excludedWindows, pollSeconds: row.pollSeconds })
    if (row.availableProbes === 0) emit("busy", {})
    if (row.registryFile) emit("registry", { partial: !!row.partial })
  }
  function stop() {
    if (graceful === "1" && !finish.signal.aborted) {
      finish.abort()
      console.error(
        "Stopping new claims. Finishing assigned windows and exports. Press Ctrl+C again to cancel.",
      )
    } else {
      // A further interrupt can still terminate a stuck cleanup operation.
      process.off("SIGINT", stop)
      process.off("SIGTERM", stop)
      controller.abort()
    }
  }
  process.on("SIGINT", stop)
  process.on("SIGTERM", stop)
  try {
    const plan = process.argv[2] === "--plan"
    if (process.argv.length > 2 && !jsonl && (!plan || process.argv.length !== 3))
      throw Error("Usage: node worker.mjs [--plan | --jsonl]")
    if (!["0", "1"].includes(graceful))
      throw Error("Set FINISH_ON_STOP to 0 or 1.")
    const completed = await work({
      plan,
      ...(jsonl ? { log: progress, onValidated: receipt } : {}),
      origin: process.env.LISTENER_ORIGIN,
      limit: Number(process.env.WINDOWS ?? 1),
      observationBudget: process.env.OBSERVATION_BYTES === undefined
        ? undefined : Number(process.env.OBSERVATION_BYTES),
      slots: Number(process.env.PROBES ?? 1),
      minutes:
        process.env.RUN_MINUTES === undefined
          ? undefined
          : Number(process.env.RUN_MINUTES),
      continuous: process.env.WAIT_FOR_WORK === "1",
      firstRepeatOnly:
        process.env.FIRST_REPEAT_ONLY === "1"
          ? true
          : (process.env.FIRST_REPEAT_ONLY ?? "0") === "0"
            ? false
            : process.env.FIRST_REPEAT_ONLY,
      newFlagsOnly:
        process.env.NEW_FLAGS_ONLY === "1"
          ? true
          : (process.env.NEW_FLAGS_ONLY ?? "0") === "0"
            ? false
            : process.env.NEW_FLAGS_ONLY,
      stopOnFlag:
        process.env.STOP_ON_FLAG === "1"
          ? true
          : (process.env.STOP_ON_FLAG ?? "0") === "0"
            ? false
            : process.env.STOP_ON_FLAG,
      replayDir: process.env.FLAG_REPLAY_DIR,
      registryDir: process.env.REGISTRY_DIR,
      team: process.env.TEAM_CODE,
      host: process.env.TARGET_STAR,
      targetPlan: process.env.TARGET_PLAN,
      campaign: process.env.CAMPAIGN,
      verifyRegistry: process.env.VERIFY_REGISTRY,
      verifyFleet: process.env.VERIFY_FLEET,
      verifyTeam: process.env.VERIFY_TEAM,
      controlPriority: process.env.CONTROL_PRIORITY === "1"
        ? true : (process.env.CONTROL_PRIORITY ?? "0") === "0" ? false : process.env.CONTROL_PRIORITY,
      verifyFilter: process.env.VERIFY_FILTER,
      verifyWindow:
        process.env.VERIFY_WINDOW === undefined
          ? undefined
          : Number(process.env.VERIFY_WINDOW),
      verify:
        process.env.VERIFY === "1"
          ? true
          : !process.env.VERIFY || process.env.VERIFY === "0"
            ? false
            : process.env.VERIFY,
      sessionFile: process.env.WORKER_SESSION || "listener-worker.session",
      signal: controller.signal,
      finishSignal: finish.signal,
    })
    if (plan) console.log(JSON.stringify(completed, null, 2))
    else if (jsonl) emit(finish.signal.aborted ? "drained" : "finished", totals)
    else console.log("Validated windows", completed)
  } catch (error) {
    if (jsonl) emit(controller.signal.aborted ? "cancelled" : "failed", totals)
    console.error(controller.signal.aborted ? "Worker stopped." : error.message)
    process.exitCode = 1
  } finally {
    process.off("SIGINT", stop)
    process.off("SIGTERM", stop)
  }
}
