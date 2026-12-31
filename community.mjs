const beta = "https://listener-1379.netlify.app"
const fields = new Map([
  ["pilot", []],
  ["logout", []],
  ["team", ["team"]],
  ["account", ["name", "password", "register"]],
  ["claim", ["id", "firstRepeatId", "probe", "host", "next", "verify", "campaign", "expectedPlayer"]],
  ["stop", ["id", "expires", "probe"]],
  ["submit", ["id", "result", "expires", "probe"]],
  ["review", ["id", "model", "provider", "followup"]],
])
const measurements = [
  "method",
  "channel",
  "frequency",
  "score",
  "persistent",
  "hits",
  "host",
  "input",
  "recurring",
  "vetoed",
  "drift",
  "snr",
]

function pick(data, keys) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw Error()
  const clean = {}
  for (const key of keys) {
    if (!Object.hasOwn(data, key)) continue
    const value = data[key]
    if (key === "result") clean.result = pick(value, measurements)
    else if (
      value === null ||
      ["string", "number", "boolean"].includes(typeof value)
    )
      clean[key] = value
    else throw Error()
  }
  return clean
}

export async function community(req, res, send, transport = fetch) {
  const { socket, headers: h } = req
  const host = "127.0.0.1:" + socket.localPort
  const read = req.method === "GET"
  const action = req.url.slice("/community/".length)
  if (
    process.env.SECURE_COOKIE ||
    socket.localAddress !== "127.0.0.1" ||
    socket.remoteAddress !== "127.0.0.1" ||
    h.host !== host ||
    Object.keys(h).some(
      (k) => k === "forwarded" || k.startsWith("x-forwarded-"),
    ) ||
    (h["sec-fetch-site"] && h["sec-fetch-site"] !== "same-origin") ||
    (read
      ? !/^(state|evidence\/\d+)$/.test(action)
      : req.method !== "POST" ||
        !fields.has(action) ||
        h.origin !== "http://" + host ||
        h["content-type"] !== "application/json")
  )
    return send({ error: "Local network request required." }, 403)

  const headers = new Headers()
  const session = h.cookie?.match(
    /(?:^|; *)publicpilot=([a-f0-9]{48})(?:;|$)/,
  )?.[1]
  if (session) headers.set("Cookie", "__Host-listener=" + session)
  if (/^"[a-f0-9]{64}"$/.test(h["if-none-match"]))
    headers.set("If-None-Match", h["if-none-match"])
  if (action === "state" && /^(start|[a-f0-9]{64})$/.test(h["x-listener-runs"]))
    headers.set("X-Listener-Runs", h["x-listener-runs"])
  if (action === "state" && /^(start|[a-f0-9]{64})$/.test(h["x-listener-reviews"]))
    headers.set("X-Listener-Reviews", h["x-listener-reviews"])
  let body
  if (!read) {
    try {
      req.setEncoding("utf8")
      let raw = ""
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 4096) throw Error()
      }
      body = JSON.stringify(pick(JSON.parse(raw), fields.get(action)))
      headers.set("Content-Type", "application/json")
    } catch {
      return send({ error: "Invalid public request." }, 400)
    }
  }
  try {
    const response = await transport(beta + "/api/" + action, {
      method: req.method,
      headers,
      body,
      redirect: "error",
      signal: AbortSignal.timeout(14000),
    })
    const tag = response.headers.get("etag")
    if (/^"[a-f0-9]{64}"$/.test(tag)) res.setHeader("ETag", tag)
    if (response.status === 304) {
      res.writeHead(304)
      return res.end()
    }
    if (!response.headers.get("content-type")?.startsWith("application/json"))
      throw Error()
    const data = await response.json()
    const token = response.headers
      .get("set-cookie")
      ?.match(/^__Host-listener=([a-f0-9]{48}|);/)?.[1]
    if (token !== undefined)
      res.setHeader(
        "Set-Cookie",
        "publicpilot=" +
          token +
          "; HttpOnly; SameSite=Strict; Path=/community/; Max-Age=" +
          (token ? 2592000 : 0),
      )
    return send(data, response.status)
  } catch {
    return send(
      { error: "Public beta unavailable. Check Network before retrying." },
      502,
    )
  }
}
