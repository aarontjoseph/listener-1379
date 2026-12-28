import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto"
import { isDeepStrictEqual, promisify } from "node:util"
import { scope, contains, claimId } from "./campaigns.mjs"
const digest = (value) => createHash("sha256").update(value).digest("hex")
const random = () => randomBytes(24).toString("hex")
class InputError extends Error {}
function check(value, message) {
  if (!value) throw new InputError(message)
}
const valid = (value, regex) => typeof value === "string" && regex.test(value)
const cookieName = "__Host-listener"
const stamp = (value, age) =>
  cookieName +
  "=" +
  value +
  "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=" +
  age
export async function respond(client, req, action, references, ip) {
  const query = async (text, ...args) => (await client.query(text, args)).rows
  const first = async (...args) => (await query(...args))[0]
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    Vary: "Cookie",
  })
  const send = (data, status = 200) => Response.json(data, { status, headers })
  const now = Date.now(),
    token = digest(
      req.headers
        .get("cookie")
        ?.match(/(?:^|; *)__Host-listener=([a-f0-9]{48})(?:;|$)/)?.[1] || "",
    )
  async function limit(prefix, max) {
    const bucket = digest(prefix + ":" + ip + ":" + Math.floor(now / 60000))
    const { requests } = await first(
      "INSERT INTO listener.request_limits VALUES($1,1,$2) ON CONFLICT(bucket) DO UPDATE SET requests=request_limits.requests+1 RETURNING requests",
      bucket,
      now + 60000,
    )
    if (requests === 1)
      await query("DELETE FROM listener.request_limits WHERE expires<$1", now)
    check(requests <= max, "Too many attempts. Try again in one minute.")
  }
  let transaction = false
  try {
    if (action === "state" && req.method === "GET") {
      const state = await first(
        `SELECT
       (SELECT row_to_json(a) FROM (SELECT name AS player,team FROM listener.pilots JOIN listener.logins ON name=pilot WHERE digest=$1 AND expires>$2) a) AS account,
       (SELECT json_agg(r ORDER BY at,id) FROM listener.measurements r) AS runs,
       (SELECT json_agg(l ORDER BY expires,id) FROM listener.reservations l WHERE expires>$2) AS active,
       (SELECT json_agg(s ORDER BY at DESC) FROM listener.suggestions s) AS reviews`,
        token,
        now,
      )
      const runs = state.runs || [],
        scores = new Map()
      for (const r of runs) {
        const row = scores.get(r.player) || {
          player: r.player,
          runs: 0,
          points: 0,
          checks: 0,
        }
        row.runs++
        row.points += r.points
        if (r.points === 25) row.checks++
        scores.set(r.player, row)
      }
      const result = {
        firstRepeatClaims: true,
        player: state.account?.player || "",
        team: state.account?.team || "",
        runs,
        active: state.active || [],
        reviews: state.reviews || [],
        leaderboard: [...scores.values()].sort(
          (a, b) => b.points - a.points || a.player.localeCompare(b.player),
        ),
      }
      const etag = '"' + digest(JSON.stringify(result)) + '"'
      headers.set("ETag", etag)
      return req.headers.get("if-none-match") === etag
        ? new Response(null, { status: 304, headers })
        : send(result)
    }
    if (/^evidence\/\d+$/.test(action) && req.method === "GET") {
      const id = Number(action.split("/")[1])
      check(references[id], "Invalid window")
      const submissions = await query(
        "SELECT player,at::float8 AS at,points FROM listener.measurements WHERE id=$1 ORDER BY at",
        id,
      )
      if (!submissions.length)
        return send({ error: "No validated result yet." }, 404)
      return send({
        schema: "listener-evidence-1",
        ...references[id],
        window: id + 1,
        submissions,
        telescope: "Green Bank Telescope",
        code: "/listener-source.tar.gz",
        caution:
          "Reanalysis of archived data. Terrestrial interference remains possible.",
      })
    }
    check(
      req.method === "POST" &&
        req.headers.get("content-type") === "application/json" &&
        (!req.headers.has("origin") ||
          req.headers.get("origin") === new URL(req.url).origin),
      "Same-origin JSON required.",
    )
    const text = await req.text()
    check(text.length <= 4096, "Request too large.")
    let body
    try {
      body = JSON.parse(text)
    } catch {}
    check(
      body && typeof body === "object" && !Array.isArray(body),
      "JSON object required.",
    )
    let { id, probe, host } = body
    let pilot = await first(
      "SELECT name,team FROM listener.pilots JOIN listener.logins ON pilot=name WHERE digest=$1 AND expires>$2",
      token,
      now,
    )
    if (action === "claim" && body.expectedPlayer !== undefined)
      check(pilot && body.expectedPlayer === pilot.name, "Pilot changed. Refresh before launching.")
    if (
      action === "account" ||
      (!pilot && ["claim", "pilot"].includes(action))
    ) {
      const account = action === "account"
      await limit(account ? "login" : "guest", account ? 12 : 40)
      const name = account ? body.name : "Pilot-" + random().slice(0, 10)
      let salt, hash
      if (account) {
        check(
          valid(name, /^[a-zA-Z0-9_-]{3,22}$/) &&
            !/^pilot-/i.test(name) &&
            typeof body.password === "string" &&
            body.password.length >= 10 &&
            body.password.length <= 150,
          "Use a public call sign and a unique passphrase of 10–150 characters.",
        )
        pilot = await first(
          "SELECT name,salt,passhash FROM listener.pilots WHERE lower(name)=lower($1)",
          name,
        )
        salt = pilot?.salt || random()
        hash = await promisify(scrypt)(body.password, salt, 64)
        if (!body.register)
          check(
            pilot?.passhash &&
              timingSafeEqual(hash, Buffer.from(pilot.passhash, "hex")),
            "Invalid credentials.",
          )
      }
      if (!account || body.register) {
        const created = await first(
          "INSERT INTO listener.pilots(name,salt,passhash) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING name",
          name,
          salt ?? null,
          hash?.toString("hex") ?? null,
        )
        check(created, "Call sign unavailable.")
        pilot = created
      }
      const key = random()
      await query(
        "DELETE FROM listener.logins WHERE expires<=$1 OR digest=$2",
        now,
        token,
      )
      await query(
        "INSERT INTO listener.logins VALUES($1,$2,$3)",
        digest(key),
        pilot.name,
        now + 2592000000,
      )
      headers.set("Set-Cookie", stamp(key, 2592000))
      if (account) return send({ player: pilot.name })
    }
    check(pilot, "Sign in to continue.")
    const player = pilot.name
    if (action === "pilot") return send({ player })
    if (action === "logout") {
      await query("DELETE FROM listener.logins WHERE digest=$1", token)
      headers.set("Set-Cookie", stamp("", 0))
      return send({})
    }
    if (action === "team") {
      check(
        valid(body.team, /^(?:[a-zA-Z0-9_-]{3,20})?$/),
        "Use 3–20 letters, digits, underscores or hyphens.",
      )
      await query(
        "UPDATE listener.pilots SET team=$1 WHERE name=$2",
        body.team.toUpperCase(),
        player,
      )
      return send({})
    }
    if (action === "stop") {
      check(id === undefined || Number.isInteger(id), "Invalid window.")
      if (body.expires !== undefined) {
        check(
          Number.isSafeInteger(body.expires) &&
            Number.isInteger(id) &&
            typeof probe === "string",
          "Invalid reservation.",
        )
        await query(
          "DELETE FROM listener.reservations WHERE player=$1 AND id=$2 AND expires=$3 AND probe=$4",
          player,
          id,
          body.expires,
          probe,
        )
        return send({})
      }
      await query(
        "DELETE FROM listener.reservations WHERE player=$1 AND ($2::int IS NULL OR id=$2)",
        player,
        id ?? null,
      )
      return send({})
    }
    if (action === "claim") id = claimId(body)
    const automatic =
      action === "claim" &&
      id === undefined &&
      (typeof host === "string" || body.next === true)
    if (!automatic)
      check(Number.isInteger(id) && references[id], "Invalid window.")
    if (action === "review") {
      const { model, provider, followup } = body
      check(
        ["ChatGPT", "Ollama", "OpenRouter", "OpenAI"].includes(provider) &&
          valid(model, /^[a-zA-Z0-9:._/-]{1,80}$/) &&
          [
            "Control pointing",
            "Instrument check",
            "Repeat observation",
            "No follow-up",
          ].includes(followup),
        "Invalid review.",
      )
      check(
        await first(
          "SELECT 1 FROM listener.measurements WHERE id=$1 AND player=$2",
          id,
          player,
        ),
        "Analyze this window first.",
      )
      await query(
        "INSERT INTO listener.suggestions VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id,player) DO UPDATE SET provider=$3,model=$4,followup=$5,at=$6",
        id,
        player,
        provider,
        model,
        followup,
        now,
      )
      return send({})
    }
    check(["claim", "submit"].includes(action), "Unsupported request.")
    await query("BEGIN")
    transaction = true
    const owner = await first(
      "SELECT team FROM listener.pilots WHERE name=$1 FOR UPDATE",
      player,
    )
    if (action === "claim") {
      const range = scope(body.campaign)
      check(
        range && (automatic || contains(range, id)),
        "Invalid campaign or window.",
      )
      check(valid(probe, /^[^\x00-\x1f]{1,50}$/), "Invalid vessel.")
      check(
        (
          await first(
            "SELECT count(*)::int AS n FROM listener.reservations WHERE player=$1 AND expires>$2",
            player,
            now,
          )
        ).n < 3,
        "All three probes are busy.",
      )
      if (automatic) {
        const candidate = await first(
          `WITH occupied AS (
            SELECT id FROM listener.measurements
            UNION SELECT id FROM listener.reservations WHERE expires>$2
          ), coverage AS (
            SELECT host,count(*) AS bands FROM listener.windows
            JOIN occupied USING(id) GROUP BY host
          )
          SELECT w.id FROM listener.windows w LEFT JOIN coverage c ON c.host=w.host
         WHERE ($1::text IS NULL OR w.host=$1)
         AND w.id >= $5 AND w.id < $6
         AND NOT EXISTS(SELECT 1 FROM listener.reservations a WHERE a.id=w.id AND a.expires>$2 AND a.player=$3)
         AND NOT EXISTS(SELECT 1 FROM listener.measurements m WHERE m.id=w.id AND m.player=$3)
         AND CASE WHEN $4::boolean THEN
            EXISTS(SELECT 1 FROM listener.measurements m WHERE m.id=w.id AND (m.result->>'hits')::int>0)
            AND (SELECT count(*) FROM listener.measurements m WHERE m.id=w.id)+(SELECT count(*) FROM listener.reservations a WHERE a.id=w.id AND a.expires>$2)<4
         ELSE NOT EXISTS(SELECT 1 FROM listener.measurements m WHERE m.id=w.id)
            AND NOT EXISTS(SELECT 1 FROM listener.reservations a WHERE a.id=w.id AND a.expires>$2) END
         ORDER BY CASE WHEN $4::boolean THEN
           (SELECT count(*) FROM listener.measurements m WHERE m.id=w.id) +
           (SELECT count(*) FROM listener.reservations a WHERE a.id=w.id AND a.expires>$2)
           ELSE coalesce(c.bands,0) END,
           CASE WHEN $4::boolean THEN (SELECT min(m.at) FROM listener.measurements m WHERE m.id=w.id) END,
           w.id LIMIT 1 FOR UPDATE OF w SKIP LOCKED`,
          host ?? null,
          now,
          player,
          body.verify === true,
          range.start,
          range.end,
        )
        if (!candidate && body.next === true) {
          await query("COMMIT")
          transaction = false
          return send({ player, id: null })
        }
        check(candidate, "No free window. Try Investigations.")
        id = candidate.id
      }
    }
    await first("SELECT id FROM listener.windows WHERE id=$1 FOR UPDATE", id)
    const current = Date.now()
    await query(
      "DELETE FROM listener.reservations WHERE id=$1 AND expires<=$2",
      id,
      current,
    )
    const prior = await query(
      "SELECT player,result FROM listener.measurements WHERE id=$1",
      id,
    )
    const leases = await query(
      "SELECT player,probe,expires FROM listener.reservations WHERE id=$1 FOR UPDATE",
      id,
    )
    check(
      !prior.some((r) => r.player === player),
      "Already analyzed by this pilot.",
    )
    const lease = leases.find((r) => r.player === player)
    let response
    if (action === "claim") {
      check(body.verify !== true || prior.length > 0, "No flagged result to verify.")
      check(
        body.firstRepeatId === undefined || (prior.length === 1 && !leases.length),
        "First repeat already assigned or complete.",
      )
      check(
        !lease &&
          (prior.length
            ? prior[0].result.hits > 0 && prior.length + leases.length < 4
            : !leases.length),
        "Window busy or complete.",
      )
      if (automatic)
        check(
          Boolean(prior.length) === (body.verify === true),
          "Assignment changed. Please retry.",
        )
      await query(
        "INSERT INTO listener.reservations VALUES($1,$2,$3,$4)",
        id,
        player,
        current + 120000,
        probe,
      )
      response = { id, player, expires: current + 120000 }
    } else {
      check(
        lease &&
          (body.expires === undefined ||
            (Number(lease.expires) === body.expires && lease.probe === probe)),
        "Reservation expired or replaced.",
      )
      const result = references[id].measurement
      check(isDeepStrictEqual(body.result, result), "Measurement mismatch.")
      const points = prior.length ? 25 : 10
      await query(
        "INSERT INTO listener.measurements VALUES($1,$2,$3,$4,$5,$6,$7)",
        id,
        player,
        lease.probe,
        owner.team || null,
        current,
        points,
        JSON.stringify(result),
      )
      await query(
        "DELETE FROM listener.reservations WHERE id=$1 AND player=$2",
        id,
        player,
      )
      response = { points, result }
    }
    await query("COMMIT")
    transaction = false
    return send(response)
  } catch (error) {
    if (transaction) await query("ROLLBACK")
    if (error instanceof InputError) return send({ error: error.message }, 400)
    throw error
  }
}
