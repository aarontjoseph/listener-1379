import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto"
import { isDeepStrictEqual, promisify } from "node:util"
import { setTimeout as wait } from "node:timers/promises"
import { nextPrimary } from "./cadence.mjs"
import { runIndex, workerPoll } from "./schedule.mjs"
import { scope, contains, claimId } from "./campaigns.mjs"
const digest = (v) => createHash("sha256").update(v).digest("hex")
const random = () => randomBytes(24).toString("hex")
const valid = (value, regex) => typeof value === "string" && regex.test(value)
class Invalid extends Error {}
function check(test, msg) {
  if (!test) throw new Invalid(msg)
}
// Only reuse an immutable projection after a strongly consistent conditional read.
// Keep account hashes, passphrases and request counters out of the projection.
function project(data, version, now) {
  const scores = new Map()
  const { prefixes, cursor } = runIndex(data.runs)
  for (const r of data.runs) {
    const row = scores.get(r.player) || {
      player: r.player,
      runs: 0,
      checks: 0,
      points: 0,
    }
    row.runs++
    row.points += r.points
    if (r.points === 25) row.checks++
    scores.set(r.player, row)
  }
  const history = JSON.stringify({
    runs: data.runs,
    reviews: data.reviews,
    leaderboard: [...scores.values()].sort(
      (a, b) => b.points - a.points || a.player.localeCompare(b.player),
    ),
  })
  const teams = new Map(data.pilots.map((p) => [p.name, p.team || ""]))
  const sessions = new Map()
  for (const s of data.sessions)
    if (s.expires > now && teams.has(s.player))
      sessions.set(s.token, {
        player: s.player,
        team: teams.get(s.player),
        expires: s.expires,
      })
  return liveView(
    {
      version,
      cursor,
      prefixes,
      runs: data.runs,
      active: data.active,
      reviews: data.reviews,
      reviewCursor: digest(JSON.stringify(data.reviews)),
      history,
      sessions,
    },
    now,
  )
}

// A lease can age out without any write to the store. After confirming the
// version, rebuild only the public activity list and its HTTP validator.
// Never mutate a snapshot held by another poll or reuse its pilot identity.
function liveView(view, now) {
  if (view.expires > now) return view
  const active = view.active.filter((r) => r.expires > now)
  const activity = '"active":' + JSON.stringify(active) + ","
  return {
    ...view,
    active,
    activity,
    digest: digest("{" + activity + view.history.slice(1)),
    expires: active.reduce((end, r) => Math.min(end, r.expires), Infinity),
  }
}
// Join only before a read starts. A poll arriving after a completed write
// must never attach to an earlier, still in-flight storage request.
const readGroups = new WeakMap()
const latestRead = new WeakMap()
function snapshotForPoll(store, cache) {
  if (!cache) return loadView(store)
  let group = readGroups.get(cache)
  if (!group) {
    const pending = {
      count: 0,
      promise: wait(4).then(() => {
        if (readGroups.get(cache) === pending) readGroups.delete(cache)
        return loadView(store, cache)
      }),
    }
    group = pending
    readGroups.set(cache, group)
  }
  if (++group.count === 64) readGroups.delete(cache)
  return group.promise
}
async function loadView(store, cache) {
  const marker = {}
  if (cache) latestRead.set(cache, marker)
  const options = { type: "json", consistency: "strong" }
  let view = cache?.view
  if (!view?.version) view = null
  let saved = await store.getWithMetadata(
    "network",
    view ? { ...options, etag: view.version } : options,
  )
  const unchanged =
    view && saved?.data === null && (!saved.etag || saved.etag === view.version)
  if (unchanged) {
    view = liveView(view, Date.now())
  } else {
    if (saved?.data === null)
      saved = await store.getWithMetadata("network", options)
    if (saved && !saved.data) throw Error("Invalid network state")
    view = project(
      saved?.data ?? {
        runs: [],
        reviews: [],
        active: [],
        pilots: [],
        sessions: [],
      },
      saved?.etag,
      Date.now(),
    )
  }
  if (cache && latestRead.get(cache) === marker) cache.view = view
  return view
}
async function readState(store, request, headers, key, cache) {
  const view = liveView(await snapshotForPoll(store, cache), Date.now())
  const session = view.sessions.get(key)
  const account =
    session?.expires > Date.now()
      ? { player: session.player, team: session.team }
      : { player: "", team: "" }
  const identity = JSON.stringify({ ...account, firstRepeatClaims: true })
  const cursor = request.headers.get("x-listener-runs")
  const incremental = cursor === "start" || /^[a-f0-9]{64}$/.test(cursor)
  headers.set("Vary", "Cookie, X-Listener-Runs, X-Listener-Reviews, X-Listener-View")
  if (incremental && request.headers.get("x-listener-view") === "worker") {
    const reply = workerPoll(view, account, cursor, request.headers.get("if-none-match"))
    if (reply.etag) headers.set("ETag", reply.etag)
    return reply.body ? Response.json(reply.body, { headers }) : new Response(null, { status: 304, headers })
  }
  const reviews = request.headers.get("x-listener-reviews")
  const compactReviews = incremental && /^(start|[a-f0-9]{64})$/.test(reviews)
  const reuseReviews = compactReviews && reviews === view.reviewCursor
  const format = compactReviews ? "-reviews" : incremental ? "-compact" : ""
  const etag = '"' + digest(identity + view.digest + format) + '"'
  const validator = request.headers.get("if-none-match")
  // Some hosts turn a 200 with a matching ETag into a 304 after the
  // function returns. Omit that validator when a client needs history.
  if (!incremental || (cursor === view.cursor && (!compactReviews || reuseReviews))) {
    headers.set("ETag", etag)
    if (validator === etag || validator === "W/" + etag)
      return new Response(null, { status: 304, headers })
  }
  headers.set("Content-Type", "application/json")
  if (incremental) {
    const start = view.prefixes.get(cursor)
    return Response.json(
      {
        ...account,
        firstRepeatClaims: true,
        active: view.active,
        ...(compactReviews ? { reviewCursor: view.reviewCursor } : {}),
        reviews: reuseReviews ? null : view.reviews,
        base: start === undefined ? null : cursor,
        cursor: view.cursor,
        runs: view.runs.slice(start ?? 0),
      },
      { headers },
    )
  }
  return new Response(
    identity.slice(0, -1) + "," + view.activity + view.history.slice(1),
    {
      headers,
    },
  )
}
// Apply exactly one validated work request. Check before mutating so an
// invalid submission never changes the next pilot's view of the batch.
function applyWork(data, pilot, action, body, refs) {
  const { runs, active } = data
  const player = pilot.name
  const mine = (r) => r.player === player
  let { id, probe, host } = body
  // Older clients have no expiry. New clients echo the lease they received
  // so a delayed write cannot consume another probe's replacement lease.
  const matches = (r) =>
    body.expires === undefined ||
    (r.expires === body.expires && r.probe === probe && r.id === id)
  let result = {}
  if (action === "stop") {
    check(id === undefined || Number.isInteger(id), "Invalid window.")
    data.active = active.filter(
      (r) => !mine(r) || (id !== undefined && id !== r.id) || !matches(r),
    )
  } else if (action === "claim") {
    id = claimId(body)
    check(
      body.expectedPlayer === undefined || body.expectedPlayer === player,
      "Pilot changed. Refresh before launching.",
    )
    check(valid(probe, /^[^\x00-\x1f]{1,50}$/), "Invalid probe.")
    check(active.filter(mine).length < 3, "All three probes are busy.")
    const automatic =
      id === undefined && (typeof host === "string" || body.next === true)
    const range = scope(body.campaign)
    check(
      range && (automatic || contains(range, id)),
      "Invalid campaign or window.",
    )
    const candidates = new Map()
    if (automatic && body.verify !== true) {
      const occupied = new Set()
      for (const r of runs) occupied.add(r.id)
      for (const r of active) occupied.add(r.id)
      id = nextPrimary(occupied, host, range)
    } else {
      for (const rows of [runs, active]) {
        for (const r of rows) {
          // Targeted claims only need the history of one window.
          if (!automatic && r.id !== id) continue
          const entry = candidates.get(r.id) || {
            count: 0,
            hits: false,
            mine: false,
            first: Infinity,
          }
          entry.count++
          if (r.result) entry.first = Math.min(entry.first, r.at)
          if (r.result?.hits) entry.hits = true
          if (mine(r)) entry.mine = true
          candidates.set(r.id, entry)
        }
      }
    }
    if (automatic && body.verify === true) {
      // Fewest checks, oldest first pass, then lowest window number.
      // Select in one pass without sorting the catalog for every pilot.
      let best
      for (const [windowId, c] of candidates) {
        if (!c.hits || c.mine || c.count >= 4 || !contains(range, windowId)) continue
        const w = refs[windowId]
        if (!w || (host !== undefined && w.host !== host)) continue
        if (!best || c.count < best.count ||
            (c.count === best.count && (c.first < best.first ||
              (c.first === best.first && windowId < id)))) {
          best = c
          id = windowId
        }
      }
    }
    if (id === undefined && body.next === true) result = { player, id: null }
    else {
      check(
        Number.isInteger(id) && refs[id],
        "No available window. Try Investigations.",
      )
      const c = candidates.get(id)
      check(body.verify !== true || c?.hits, "No flagged result to verify.")
      check(
        body.firstRepeatId === undefined || c?.count === 1,
        "First repeat already assigned or complete.",
      )
      check(
        !c || (!c.mine && c.hits && c.count < 4),
        "Window already assigned or complete.",
      )
      const expires = Date.now() + 120000
      active.push({ id, player, probe, expires })
      result = { player, id, expires }
    }
  } else if (action === "submit") {
    const lease = active.find((r) => mine(r) && r.id === id)
    check(lease && matches(lease), "Reservation expired or replaced.")
    const value = refs[id].measurement
    check(isDeepStrictEqual(body.result, value), "Measurement mismatch.")
    const points = runs.some((r) => r.id === id) ? 25 : 10
    runs.push({
      id,
      player,
      probe: lease.probe,
      team: pilot.team || null,
      at: Date.now(),
      points,
      result: value,
    })
    data.active = active.filter((r) => r !== lease)
    result = { points, result: value }
  }
  return result
}

const workActions = new Set(["claim", "submit", "stop"])
const queues = new WeakMap()
const anonymous = digest("")
const emptyNetwork = () => ({
  sessions: [],
  pilots: [],
  active: [],
  runs: [],
  reviews: [],
  limits: [],
})
function checkLimit(data, account, ip, now) {
  const bucket = digest(
    (account ? "account" : "guest") + ":" + ip + ":" + Math.floor(now / 60000),
  )
  let cap = data.limits.find((r) => r.bucket === bucket)
  if (!cap) {
    cap = { bucket, end: now + 60000, count: 0 }
    data.limits.push(cap)
  }
  check(cap.count < (account ? 12 : 40), "Please retry in one minute.")
  cap.count++
}
function addSession(data, player, now) {
  const token = random()
  data.sessions.push({
    token: digest(token),
    player,
    expires: now + 2592000000,
  })
  return token
}
function cookie(headers, token, age = 2592000) {
  headers.set(
    "Set-Cookie",
    "__Host-listener=" +
      token +
      "; HttpOnly; SameSite=Strict; Secure; Path=/; Max-Age=" +
      age,
  )
}
function guestName(pilots) {
  let name
  do name = "Pilot-" + random().slice(0, 10)
  while (pilots.has(name))
  return name
}
const pilotCapacity = 5000
// Only reclaim empty, unreachable guest placeholders when an incoming
// pilot needs room. Run inside each conditional write attempt so a racing
// claim, session or contribution protects the pilot on retry.
function emptyGuests(data, incoming = 0) {
  const needed = data.pilots.length + incoming - pilotCapacity
  if (needed <= 0) return []
  const retained = new Set()
  for (const rows of [data.sessions, data.active, data.runs, data.reviews])
    for (const row of rows) retained.add(row.player)
  const available = []
  for (const pilot of data.pilots) {
    if (!retained.has(pilot.name) && Object.keys(pilot).length === 1 &&
        /^Pilot-[a-f0-9]{10}$/.test(pilot.name)) available.push(pilot)
    if (available.length === needed) break
  }
  return available
}
function fitPilots(data, available) {
  const needed = data.pilots.length - pilotCapacity
  if (needed <= 0) return
  const replaced = new Set(available.slice(0, needed))
  data.pilots = data.pilots.filter(pilot => !replaced.has(pilot))
}

// Each snapshot object is scoped to one deployment store. Only overlapping
// requests within this instance can share a write. Other instances still
// compete through the strongly consistent version check.
function enqueue(snapshot, store, refs, job) {
  let jobs = queues.get(snapshot)
  if (!jobs) {
    jobs = []
    queues.set(snapshot, jobs)
    const group = jobs
    setTimeout(async () => {
      if (queues.get(snapshot) === group) queues.delete(snapshot)
      if (group.length === 1) return group[0].resolve(null)
      try {
        const replies = await commitWork(store, refs, group)
        group.forEach((item, i) => item.resolve(replies[i]))
      } catch (error) {
        for (const item of group) item.reject(error)
      }
    }, 4)
  }
  return new Promise((resolve, reject) => {
    jobs.push({ ...job, resolve, reject })
    if (jobs.length === 32) queues.delete(snapshot)
  })
}
async function commitWork(store, refs, jobs) {
  for (let attempt = 0; attempt < 7; attempt++) {
    const saved = await store.getWithMetadata("network", {
      type: "json",
      consistency: "strong",
    })
    if (saved && (!saved.data || !saved.etag))
      throw Error("Invalid network state")
    const data = saved?.data ?? emptyNetwork()
    const now = Date.now()
    data.active = data.active.filter((r) => r.expires > now)
    data.sessions = data.sessions.filter((s) => s.expires > now)
    data.limits = data.limits.filter((r) => r.end > now)
    const available = emptyGuests(data, jobs.filter(job => job.action === "pilot" && job.key === anonymous).length)
    const sessions = new Map(data.sessions.map((s) => [s.token, s.player]))
    const pilots = new Map(data.pilots.map((p) => [p.name, p]))
    let changed = false
    const replies = jobs.map(({ key, action, body, ip }) => {
      try {
        // Only cookie-free guest requests enter this branch. Each gets its
        // own secret, discarded along with the reply if the write loses.
        if (action === "pilot" && key === anonymous) {
          if (data.pilots.length >= pilotCapacity + available.length)
            return { result: { error: "Beta capacity reached." }, status: 503 }
          checkLimit(data, false, ip, now)
          const player = guestName(pilots)
          const guest = { name: player }
          data.pilots.push(guest)
          pilots.set(player, guest)
          changed = true
          return {
            result: { player },
            status: 200,
            token: addSession(data, player, now),
          }
        }
        const pilot = pilots.get(sessions.get(key))
        if (!pilot) return null
        // Claims add one lease. Stops and submissions remove leases. Track
        // each change even if the final lease count matches the initial one.
        const before = data.active.length
        const result = applyWork(data, pilot, action, body, refs)
        if (data.active.length !== before) changed = true
        return { result, status: 200 }
      } catch (e) {
        if (!(e instanceof Invalid)) throw e
        return { result: { error: e.message }, status: 400 }
      }
    })
    if (!changed) return replies
    fitPilots(data, available)
    const { modified } = await store.setJSON(
      "network",
      data,
      saved ? { onlyIfMatch: saved.etag } : { onlyIfNew: true },
    )
    if (modified) return replies
    if (attempt < 6) await wait(20 + Math.random() * 40 * (attempt + 1))
  }
  return jobs.map(() => ({
    result: { error: "Busy network. Please retry." },
    status: 409,
  }))
}
export async function shared(store, request, action, refs, ip, cache) {
  const key = digest(
    request.headers
      .get("cookie")
      ?.match(/(?:^|; *)__Host-listener=([a-f0-9]{48})(?:;|$)/)?.[1] || "",
  )
  const read = request.method === "GET"
  let body = {}
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    Vary: "Cookie",
  })
  const send = (data, status = 200) => Response.json(data, { status, headers })
  if (read && action === "state")
    return readState(store, request, headers, key, cache)
  try {
    if (!read) {
      check(
        request.method === "POST" &&
          request.headers.get("content-type") === "application/json" &&
          (!request.headers.has("origin") ||
            request.headers.get("origin") === new URL(request.url).origin),
        "Same-origin JSON required.",
      )
      const text = await request.text()
      check(text.length <= 4096, "Request too large.")
      try {
        body = JSON.parse(text)
      } catch {
        throw new Invalid("Invalid JSON.")
      }
      check(
        body && typeof body === "object" && !Array.isArray(body),
        "JSON object required.",
      )
    }
    if (
      !read &&
      cache &&
      ((workActions.has(action) && key !== anonymous) ||
        (action === "pilot" && key === anonymous))
    ) {
      const reply = await enqueue(cache, store, refs, { key, action, body, ip })
      if (reply) {
        if (reply.token) cookie(headers, reply.token)
        return send(reply.result, reply.status)
      }
    }
    for (let attempt = 0; attempt < 7; attempt++) {
      headers.delete("Set-Cookie")
      const saved = await store.getWithMetadata("network", {
        type: "json",
        consistency: "strong",
      })
      if (saved && (!saved.data || !saved.etag))
        throw Error("Invalid network state")
      const data = saved?.data ?? emptyNetwork()
      const { runs, reviews, pilots } = data
      const now = Date.now()
      data.active = data.active.filter((r) => r.expires > now)
      data.sessions = data.sessions.filter((s) => s.expires > now)
      data.limits = data.limits.filter((r) => r.end > now)
      const active = data.active
      const playerName = data.sessions.find((s) => s.token === key)?.player
      let pilot = playerName && pilots.find((p) => p.name === playerName)
      if (read) {
        if (/^evidence\/\d+$/.test(action)) {
          const id = Number(action.split("/")[1])
          const submissions = runs
            .filter((r) => r.id === id)
            .map(({ player, at, points }) => ({ player, at, points }))
          if (submissions.length)
            return send({
              schema: "listener-evidence-1",
              ...refs[id],
              window: id + 1,
              submissions,
              telescope: "Green Bank Telescope",
              code: "/listener-source.tar.gz",
              caution:
                "Replication checks the same archived data. Terrestrial interference remains possible.",
            })
        }
        return send({ error: "No published evidence." }, 404)
      }
      let result = {},
        status = 200
      const account = action === "account"
      if (action === "claim" && body.expectedPlayer !== undefined)
        check(pilot, "Pilot changed. Refresh before launching.")
      if (account || (!pilot && ["claim", "pilot"].includes(action))) {
        checkLimit(data, account, ip, now)
        const name = account
          ? body.name
          : guestName(new Set(pilots.map((p) => p.name)))
        if (account) {
          check(
            valid(name, /^[a-zA-Z0-9_-]{3,22}$/) &&
              !/^pilot-/i.test(name) &&
              typeof body.password === "string" &&
              body.password.length >= 10 &&
              body.password.length <= 150,
            "Choose a 3–22 character call sign and a unique 10–150 character passphrase.",
          )
          pilot = pilots.find(
            (p) => p.name.toLowerCase() === name.toLowerCase(),
          )
          const salt = pilot?.salt || random(),
            hash = await promisify(scrypt)(body.password, salt, 64)
          if (body.register && !pilot) {
            pilot = { name, salt, hash: hash.toString("hex") }
            pilots.push(pilot)
          } else if (
            body.register ||
            !pilot?.hash ||
            !timingSafeEqual(hash, Buffer.from(pilot.hash, "hex"))
          ) {
            status = 400
            result = {
              error: body.register
                ? "Call sign unavailable."
                : "Invalid credentials.",
            }
          }
        } else {
          pilot = { name }
          pilots.push(pilot)
        }
        if (status === 200) {
          data.sessions = data.sessions.filter((s) => s.token !== key)
          cookie(headers, addSession(data, pilot.name, now))
        }
      } else if (action === "pilot") return send({ player: pilot.name })
      if (status === 200) {
        check(pilot, "Sign in to continue.")
        const player = pilot.name
        const { id, model, provider, followup } = body
        const mine = (r) => r.player === player
        if (action === "account" || action === "pilot") result = { player }
        else if (action === "logout") {
          data.sessions = data.sessions.filter((s) => s.token !== key)
          cookie(headers, "", 0)
        } else if (action === "team") {
          check(
            valid(body.team, /^(?:[a-zA-Z0-9_-]{3,20})?$/),
            "Invalid team code.",
          )
          pilot.team = body.team.toUpperCase()
        } else if (workActions.has(action)) {
          const before = data.active.length
          result = applyWork(data, pilot, action, body, refs)
          // Existing pilots need no write for an exhausted queue or a
          // delayed stop that matched no lease. New guests still need cookies.
          if (playerName && data.active.length === before) return send(result)
        } else if (action === "review") {
          check(
            runs.some((r) => mine(r) && r.id === id),
            "Analyze this window first.",
          )
          check(
            ["ChatGPT", "Ollama", "OpenAI", "OpenRouter"].includes(provider) &&
              valid(model, /^[a-zA-Z0-9:._/-]{1,80}$/) &&
              [
                "Control pointing",
                "Instrument check",
                "Repeat observation",
                "No follow-up",
              ].includes(followup),
            "Invalid review.",
          )
          data.reviews = [
            { id, player, model, provider, followup, at: now },
            ...reviews.filter((r) => !mine(r) || r.id !== id),
          ]
        } else return send({ error: "Unknown request." }, 404)
      }
      if (data.pilots.length > pilotCapacity) fitPilots(data, emptyGuests(data))
      if (data.pilots.length > pilotCapacity) {
        headers.delete("Set-Cookie")
        return send({ error: "Beta capacity reached." }, 503)
      }
      const { modified } = await store.setJSON(
        "network",
        data,
        saved ? { onlyIfMatch: saved.etag } : { onlyIfNew: true },
      )
      if (modified) return send(result, status)
      await wait(20 + Math.random() * 40 * (attempt + 1))
    }
    headers.delete("Set-Cookie")
    return send({ error: "Busy network. Please retry." }, 409)
  } catch (e) {
    if (e instanceof Invalid) {
      headers.delete("Set-Cookie")
      return send({ error: e.message }, 400)
    }
    throw e
  }
}
