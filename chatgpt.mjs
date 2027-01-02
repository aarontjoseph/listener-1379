import { randomBytes, randomUUID, createHash } from "node:crypto"
import { createLocalJWKSet, createRemoteJWKSet, jwtVerify } from "jose"
import { receiptTokens } from "./allocation.ts"

const issuer = "https://auth.openai.com",
  resource = "https://api.openai.com/v1"
const nonce = () => randomBytes(32).toString("base64url")
const digest = (s) => createHash("sha256").update(s).digest("base64url")
const keys = createRemoteJWKSet(new URL(issuer + "/.well-known/jwks.json"))
// Explicit connectivity check only. Use the same public endpoint and
// transport as sign-in without starting an authorization or loading a session.
export async function checkIssuer(source = keys) {
  try {
    await source.reload()
    // A nonempty response can still contain only encryption keys, keys
    // for another algorithm, or metadata without usable public material.
    const set = source.jwks()
    if (Array.isArray(set?.keys) && set.keys.length) {
      const resolve = createLocalJWKSet(set)
      for (const key of set.keys) {
        if (key?.kty !== "RSA") continue
        try {
          const publicKey = await resolve({ alg: "RS256", kid: key.kid })
          if (publicKey.type === "public" && publicKey.algorithm.modulusLength >= 2048)
            return { reachable: true }
        } catch {
          // Another key in the same set may still be usable.
        }
      }
    }
    return { reachable: false, hint: invalidKeys }
  } catch (error) {
    return { reachable: false, hint: issuerHint(error) }
  }
}
const invalidKeys =
  "The public key response was empty or invalid. Try again later and check whether a network filter replaced the response."
// Only return fixed advice. Transport messages can contain private DNS,
// proxy and certificate details, even when a request carries no credentials.
function issuerFailure(error) {
  if (error?.name === "TimeoutError") return "timeout"
  for (const code of [error?.code, error?.cause?.code]) {
    switch (code) {
      case "EAI_AGAIN":
      case "ENOTFOUND":
        return "dns"
      case "ERR_JWKS_TIMEOUT":
      case "ETIMEDOUT":
      case "UND_ERR_CONNECT_TIMEOUT":
      case "UND_ERR_HEADERS_TIMEOUT":
      case "UND_ERR_BODY_TIMEOUT":
        return "timeout"
      case "CERT_HAS_EXPIRED":
      case "CERT_NOT_YET_VALID":
        return "clock"
      case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
      case "UNABLE_TO_GET_ISSUER_CERT_LOCALLY":
      case "SELF_SIGNED_CERT_IN_CHAIN":
      case "DEPTH_ZERO_SELF_SIGNED_CERT":
      case "ERR_TLS_CERT_ALTNAME_INVALID":
        return "trust"
      case "ECONNREFUSED":
      case "ECONNRESET":
      case "UND_ERR_SOCKET":
      case "ENETUNREACH":
      case "EHOSTUNREACH":
        return "connection"
      case "ERR_JWKS_INVALID":
        return "keys"
    }
  }
}
// A working authorization endpoint does not establish access to the
// separate model host. Only pass fixed, stage-specific advice to the UI.
function modelNetworkHint(error, review = false) {
  const stage = review ? "ChatGPT review" : "Model lookup"
  switch (issuerFailure(error)) {
    case "timeout":
      return stage + " timed out. Check connectivity to api.openai.com."
    case "dns":
      return stage + " failed. DNS could not resolve api.openai.com. Check your network’s DNS settings."
    case "clock":
      return stage + " failed the certificate date check for api.openai.com. Verify the device clock and time zone."
    case "trust":
      return stage + " failed HTTPS verification for api.openai.com. Check trusted certificates with your network administrator. Keep certificate checks enabled."
    case "connection":
      return stage + " connection interrupted. Check firewall and proxy access to api.openai.com."
    default:
      return review ? "ChatGPT review connection interrupted."
        : "Could not load ChatGPT models. Check the network and retry."
  }
}
function issuerHint(error) {
  const advice = {
    dns: "DNS lookup failed. Check your internet connection and whether DNS can resolve auth.openai.com.",
    timeout: "The signing key request timed out. Check connectivity to auth.openai.com and try again.",
    clock: "The certificate date check failed. Verify your device clock and time zone before retrying.",
    trust: "HTTPS certificate verification failed. Check your network’s trusted certificates or contact its administrator. Keep certificate checks enabled.",
    connection: "The HTTPS connection failed. Check firewall and proxy access to auth.openai.com.",
    keys: invalidKeys,
  }
  return advice[issuerFailure(error)] ??
    "Check your computer’s clock and HTTPS access to auth.openai.com, then retry."
}
// Return only fixed application codes. OAuth descriptions and provider
// response bodies can contain account identifiers or authorization material.
function signInFailure(error, saved, fallback) {
  switch (error) {
    case "invalid_client":
    case "unauthorized_client":
      return saved ? "registration" : "authorization"
    case "invalid_grant":
      return "grant"
    case "invalid_scope":
      return "scope"
    case "access_denied":
      return "denied"
    case "temporarily_unavailable":
    case "server_error":
      return "temporary"
    default:
      return fallback
  }
}
// Keep provider backoff in the local session shared by all its tabs. Only
// expose a rounded duration, never the original response header or body.
function retryUntil(response) {
  const value = response.headers.get("retry-after")
  if (!value) return 0
  if (/^\d{1,10}$/.test(value)) return Date.now() + Number(value) * 1000
  const date = Date.parse(value)
  return Number.isFinite(date) && new Date(date).toUTCString() === value ? date : 0
}
function rateNotice(action, until) {
  const seconds = Math.ceil((until - Date.now()) / 1000)
  return "ChatGPT is limiting " + action + ". " +
    (seconds > 0
      ? "Wait " + seconds + (seconds === 1 ? " second" : " seconds") + " before trying again."
      : "Try again later.")
}
export function modelChoices(catalog) {
  // ChatGPT plan access returns slugs and visibility, unlike a standard API key.
  const choices = Array.isArray(catalog?.models)
    ? catalog.models
        .filter((m) => m?.visibility === "list")
        .map((m) => [m.slug, m.display_name])
    : Array.isArray(catalog?.data)
      ? catalog.data.map((m) => [m?.id, m?.id])
      : []
  return Object.fromEntries(
    choices
      .filter(([id]) => typeof id === "string" && id.trim())
      .map(([id, name]) => [
        id,
        typeof name === "string" && name.trim() ? name : id,
      ]),
  )
}
class UnusableReview extends Error {
  constructor(tokens) {
    super("Incomplete review")
    if (Number.isSafeInteger(tokens) && tokens > 0) this.tokens = tokens
  }
}
// Prefer the completed assistant message when present. Partial deltas can
// omit text, and a refusal may arrive after a plausible follow-up label.
function finalReview(response, streamed) {
  if (
    !response ||
    typeof response !== "object" ||
    Array.isArray(response) ||
    response.error ||
    response.incomplete_details ||
    (response.status !== undefined && response.status !== "completed")
  )
    return ""
  if (response.output === undefined) return streamed
  if (!Array.isArray(response.output)) return ""
  const parts = []
  for (const item of response.output) {
    if (item?.type === "reasoning") continue
    if (
      item?.type !== "message" ||
      item.role !== "assistant" ||
      (item.status !== undefined && item.status !== "completed") ||
      !Array.isArray(item.content)
    )
      return ""
    for (const part of item.content) {
      if (part?.type !== "output_text" || typeof part.text !== "string")
        return ""
      parts.push(part.text)
    }
  }
  return parts.join("\n")
}

// Network chunks can split both UTF-8 text and CRLF. Assemble the data
// fields of one event before decoding its JSON, including a final receipt
// flushed immediately before the connection closes.
async function* reviewEvents(stream) {
  let pending = ""
  let skipLF = false
  const data = []
  for await (const chunk of stream.pipeThrough(new TextDecoderStream())) {
    let start = skipLF && chunk.startsWith("\n") ? 1 : 0
    skipLF = chunk.endsWith("\r")
    for (let i = start; i < chunk.length; i++) {
      if (chunk[i] !== "\r" && chunk[i] !== "\n") continue
      const line = pending + chunk.slice(start, i)
      pending = ""
      if (chunk[i] === "\r" && chunk[i + 1] === "\n") i++
      start = i + 1
      if (!line && data.length) {
        yield data.join("\n")
        data.length = 0
      } else if (line.startsWith("data:")) data.push(line.slice(5))
    }
    pending += chunk.slice(start)
  }
  if (pending.startsWith("data:")) data.push(pending.slice(5))
  if (data.length) yield data.join("\n")
}

export async function readReview(stream) {
  let text = "",
    unusable = false
  for await (const payload of reviewEvents(stream)) {
    if (payload.trim() === "[DONE]") break
    let event
    try {
      event = JSON.parse(payload)
      if (typeof event?.type !== "string") throw Error()
    } catch {
      // Never save a partial answer. A later terminal event may still
      // supply the usage needed to reconcile this request's reservation.
      unusable = true
      continue
    }
    if (
      event.type === "response.refusal.delta" ||
      event.type === "response.refusal.done"
    )
      unusable = true
    if (event.type === "response.output_text.delta") {
      if (typeof event.delta !== "string") unusable = true
      else if (!unusable) text += event.delta
    }
    if (
      ["response.completed", "response.failed", "response.incomplete"].includes(
        event.type,
      )
    ) {
      const tokens = receiptTokens(event.response?.usage)
      if (!unusable && event.type === "response.completed") {
        const ai = finalReview(event.response, text)
        if (ai.trim()) return { ai, tokens }
      }
      throw new UnusableReview(tokens)
    }
    if (event.type === "error")
      throw new UnusableReview(
        receiptTokens(event.response?.usage ?? event.usage),
      )
  }
  throw new UnusableReview()
}

export function connection(db, request = fetch, jwks = keys) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS installation(host TEXT);CREATE TABLE IF NOT EXISTS registrations(id TEXT PRIMARY KEY,client TEXT,subject TEXT)",
  )
  const host =
    db.prepare("SELECT host FROM installation").get()?.host ||
    "urn:uuid:" + randomUUID()
  db.prepare(
    "INSERT INTO installation SELECT ? WHERE NOT EXISTS(SELECT 1 FROM installation)",
  ).run(host)
  const pending = new Map(),
    sessions = new Map()
  // Keep the retry hint local to the rejected browser registration. A status
  // retry, panel close or page reload must not send it through the same loop.
  const rejectedUntil = new Map()
  const signInWaits = new Map()
  function endSession(id) {
    const active = sessions.get(id)
    if (!active) return
    sessions.delete(id)
    active.controller.abort()
  }
  const sweep = setInterval(() => {
    for (const [id, until] of signInWaits)
      if (until <= Date.now()) signInWaits.delete(id)
    for (const [id, until] of rejectedUntil)
      if (until <= Date.now()) rejectedUntil.delete(id)
    for (const [id, flow] of pending)
      if (flow.expires <= Date.now()) pending.delete(id)
    for (const [id, active] of sessions)
      if (active.expires <= Date.now()) endSession(id)
  }, 60000)
  sweep.unref()
  return async function chat(req, res, path, body, send) {
    const local = "127.0.0.1:" + req.socket.localPort,
      origin = "http://" + local
    if (
      req.socket.localAddress !== "127.0.0.1" ||
      req.socket.remoteAddress !== "127.0.0.1" ||
      req.headers.host !== local
    )
      return send(
        { error: "ChatGPT requires a local 127.0.0.1 installation." },
        403,
      )
    // The pilot and sign-in cookies share a loopback host. Clients can
    // serialize their separators differently between redirect and status.
    const pairs = req.headers.cookie?.split(/;[ \t]*/) ?? []
    const cookie = (name) =>
      pairs.find((pair) => pair.startsWith(name + "="))?.slice(name.length + 1) ||
      ""
    const stamp = (name, value, age) =>
      name + "=" + value + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + age
    const session = cookie("discovery"),
      active = sessions.get(session)
    const signInRetryAt = signInWaits.get(cookie("listener_wait"))
    // Keep a consumed flow identifiable until verification finishes. A second
    // tab can disconnect or replace it while the token exchange is pending.
    function cancelAuthorization() {
      const bind = cookie("authorize")
      if (!bind) return
      for (const [state, flow] of pending)
        if (flow.bind === bind) pending.delete(state)
    }
    const redirect = origin + "/auth/callback"
    res.setHeader("Referrer-Policy", "no-referrer")
    if (path === "/auth/callback") {
      const back = (code) => {
        // The fragment pairs local UI settings with this callback. It never
        // carries an OAuth value or target names and grants no permissions.
        const selection = (code === "connected" || code === "registration") && flow?.selectionId
        res.writeHead(303, { Location: "/?discovery=" + code +
          (selection ? "#selection=" + selection : "") })
        res.end()
      }
      const params = new URL(req.url, origin).searchParams
      const state = params.get("state"),
        flow = pending.get(state)
      if (!flow || flow.claimed || flow.expires <= Date.now())
        return back("expired")
      // A handoff to another browser must not consume the original grant.
      if (flow.bind !== cookie("authorize")) return back("browser")
      function rejectionReason(error, stage) {
        const reason = signInFailure(error, flow.saved, stage)
        if (
          reason === "registration" &&
          pending.get(state) === flow &&
          flow.expires > Date.now() &&
          flow.registration === cookie("registration")
        )
          rejectedUntil.set(flow.saved.id, Date.now() + 600000)
        return reason
      }
      if (params.has("error")) {
        const reason = rejectionReason(params.get("error"), "authorization")
        pending.delete(state)
        return back(reason)
      }
      const client = params.get("client_id") || flow.saved?.client,
        code = params.get("code")
      if (
        !code ||
        !client ||
        client === "dynamic_agent_client" ||
        (flow.saved && flow.saved.client !== client)
      ) {
        pending.delete(state)
        return back("invalid")
      }
      flow.claimed = true
      let step = "exchange"
      let clockHint = ""
      try {
        const sent = Date.now()
        const exchange = await request(issuer + "/api/accounts/oauth/token", {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(15000),
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code,
            client_id: client,
            code_verifier: flow.verifier,
            redirect_uri: redirect,
            resource,
          }),
        })
        if (!exchange.ok) {
          if (exchange.status === 429) {
            // A superseded callback must not lock a new sign-in out. The wait
            // has its own browser binding because there is no session yet.
            if (pending.get(state) !== flow || flow.expires <= Date.now())
              return back("expired")
            const now = Date.now()
            const until = Math.min(retryUntil(exchange), now + 86400000)
            if (until > now) {
              const id = nonce()
              signInWaits.set(id, until)
              res.setHeader("Set-Cookie", stamp("listener_wait", id, Math.ceil((until - now) / 1000)))
            }
            return back("limited")
          }
          if (exchange.status >= 500) return back("temporary")
          const failure = await exchange.json().catch(() => null)
          return back(rejectionReason(failure?.error, "exchange"))
        }
        // Only use the provider's response time to explain a failed time
        // check. Never shift the verifier's clock or extend a grant.
        const received = Date.now()
        const date = exchange.headers?.get("date")
        const remote = Date.parse(date)
        if (Number.isFinite(remote) && new Date(remote).toUTCString() === date &&
            received >= sent && received - sent <= 15000) {
          if (remote < sent - 120000) clockHint = "identity-ahead"
          if (remote > received + 120000) clockHint = "identity-behind"
        }
        const tokens = await exchange.json()
        step = "identity"
        const resolveKey =
          typeof jwks === "function"
            ? async (...args) => {
                step = "signingkeys"
                const key = await jwks(...args)
                step = "identity"
                return key
              }
            : jwks
        const { payload } = await jwtVerify(tokens.id_token, resolveKey, {
          issuer,
          audience: client,
          algorithms: ["RS256"],
          requiredClaims: ["exp", "sub", "nonce", "iat"],
        })
        if (
          payload.nonce !== flow.nonce ||
          !payload.sub ||
          (flow.saved && flow.saved.subject !== digest(payload.sub))
        )
          return back("invalid")
        if (
          pending.get(state) !== flow ||
          flow.expires <= Date.now() ||
          flow.registration !== cookie("registration")
        )
          return back("expired")
        if (
          typeof tokens.access_token !== "string" ||
          !tokens.access_token.trim() ||
          !Number.isFinite(tokens.expires_in) ||
          tokens.expires_in < 1 ||
          typeof tokens.scope !== "string" ||
          !tokens.scope.split(/\s+/).includes("chatgpt.tokens.use.direct")
        )
          return back("permission")
        // The provider's lifetime already runs during response transfer and
        // signing-key lookup. Never restart it after verification, or replace
        // a remembered account when no usable session time remains.
        const verified = Date.now()
        const expires = Math.min(sent, verified) +
          Math.min(3600, Math.floor(tokens.expires_in)) * 1000
        if (expires - verified < 1000) return back("access-expired")
        // Do not retain a new identity on an incomplete grant. On a successful
        // switch rotate the browser handle in place, leaving other browsers
        // untouched. A forgotten or superseded registration must stay gone.
        step = "storage"
        const reg = flow.saved?.id || nonce()
        if (flow.previous) {
          const prior = flow.previous
          const updated = db
            .prepare(
              "UPDATE registrations SET id=?,client=?,subject=? WHERE id=? AND client=? AND subject=?",
            )
            .run(
              reg,
              client,
              digest(payload.sub),
              prior.id,
              prior.client,
              prior.subject,
            )
          if (!updated.changes) return back("expired")
          rejectedUntil.delete(prior.id)
        } else {
          db.prepare("INSERT INTO registrations VALUES(?,?,?)").run(
            reg,
            client,
            digest(payload.sub),
          )
        }
        const cookies = [
          stamp("registration", reg, 31536000),
          stamp("authorize", "", 0),
        ]
        const id = nonce()
        endSession(session)
        sessions.set(id, {
          controller: new AbortController(),
          connectionId: randomUUID(),
          token: tokens.access_token,
          expires,
        })
        const ttl = Math.ceil((expires - verified) / 1000)
        res.setHeader("Set-Cookie", [...cookies, stamp("discovery", id, ttl)])
        return back("connected")
      } catch (error) {
        if (step === "signingkeys") {
          if (error?.code === "ERR_JWKS_NO_MATCHING_KEY")
            return back("signingkeys-missing")
          const reason = issuerFailure(error)
          if (reason === "keys") return back("signingkeys-invalid")
          if (reason) return back("signingkeys-" + reason)
        }
        if (step === "exchange") {
          const reason = issuerFailure(error)
          if (reason && reason !== "keys") return back("exchange-" + reason)
        }
        if (step === "identity") {
          if (error?.code === "ERR_JWT_EXPIRED")
            return back(clockHint === "identity-ahead" ? clockHint : "identityexpired")
          if (error?.code === "ERR_JWT_CLAIM_VALIDATION_FAILED" &&
              error.claim === "nbf" && error.reason === "check_failed")
            return back(clockHint === "identity-behind" ? clockHint : "identity-early")
        }
        return back(step)
      } finally {
        pending.delete(state)
      }
    }
    if (req.headers.origin !== origin)
      return send({ error: "Open Listener on its local origin." }, 403)
    if (path === "/api/chat/check-cookie") {
      // Exercise the same cookie policy without creating a pending grant,
      // replacing an authorization cookie or ending an existing session.
      if (body.challenge === undefined) {
        const challenge = nonce()
        res.setHeader("Set-Cookie", stamp("listener_check", challenge, 60))
        return send({ challenge })
      }
      const accepted =
        typeof body.challenge === "string" &&
        body.challenge.length === 43 &&
        cookie("listener_check") === body.challenge
      res.setHeader("Set-Cookie", stamp("listener_check", "", 0))
      return send({ accepted })
    }
    if (path === "/api/chat/check-issuer") {
      // No OAuth state, registration or model request is needed for this check.
      return send(await checkIssuer(jwks))
    }
    if (path === "/api/chat/start") {
      if (signInRetryAt > Date.now())
        return send({ error: rateNotice("sign-in requests", signInRetryAt), signInRetryAt }, 429)
      cancelAuthorization()
      const registration = cookie("registration")
      const previous = db
        .prepare("SELECT * FROM registrations WHERE id=?")
        .get(registration)
      const saved = body.newAccount ? null : previous
      const flow = {
        registration,
        previous,
        saved,
        bind: nonce(),
        nonce: nonce(),
        verifier: nonce(),
        expires: Date.now() + 600000,
      }
      const state = nonce()
      pending.set(state, flow)
      // A cancelled or denied account switch must never fall back to billing
      // the previously connected participant.
      endSession(session)
      res.setHeader("Set-Cookie", [
        stamp("discovery", "", 0),
        stamp("authorize", flow.bind, 600),
      ])
      const params = new URLSearchParams({
        client_id: saved?.client || "dynamic_agent_client",
        ...(!saved ? { agent_name_hint: "Listener 1379" } : {}),
        ext_agent_host_id: host,
        response_type: "code",
        redirect_uri: redirect,
        scope:
          "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
        resource,
        state,
        nonce: flow.nonce,
        code_challenge_method: "S256",
        code_challenge: digest(flow.verifier),
      })
      return send({
        url: issuer + "/api/accounts/authorize?" + params,
        checkCookie: true,
      })
    }
    if (path === "/api/chat/ready") {
      const flow = pending.get(body.state)
      if (!flow || flow.claimed || flow.expires <= Date.now())
        return send({ error: "Sign-in expired. Start again." }, 400)
      if (flow.bind !== cookie("authorize"))
        return send(
          {
            error:
              "Sign-in cookie missing or replaced. Allow cookies for 127.0.0.1 and start again in one tab.",
          },
          400,
        )
      if (body.bindSelection === true) {
        flow.selectionId ??= randomUUID()
        return send({ ready: true, selectionId: flow.selectionId })
      }
      return send({ ready: true })
    }
    const registration = cookie("registration")
    const remembered = () =>
      registration &&
      db.prepare("SELECT 1 FROM registrations WHERE id=?").get(registration)
        ? { registered: true }
        : {}
    if (path === "/api/chat/disconnect" || path === "/api/chat/forget") {
      cancelAuthorization()
      endSession(session)
      const cookies = [stamp("discovery", "", 0), stamp("authorize", "", 0)]
      if (path === "/api/chat/forget") {
        db.prepare("DELETE FROM registrations WHERE id=?").run(registration)
        rejectedUntil.delete(registration)
        cookies.push(stamp("registration", "", 0))
      }
      res.setHeader("Set-Cookie", cookies)
      return send(remembered())
    }
    if (!active || active.expires <= Date.now())
      return send(
        path === "/api/chat/status"
          ? {
              connected: false,
              ...remembered(),
              ...(signInRetryAt > Date.now() ? { signInRetryAt } : {}),
              ...(rejectedUntil.get(registration) > Date.now()
                ? { retryFresh: true }
                : {}),
            }
          : {
              error: "ChatGPT session expired. Reconnect from AI setup.",
              notSent: true,
            },
        path === "/api/chat/status" ? 200 : 401,
      )
    const headers = {
      Authorization: "Bearer " + active.token,
      "Content-Type": "application/json",
    }
    const ctl = new AbortController()
    res.once("close", () => ctl.abort())
    const signal = AbortSignal.any([
      ctl.signal,
      active.controller.signal,
      AbortSignal.timeout(
        // Leave time to return the reason before the browser's 60 s cutoff.
        Math.max(0, Math.min(55000, active.expires - Date.now())),
      ),
    ])
    // Late responses from a previous session must not clear a new cookie.
    const replaced = () =>
      sessions.get(session) !== active || active.expires <= Date.now()
    // An upstream request already started. Its usage may still be charged.
    const interrupted = () =>
      send(
        {
          error:
            "ChatGPT session ended during review. Reconnect in AI setup. Token reserve retained.",
        },
        409,
      )
    // Authorization and model access are separate. Keep the session
    // disconnectable without offering a model or a review connection ID.
    let lookup
    const unavailable = (modelError) => {
      if (replaced()) return send({ connected: false })
      if (lookup && active.lookup === lookup) lookup.error = modelError
      return send({
        connected: false,
        expiresAt: active.expires,
        modelError,
        ...(active.catalogRetry > Date.now()
          ? { modelRetryAt: Math.min(active.catalogRetry, active.expires) }
          : {}),
      })
    }
    // The local session owns the wait. Never forward provider headers.
    const reviewWait = () => active.reviewRetry > Date.now()
      ? { reviewRetryAt: Math.min(active.reviewRetry, active.expires) }
      : {}
    const catalogStatus = () =>
      active.models && !replaced()
        ? send({
            connected: true,
            expiresAt: active.expires,
            connectionId: active.connectionId,
            ...reviewWait(),
            models: active.models,
            labels: active.labels,
          })
        : unavailable(
            "Model access changed during lookup. Retry the connection.",
          )
    // A refresh in another tab or a model rejection supersedes a pending
    // lookup. Its delayed response must not restore stale access or sign out
    // a session that has since loaded a newer catalog.
    const superseded = () => replaced() || active.lookup !== lookup
    try {
      if (path === "/api/chat/status") {
        if (active.catalogRetry > Date.now())
          return unavailable(rateNotice("model lookups", active.catalogRetry))
        delete active.catalogRetry
        if (body.refreshFor === active.connectionId) delete active.models
        else if (active.lookup) {
          // One sign-in wakes all open tabs. Join the current lookup rather
          // than invalidating another tab's result or retrying a refusal.
          const shared = active.lookup
          await shared.promise
          if (shared.error && !active.models) return unavailable(shared.error)
          return catalogStatus()
        }
        if (!active.models) {
          lookup = active.lookup = Promise.withResolvers()
          const catalog = await request(resource + "/models", {
            headers,
            // Closing one tab must not cancel the other tabs' model list.
            signal: AbortSignal.any([
              active.controller.signal,
              AbortSignal.timeout(
                Math.max(0, Math.min(15000, active.expires - Date.now())),
              ),
            ]),
            redirect: "error",
          })
          if (superseded()) return catalogStatus()
          if (!catalog.ok) {
            if (catalog.status === 429) {
              active.catalogRetry = retryUntil(catalog)
              return unavailable(rateNotice("model lookups", active.catalogRetry))
            }
            if (catalog.status === 401) {
              endSession(session)
              res.setHeader("Set-Cookie", stamp("discovery", "", 0))
              return send(
                { error: "Session expired. Connect ChatGPT again." },
                401,
              )
            }
            return unavailable(
              catalog.status === 403
                ? "Check plan and workspace permissions, then retry or switch accounts."
                : "ChatGPT could not list models (" +
                    catalog.status +
                    "). Retry the connection.",
            )
          }
          const models = await catalog.json()
          if (superseded()) return catalogStatus()
          if (!Array.isArray(models?.models) && !Array.isArray(models?.data))
            return unavailable(
              "Could not load ChatGPT models. The response had no model list. Check your local app version and retry the connection.",
            )
          active.labels = modelChoices(models)
          active.models = Object.keys(active.labels)
          if (!active.models.length) {
            delete active.models
            return unavailable(
              "No visible models. Check plan access or switch accounts.",
            )
          }
        }
        return catalogStatus()
      }
      if (
        path === "/api/chat/review" &&
        body.connectionId !== active.connectionId
      )
        return send(
          {
            error:
              "ChatGPT connection changed. Reopen AI setup and enable reviews again.",
            notSent: true,
          },
          409,
        )
      if (
        path !== "/api/chat/review" ||
        !active.models?.includes(body.model) ||
        typeof body.input !== "string" ||
        !body.input.length ||
        body.input.length > 6000
      )
        return send(
          { error: "Check the model and review data.", notSent: true },
          400,
        )
      if (active.reviewRetry > Date.now())
        return send({
          error: rateNotice("reviews", active.reviewRetry) + " No request sent.",
          ...reviewWait(),
          notSent: true,
        }, 429)
      delete active.reviewRetry
      const response = await request(resource + "/responses", {
        method: "POST",
        headers,
        signal,
        redirect: "error",
        body: JSON.stringify({
          model: body.model,
          input: [{ role: "user", content: body.input }],
          store: false,
          stream: true,
        }),
      })
      if (replaced()) return interrupted()
      if (!response.ok) {
        if (response.status === 429)
          active.reviewRetry = Math.max(active.reviewRetry || 0, retryUntil(response))
        // Only the usage count may cross the loopback boundary. The body
        // can contain private provider diagnostics or unfinished text.
        const failure = await response.json().catch(() => null)
        if (replaced()) return interrupted()
        const tokens = receiptTokens(failure?.usage)
        let error =
          "ChatGPT review unavailable (" +
          response.status +
          "). Check plan access and model."
        if (response.status === 409) {
          error = "ChatGPT reported a review conflict. Check usage before retrying."
        } else if (response.status === 429) {
          error = rateNotice("reviews", active.reviewRetry)
        } else if (response.status === 401) {
          endSession(session)
          res.setHeader("Set-Cookie", stamp("discovery", "", 0))
          error = "ChatGPT session expired. Reconnect from AI setup."
        } else if (response.status === 403 || response.status === 404) {
          delete active.models
          delete active.lookup
          error =
            "ChatGPT denied access to this model. Refresh models in AI setup and check plan access."
        }
        error += tokens
          ? " ChatGPT reported " + tokens + " tokens used."
          : " Token reserve retained."
        // Both clients reserve local 409 for a changed or ended sign-in.
        // An upstream conflict says nothing about the loopback session.
        return send({ error, tokens, ...reviewWait() }, response.status === 409 ? 502 : response.status)
      }
      if (!response.body) throw new UnusableReview()
      const review = await readReview(response.body)
      if (replaced()) return interrupted()
      signal.throwIfAborted()
      return send(review)
    } catch (error) {
      if (path === "/api/chat/status") {
        if (superseded()) return catalogStatus()
        return unavailable(error instanceof SyntaxError
          ? "Could not load ChatGPT models. The response was not valid JSON. Check whether a proxy or sign-in page replaced the response from api.openai.com."
          : modelNetworkHint(error))
      }
      if (replaced()) return interrupted()
      if (error instanceof UnusableReview)
        return send(
          {
            error: error.tokens
              ? `No complete review. ChatGPT reported ${error.tokens} tokens used.`
              : "No complete review. Usage unknown. Token reserve retained.",
            tokens: error.tokens,
          },
          502,
        )
      return send(
        {
          error: modelNetworkHint(signal.reason?.name === "TimeoutError" ? signal.reason : error, true) +
            " Usage unknown. Token reserve retained. Check usage before retrying.",
        },
        502,
      )
    } finally {
      if (lookup) {
        if (active.lookup === lookup) delete active.lookup
        lookup.resolve()
      }
    }
  }
}
