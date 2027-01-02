import {
  total,
  section,
  compare,
  hostFor,
  nextPrimary,
  archive,
  windowLabel,
} from "./cadence.mjs"
const archiveData = readFileSync("cadences.json")
if (
  createHash("sha256").update(archiveData).digest("hex") !==
  "ff6f5d9a85b3eeb0d32956445b48466b0eab2add5647ce312a828290e450a2ac"
)
  throw Error("Radio dataset mismatch")
const cadences = JSON.parse(archiveData)
import { connection } from "./chatgpt.mjs"
import { identity, scope, contains, claimId } from "./campaigns.mjs"
import { community } from "./community.mjs"
import { runIndex, workerPoll } from "./schedule.mjs"
import { createServer } from "node:http"
import { DatabaseSync } from "node:sqlite"
import { durableTables } from "./local-schema.mjs"
import { randomBytes, createHash, scrypt, timingSafeEqual } from "node:crypto"
import { promisify } from "node:util"
import { readFileSync } from "node:fs"
import { extname } from "node:path"
import { loadRecording } from "./power.mjs"
import { analyze, count, method, source, sha, band } from "./science.mjs"
const db = new DatabaseSync(process.env.LISTENER_DB || "listener.sqlite")
const chat = connection(db)
const sql = (s) => db.prepare(s)
db.exec(`PRAGMA journal_mode=WAL;
${durableTables}
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,name TEXT,expires INTEGER);
CREATE TABLE IF NOT EXISTS leases(id INTEGER,player TEXT,expires INTEGER,probe TEXT,PRIMARY KEY(id,player));`)
if (
  sql("PRAGMA index_list(leases)")
    .all()
    .some((i) => i.origin === "u")
) {
  db.exec(`BEGIN IMMEDIATE;
    ALTER TABLE leases RENAME TO previous_leases;
    CREATE TABLE leases(id INTEGER,player TEXT,expires INTEGER,probe TEXT,PRIMARY KEY(id,player));
    INSERT INTO leases SELECT * FROM previous_leases;
    DROP TABLE previous_leases;
    COMMIT;`)
}
db.exec("CREATE INDEX IF NOT EXISTS leases_by_player ON leases(player)")
const random = () => randomBytes(24).toString("hex"),
  digest = (x) => createHash("sha256").update(x).digest("hex")
const check = (ok, msg) => {
  if (!ok) throw Error(msg)
}
const cache = new Map()
function reference(id, slice) {
  if (!cache.has(id))
    cache.set(
      id,
      id >= count ? compare(section(cadences, id), id) : analyze(slice(id), id),
    )
  return cache.get(id)
}
const limit = new Map()
const instance = random()
const changeCount = sql("SELECT total_changes() AS revision")
const dataVersion = sql("PRAGMA data_version")
let snapshot
function networkSnapshot() {
  const key =
    instance +
    "-" +
    dataVersion.get().data_version +
    "-" +
    changeCount.get().revision
  if (snapshot?.key === key) return snapshot
  const leaderboard = sql(
    "SELECT player,sum(points) points,count(*) runs,sum(points=25) checks FROM runs GROUP BY player ORDER BY points DESC,player",
  ).all()
  const runs = sql(
    "SELECT r.*,t.team FROM runs r LEFT JOIN team_runs t USING(player,id) ORDER BY at",
  )
    .all()
    .map((r) => ({ ...r, result: JSON.parse(r.result) }))
  const active = sql("SELECT * FROM leases").all()
  const shared = JSON.stringify({
    reviews: sql("SELECT * FROM reviews ORDER BY at DESC").all(),
    active,
    runs,
    leaderboard,
    source,
    sha,
    method,
  })
  snapshot = { key, shared: shared.slice(1), runs, active }
  return snapshot
}
function throttle(ip, maximum = 20) {
  const now = Date.now()
  if (limit.size > 10000) limit.clear()
  const entry = limit.get(ip) || { n: 0, end: now + 60000 }
  if (now > entry.end) {
    entry.n = 0
    entry.end = now + 60000
  }
  limit.set(ip, entry)
  check(
    ++entry.n <= maximum,
    "Too many account requests. Try again in a minute.",
  )
}
export async function handleRequest(req, res) {
  const path = req.url.split("?")[0]
  res.setHeader("X-Content-Type-Options", "nosniff")
  res.setHeader("Cache-Control", "no-store")
  res.setHeader("X-Frame-Options", "DENY")
  res.setHeader("Referrer-Policy", "no-referrer")
  const send = (value, status = 200) => {
    res.writeHead(status, { "Content-Type": "application/json" })
    res.end(JSON.stringify(value))
  }
  try {
    if (path === "/auth/callback" || path.startsWith("/api/chat/")) {
      if (
        process.env.SECURE_COOKIE ||
        (process.env.HOST && process.env.HOST !== "127.0.0.1") ||
        req.headers.forwarded ||
        req.headers["x-forwarded-for"]
      )
        return send(
          {
            error:
              "ChatGPT needs the local installation. Other providers are available below.",
          },
          403,
        )
      if (path === "/api/chat/start")
        throttle("signin:" + req.socket.remoteAddress)
      if (path === "/api/chat/check-issuer")
        throttle("issuer:" + req.socket.remoteAddress, 6)
    }
    if (path === "/auth/callback") return await chat(req, res, path, null, send)
    if (path.startsWith("/community/")) return await community(req,res,send)
    if (!path.startsWith("/api/")) {
      if (path === "/campaigns.json") {
        res.setHeader("Content-Type", "application/json")
        return res.end(readFileSync("dist/campaigns.json"))
      }
      if (path === "/listener-source.tar.gz") {
        res.setHeader("Content-Type", "application/gzip")
        res.setHeader(
          "Content-Disposition",
          'attachment; filename="listener-source.tar.gz"',
        )
        return res.end(readFileSync("dist/listener-source.tar.gz"))
      }
      const file = path === "/" ? "/index.html" : path
      if (!/^\/(index\.html|privacy\.html|listener\.svg|assets\/[\w.-]+)$/.test(file))
        return send({}, 404)
      const content = readFileSync("dist" + file)
      res.setHeader(
        "Content-Type",
        {
          ".js": "text/javascript",
          ".html": "text/html",
          ".css": "text/css",
          ".svg": "image/svg+xml",
          ".woff2": "font/woff2",
          ".woff": "font/woff",
        }[extname(file)] || "application/octet-stream",
      )
      return res.end(content)
    }
    const token = digest(
      req.headers.cookie?.match(
        /(?:^|;[ \t]*)listener=([a-f0-9]{48})(?:;|$)/,
      )?.[1] || "",
    )
    const signedInPilot = () => sql(
      "SELECT name FROM sessions WHERE token=? AND expires>?",
    ).get(token, Date.now())?.name
    function session(name) {
      const t = random()
      sql("INSERT INTO sessions VALUES(?,?,?)").run(
        digest(t),
        name,
        Date.now() + 30 * 86400000,
      )
      res.setHeader(
        "Set-Cookie",
        "listener=" +
          t +
          "; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000" +
          (process.env.SECURE_COOKIE ? " ; Secure" : ""),
      )
      player = name
    }
    if (path === "/api/state") {
      const player = signedInPilot()
      sql("DELETE FROM leases WHERE expires<=?").run(Date.now())
      const view = networkSnapshot()
      const { key, shared } = view
      const previous = req.headers["x-listener-runs"]
      res.setHeader("Vary", "Cookie, X-Listener-Runs, X-Listener-View")
      if (req.headers["x-listener-view"] === "worker" && /^(start|[a-f0-9]{64})$/.test(previous)) {
        if (!view.prefixes) Object.assign(view, runIndex(view.runs))
        const reply = workerPoll(view, {
          player: player || "",
          team: player ? sql("SELECT team FROM memberships WHERE player=?").get(player)?.team || "" : "",
        }, previous, req.headers["if-none-match"])
        if (reply.etag) res.setHeader("ETag", reply.etag)
        if (reply.body) return send(reply.body)
        res.writeHead(304)
        return res.end()
      }
      const etag = '"' + digest("first-repeat-" + key + "-" + (player || "")) + '"'
      res.setHeader("ETag", etag)
      if (req.headers["if-none-match"] === etag) {
        res.writeHead(304)
        return res.end()
      }
      const account = JSON.stringify({
        firstRepeatClaims: true,
        player: player || "",
        team: player
          ? sql("SELECT team FROM memberships WHERE player=?").get(player)
              ?.team || ""
          : "",
      })
      res.writeHead(200, { "Content-Type": "application/json" })
      return res.end(account.slice(0, -1) + "," + shared)
    }
    if (/^\/api\/evidence\/\d+$/.test(path)) {
      const id = Number(path.split("/").pop())
      const results = sql(
        "SELECT player,at,points,result FROM runs WHERE id=? ORDER BY at",
      ).all(id)
      if (!results.length)
        return send({ error: "Window has no validated submission." }, 404)
      const measurement = JSON.parse(results[0].result)
      const provenance =
        id < count
          ? {
              source,
              sha256: sha,
              format: "little-endian float32, 273 rows by 256 channels",
              mjd: 57563.808587962965,
              data: "/api/data/" + id,
            }
          : {
              source: archive,
              format: "turboSETI hit lists, MHz, Hz/s, S/N",
              data: "/api/cadence/" + id,
              pointings: cadences[Math.floor((id - count) / 9)].map(
                ({ hits, ...metadata }) => metadata,
              ),
            }
      return send({
        schema: "listener-evidence-1",
        release: identity(id),
        id,
        window: id + 1,
        host: hostFor(id),
        band: id < count ? band(id) : windowLabel(id),
        telescope: "Green Bank Telescope",
        provenance,
        measurement,
        code: "/listener-source.tar.gz",
        submissions: results.map(({ player, at, points }) => ({
          player,
          at,
          points,
        })),
        interpretation: measurement.hits
          ? "Threshold crossing. Interference remains possible."
          : "Below screening threshold.",
        caution:
          "All submissions use the same archived observation. Repeating a calculation cannot establish a celestial origin.",
      })
    }
    if (/^\/api\/cadence\/\d+$/.test(path))
      return send(section(cadences, Number(path.split("/").pop())))
    if (/^\/api\/data\/\d+$/.test(path)) {
      const id = Number(path.split("/").pop())
      check(Number.isInteger(id) && id>=0 && id<count,"Unknown window")
      const bytes = (await loadRecording())(id)
      res.setHeader("Content-Type", "application/octet-stream")
      return res.end(Buffer.from(bytes.buffer))
    }
    check(
      req.method === "POST" &&
        req.headers["content-type"] === "application/json" &&
        (!req.headers.origin ||
          new URL(req.headers.origin).host === req.headers.host),
      "Same-origin JSON required",
    )
    let text = ""
    for await (const part of req) {
      text += part
      check(
        text.length < (path === "/api/chat/review" ? 8192 : 4096),
        "Request too large",
      )
    }
    const body = JSON.parse(text)
    if (path.startsWith("/api/chat/"))
      return await chat(req, res, path, body, send)
    // A different tab may have signed out while the body was in transit.
    // Start the reservation clock only after the complete request arrives.
    const now = Date.now()
    let player = signedInPilot()
    if (path === "/api/account") {
      throttle(req.socket.remoteAddress)
      const { name, password, register } = body
      check(
        typeof name === "string" &&
          /^[a-zA-Z0-9_-]{3,22}$/.test(name) &&
          !/^pilot-/i.test(name) &&
          typeof password === "string" &&
          password.length >= 10 &&
          password.length <= 150,
        "Use 3–22 letters, digits, _ or - and a 10–150 character passphrase.",
      )
      const user = sql("SELECT * FROM players WHERE name=?").get(name)
      const salt = user?.salt || random()
      const hash = await promisify(scrypt)(password, salt, 64)
      if (register) {
        check(!user, "Call sign taken")
        sql("INSERT INTO players VALUES(?,?,?)").run(name, salt, hash)
      } else
        check(
          user?.hash && timingSafeEqual(hash, user.hash),
          "Invalid credentials",
        )
      session(user?.name || name)
      return send({ player })
    }
    if (path === "/api/logout") {
      sql("DELETE FROM sessions WHERE token=?").run(token)
      return send({})
    }
    if (path === "/api/claim" && body.expectedPlayer !== undefined)
      check(player && body.expectedPlayer === player, "Pilot changed. Refresh before launching.")
    if ((path === "/api/claim" || path === "/api/pilot") && !player) {
      throttle("guest:" + req.socket.remoteAddress, 64)
      const name = "Pilot-" + random().slice(0, 10)
      sql("INSERT INTO players(name) VALUES(?)").run(name)
      session(name)
    }
    check(player, "Sign in to continue")
    if (path === "/api/pilot") return send({ player })
    if (path === "/api/team") {
      check(
        typeof body.team === "string" &&
          (body.team === "" || /^[a-zA-Z0-9_-]{3,20}$/.test(body.team)),
        "Use a 3–20 character group code with letters, digits, - or _.",
      )
      if (body.team)
        sql("INSERT OR REPLACE INTO memberships VALUES(?,?)").run(
          player,
          body.team.toUpperCase(),
        )
      else sql("DELETE FROM memberships WHERE player=?").run(player)
      return send({})
    }
    if (path === "/api/stop") {
      if (body.expires !== undefined) {
        check(
          Number.isSafeInteger(body.expires) &&
            Number.isInteger(body.id) &&
            typeof body.probe === "string",
          "Invalid reservation.",
        )
        sql(
          "DELETE FROM leases WHERE player=? AND id=? AND expires=? AND probe=?",
        ).run(player, body.id, body.expires, body.probe)
      } else if (body.id === undefined)
        sql("DELETE FROM leases WHERE player=?").run(player)
      else
        sql("DELETE FROM leases WHERE player=? AND id=?").run(player, body.id)
      return send({})
    }
    let { id, probe } = body
    if (path === "/api/claim") id = claimId(body)
    const automatic =
      path === "/api/claim" &&
      (typeof body.host === "string" || body.next === true) &&
      id === undefined
    if (!automatic)
      check(Number.isInteger(id) && id >= 0 && id < total, "Invalid window")
    if (path === "/api/review") {
      const { provider, model, followup } = body
      check(
        ["ChatGPT", "OpenAI", "OpenRouter", "Ollama"].includes(provider) &&
          typeof model === "string" &&
          /^[a-zA-Z0-9:._/-]{1,80}$/.test(model),
        "Invalid model",
      )
      check(
        [
          "Control pointing",
          "Instrument check",
          "Repeat observation",
          "No follow-up",
        ].includes(followup),
        "Unknown review option",
      )
      check(
        sql("SELECT 1 FROM runs WHERE player=? AND id=?").get(player, id),
        "Analyze this window before contributing a review",
      )
      sql("INSERT OR REPLACE INTO reviews VALUES(?,?,?,?,?,?)").run(
        id,
        player,
        provider,
        model,
        followup,
        now,
      )
      return send({})
    }
    if (path === "/api/claim") {
      const range = scope(body.campaign)
      check(range && (automatic || contains(range,id)), "Invalid campaign or window.")
      check(typeof probe === "string" && probe.length <= 50, "Invalid vessel")
      // No awaits inside the transaction. A primary lease excludes all other primaries.
      db.exec("BEGIN IMMEDIATE")
      try {
        sql("DELETE FROM leases WHERE expires<=?").run(now)
        if (automatic) {
          const assigned = new Set(
            sql("SELECT id FROM leases UNION SELECT id FROM runs")
              .all()
              .map((r) => r.id),
          )
          const matches = (i) =>
            contains(range,i) && (body.host === undefined || hostFor(i) === body.host)
          if (body.verify === true) {
            const candidates = sql(`SELECT id, count(*)+(SELECT count(*) FROM leases l WHERE l.id=runs.id) checks FROM runs
              WHERE json_extract(result,'$.hits')>0
              AND id NOT IN (SELECT id FROM runs WHERE player=? UNION SELECT id FROM leases WHERE player=?)
              GROUP BY id HAVING count(*)+(SELECT count(*) FROM leases l WHERE l.id=runs.id)<4
              ORDER BY checks, min(at),id`).all(player, player)
            id = candidates.find((c) => matches(c.id))?.id
          } else id = nextPrimary(assigned, body.host, range)
          if (id === undefined && body.next === true) {
            db.exec("COMMIT")
            return send({ player, id: null })
          }
          check(
            id !== undefined,
            "No primary window available. Check Network for follow-up work.",
          )
        }
        const prior = sql("SELECT * FROM runs WHERE id=?").all(id)
        check(body.verify !== true || prior.length > 0, "No flagged result to verify.")
        check(
          !prior.some((r) => r.player === player),
          "You already analyzed this window.",
        )
        check(
          !prior.length || JSON.parse(prior[0].result).hits,
          "Window complete",
        )
        const busy = sql("SELECT count(*) n FROM leases WHERE id=?").get(id).n
        check(
          body.firstRepeatId === undefined || (prior.length === 1 && !busy),
          "First repeat already assigned or complete.",
        )
        check(
          prior.length + busy < (prior.length ? 4 : 1),
          "Window already assigned or verified. Choose another.",
        )
        check(
          !sql("SELECT 1 FROM leases WHERE player=? AND id=?").get(player, id),
          "Already assigned to you.",
        )
        check(
          sql("SELECT count(*) n FROM leases WHERE player=?").get(player).n < 3,
          "All three probe slots are busy. Finish a window first.",
        )
        sql("INSERT INTO leases VALUES(?,?,?,?)").run(
          id,
          player,
          now + 120000,
          probe,
        )
        db.exec("COMMIT")
      } catch (e) {
        db.exec("ROLLBACK")
        throw e
      }
      return send({ player, id, expires: now + 120000 })
    }
    if (path === "/api/submit") {
      // Finish I/O before checking the live lease and committing synchronously.
      const slice = id < count ? await loadRecording() : undefined
      db.exec("BEGIN IMMEDIATE")
      try {
        check(signedInPilot() === player, "Pilot changed. Refresh before submitting.")
        const lease = sql("SELECT * FROM leases WHERE id=? AND player=?").get(id, player)
        check(
          lease &&
            lease.expires > Date.now() &&
            (body.expires === undefined ||
              (lease.expires === body.expires && lease.probe === probe)),
          "Reservation expired or replaced. Please try again.",
        )
        const result = reference(id,slice)
        check(
          JSON.stringify(body.result) === JSON.stringify(result),
          "Measurement mismatch",
        )
        const points = sql("SELECT 1 FROM runs WHERE id=?").get(id) ? 25 : 10
        sql("INSERT INTO runs VALUES(?,?,?,?,?,?)").run(
          id,
          player,
          lease.probe,
          Date.now(),
          points,
          JSON.stringify(result),
        )
        sql(
          "INSERT INTO team_runs SELECT player,?,team FROM memberships WHERE player=?",
        ).run(id, player)
        sql("DELETE FROM leases WHERE player=? AND id=?").run(player, id)
        db.exec("COMMIT")
        return send({ result, points })
      } catch (e) {
        db.exec("ROLLBACK")
        throw e
      }
    }
    send({}, 404)
  } catch (e) {
    send({ error: e.code ? "Request failed" : e.message }, 400)
  }
}
export const server = createServer(handleRequest)
if (process.argv[1]?.endsWith("server.mjs"))
  server.listen(
    Number(process.env.PORT || 5190),
    process.env.HOST || "127.0.0.1",
    () => console.log("Listener online", server.address()),
  )
