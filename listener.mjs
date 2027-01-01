import { fileURLToPath } from "node:url"
import { once } from "node:events"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { join } from "node:path"
import { createServer } from "node:http"
import { createHash } from "node:crypto"
import { readFileSync, lstatSync } from "node:fs"

// portable.mjs fills this list only in the ZIP. A source checkout can
// rebuild the frontend independently of the launcher.
const packedAssets = /* portable assets */ []
const check = process.argv[2] === "--check"
const checkAuth = process.argv[2] === "--check-auth"
const openSetup = process.argv[2] === "--open"
if (
  process.argv.length > 3 ||
  (process.argv.length === 3 && !check && !checkAuth && !openSetup)
) {
  console.error("Usage: node listener.mjs [--open | --check | --check-auth]")
  process.exit(2)
}
if (Number(process.versions.node.split(".")[0]) < 24) {
  console.error("Listener needs Node.js 24 or newer.")
  process.exit(1)
}
process.chdir(fileURLToPath(new URL(".", import.meta.url)))
let stage = "loading the server, dependencies and radio catalog"
if (checkAuth) {
  try {
    const { checkIssuer } = await import("./chatgpt.mjs")
    const result = await checkIssuer()
    if (result.reachable) {
      console.log(
        "Public ChatGPT sign-in keys reached. Account and model access were not tested.",
      )
    } else {
      console.error("Could not load public ChatGPT sign-in keys.", result.hint)
      process.exitCode = 1
    }
  } catch {
    console.error(
      "Could not load public ChatGPT sign-in keys. Run node listener.mjs --check offline, then check this computer's clock and HTTPS connection to auth.openai.com.",
    )
    process.exitCode = 1
  }
} else await runLocal()

// Only open our own loopback setup page after binding the port. Never send a
// participant identity or authorization URL to a shell or browser launcher.
function openBrowser(url) {
  const fallback = () =>
    console.error("Open the local link printed above manually.")
  try {
    const command =
      process.platform === "win32"
        ? join(process.env.SystemRoot, "explorer.exe")
        : process.platform === "darwin"
          ? "/usr/bin/open"
          : "xdg-open"
    const child = spawn(command, [url], {
      shell: false,
      stdio: "ignore",
      windowsHide: true,
    })
    child.once("error", fallback)
    child.once("exit", (code) => {
      if (code) fallback()
    })
    child.unref()
  } catch {
    fallback()
  }
}

function setupAssets(html) {
  const files = [...html.matchAll(/(?:src|href)="(\/assets\/index-[\w-]+\.(?:js|css))"/g)]
    .map(match => match[1])
  assert.ok(files.some(file => file.endsWith(".js")))
  assert.ok(files.some(file => file.endsWith(".css")))
  return files
}

async function runLocal() {
  process.env.HOST = "127.0.0.1"
  process.env.LISTENER_DB = check ? ":memory:" : "listener.sqlite"
  delete process.env.SECURE_COOKIE
  let server
  try {
    // Check the extraction and own the port before importing server.mjs,
    // which opens and migrates the local research database.
    stage = "checking the AI setup page and its JavaScript and CSS"
    for (const file of setupAssets(readFileSync("dist/index.html", "utf8"))) {
      const entry = lstatSync("dist" + file)
      assert.ok(entry.isFile() && entry.size > 0)
    }
    // A partial extraction can leave a nonempty bundle, or an old page
    // pointing at a complete but incompatible set of scripts.
    for (const [path, bytes, digest] of packedAssets) {
      stage = path.includes(".worker-")
        ? "checking the packaged research workers"
        : "checking the packaged AI setup page and browser files"
      const file = lstatSync(path)
      assert.ok(file.isFile() && file.size === bytes)
      assert.equal(createHash("sha256").update(readFileSync(path)).digest("hex"), digest)
    }
    stage = "checking the campaign manifest"
    const { manifest } = await import("./campaigns.mjs")
    const expected = manifest()
    assert.deepEqual(JSON.parse(readFileSync("dist/campaigns.json", "utf8")), expected)
    stage = "starting the local server"
    let handler
    server = createServer((req, res) => {
      if (handler) return handler(req, res)
      res.writeHead(503, { "Cache-Control": "no-store", "Retry-After": "1" })
      res.end("Listener is starting. Reload in a moment.")
    })
    server.listen(check ? 0 : 5190, "127.0.0.1")
    await once(server, "listening")
    stage = "loading the server, dependencies and local database"
    handler = (await import("./server.mjs")).handleRequest
    assert.equal(typeof handler, "function")
    const origin = "http://127.0.0.1:" + server.address().port
    if (check) {
      const post = async (action) =>
        fetch(origin + "/api/chat/" + action, {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: "{}",
          redirect: "error",
        })
      stage = "checking the AI setup page and its JavaScript and CSS"
      const page = await fetch(origin + "/?setup=ai", { redirect: "error" })
      assert.ok(page.ok)
      const html = await page.text()
      for (const asset of setupAssets(html)) {
        const type = asset.endsWith(".js") ? "text/javascript" : "text/css"
        const response = await fetch(origin + asset, { redirect: "error" })
        assert.ok(
          response.ok && response.headers.get("content-type")?.startsWith(type),
        )
        assert.ok((await response.arrayBuffer()).byteLength)
      }
      stage = "checking the campaign manifest"
      assert.deepEqual(
        await (await fetch(origin + "/campaigns.json")).json(),
        expected,
      )
      stage = "checking the local ChatGPT session"
      assert.equal((await (await post("status")).json()).connected, false)
      stage = "checking the ChatGPT authorization URL"
      const started = await post("start")
      const auth = new URL((await started.json()).url)
      assert.equal(auth.origin, "https://auth.openai.com")
      assert.equal(
        auth.searchParams.get("redirect_uri"),
        origin + "/auth/callback",
      )
      const state = auth.searchParams.get("state")
      assert.ok(state)
      assert.equal(auth.searchParams.get("code_challenge_method"), "S256")
      assert.ok(
        auth.searchParams
          .get("scope")
          ?.split(" ")
          .includes("chatgpt.tokens.use.direct"),
      )
      stage = "checking local sign-in session persistence"
      const cookie = started.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; ")
      const ready = await fetch(origin + "/api/chat/ready", {
        method: "POST",
        redirect: "error",
        headers: {
          origin,
          "content-type": "application/json",
          cookie: "pilot_check=1;" + cookie.replaceAll("; ", ";"),
        },
        body: JSON.stringify({ state }),
      })
      assert.equal((await ready.json()).ready, true)
      stage = "checking the local sign-in callback"
      // Exercise a cancelled return without opening the issuer or exchanging a code.
      const callback =
        origin +
        "/auth/callback?" +
        new URLSearchParams({ state, error: "access_denied" })
      for (const [binding, expected] of [
        ["", "browser"],
        ["pilot_check=1;  " + cookie.replaceAll("; ", ";  "), "denied"],
        [cookie, "expired"],
      ]) {
        const result = await fetch(callback, {
          redirect: "manual",
          headers: { cookie: binding },
        })
        assert.equal(result.status, 303)
        assert.equal(result.headers.get("location"), "/?discovery=" + expected)
        assert.equal(result.headers.get("set-cookie"), null)
      }
      console.log("Local cancellation and single-use callback checks passed.")
      await checkSignIn(origin)
      console.log(
        "Offline simulation passed for signed sign-in, model selection, review usage and sign-out.",
      )
      console.log(
        "Local app and sign-in route passed. ChatGPT access has not been tested.",
      )
      stage = "validating two archived windows with the CPU workers"
      const { work } = await import("./worker.mjs")
      const validated = await work({
        origin,
        limit: 2,
        slots: 2,
        campaign: "cadence-v1",
        log: () => {},
      })
      assert.equal(validated, 2)
      const network = await (await fetch(origin + "/api/state")).json()
      assert.equal(network.active.length, 0)
      assert.equal(new Set(network.runs.map((row) => row.id)).size, 2)
      console.log("Two CPU probes validated separate radio windows in memory.")
      server.close()
    } else {
      console.log("Open " + origin + "/?setup=ai in your browser.")
      console.log("Keep this terminal open. Press Ctrl+C to stop Listener.")
      if (openSetup) openBrowser(origin + "/?setup=ai")
    }
  } catch (error) {
    server?.close()
    console.error(
      error.code === "EADDRINUSE"
        ? "Port 5190 is already in use. Close the previous server before starting Listener."
        : "Listener failed while " +
            stage +
            (stage.startsWith("checking the packaged")
              ? ". Files are missing, damaged or from different releases. Extract the complete ZIP into a new folder. Keep your original folder and database."
              : ". Check Node.js and extract the complete ZIP into a writable folder."),
    )
    process.exitCode = 1
  }
}

// Exercise the installed handler in isolation. This simulation has no HTTP
// listener, persistent state or path to a live issuer or model.
async function checkSignIn(origin) {
  stage = "loading the local sign-in verifier"
  const { DatabaseSync } = await import("node:sqlite")
  const { generateKeyPair, SignJWT } = await import("jose")
  const { connection } = await import("./chatgpt.mjs")
  const { privateKey, publicKey } = await generateKeyPair("RS256")
  const db = new DatabaseSync(":memory:")
  const host = new URL(origin)
  const cookies = new Map()
  const client = "oaiapp_offline"
  let nonce,
    keyUnavailable = false,
    expired = false,
    early = false,
    responseDate = "",
    modelOffline = false,
    authorized = false,
    reviews = 0
  async function provider(url, options) {
    if (url === "https://auth.openai.com/api/accounts/oauth/token") {
      assert.equal(options.body.get("client_id"), client)
      const id_token = await new SignJWT({
        nonce,
        ...(early ? { nbf: Math.floor(Date.now() / 1000) + 60 } : {}),
      })
        .setProtectedHeader({ alg: "RS256" })
        .setIssuer("https://auth.openai.com")
        .setSubject("offline-check")
        .setAudience(client)
        .setIssuedAt()
        .setExpirationTime(expired ? Math.floor(Date.now() / 1000) - 60 : "2m")
        .sign(privateKey)
      return Response.json({
        id_token,
        access_token: "offline-only",
        expires_in: 120,
        scope: authorized ? "chatgpt.tokens.use.direct" : "openid",
      }, { headers: responseDate ? { Date: responseDate } : {} })
    }
    assert.ok(authorized)
    assert.equal(options.headers.Authorization, "Bearer offline-only")
    if (modelOffline)
      throw new TypeError("Private network detail", { cause: { code: "ENOTFOUND" } })
    if (url === "https://api.openai.com/v1/models")
      return Response.json({
        models: [
          { slug: "hidden", visibility: "hide" },
          { slug: "offline-model", visibility: "list" },
        ],
      })
    assert.equal(url, "https://api.openai.com/v1/responses")
    reviews++
    return new Response(
      'data: {"type":"response.output_text.delta","delta":"off"}\n\n' +
        'data: {"type":"response.completed","response":{"output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"offline"}]}],"usage":{"total_tokens":42}}}\n\n',
    )
  }
  try {
    const chat = connection(db, provider, async () => {
      if (keyUnavailable) throw Error("Private diagnostic detail")
      return publicKey
    })
    async function call(url, body = {}) {
      let result
      const req = {
        url,
        socket: {
          localPort: Number(host.port),
          localAddress: host.hostname,
          remoteAddress: host.hostname,
        },
        headers: {
          origin,
          host: host.host,
          cookie: [...cookies.values()].join("; "),
        },
      }
      const res = {
        once() {},
        end() {},
        writeHead(status, headers) {
          assert.equal(status, 303)
          result = headers.Location
        },
        setHeader(name, values) {
          if (name !== "Set-Cookie") return
          for (const value of [values].flat())
            cookies.set(value.split("=")[0], value.split(";")[0])
        },
      }
      await chat(req, res, url.split("?")[0], body, (value) => {
        result = value
      })
      return result
    }
    async function signIn(wrongNonce = false) {
      const { searchParams } = new URL((await call("/api/chat/start")).url)
      nonce = wrongNonce ? "wrong-return" : searchParams.get("nonce")
      assert.ok(nonce)
      const query = new URLSearchParams({
        state: searchParams.get("state"),
        code: "offline",
        client_id: client,
      })
      const ready = await call("/api/chat/ready", {
        state: query.get("state"), bindSelection: true,
      })
      assert.equal(ready.ready, true)
      assert.match(ready.selectionId, /^[0-9a-f-]{36}$/)
      const redirect = await call("/auth/callback?" + query)
      const returned = new URL(redirect, origin)
      assert.equal(returned.hash, returned.search === "?discovery=connected"
        ? "#selection=" + ready.selectionId : "")
      return returned.pathname + returned.search
    }
    stage = "checking rejection of a mismatched signed return offline"
    assert.equal(await signIn(true), "/?discovery=invalid")
    assert.deepEqual(await call("/api/chat/status"), { connected: false })
    stage = "checking unavailable signing keys and expired returns offline"
    keyUnavailable = true
    assert.equal(await signIn(), "/?discovery=signingkeys")
    keyUnavailable = false
    expired = true
    assert.equal(await signIn(), "/?discovery=identityexpired")
    stage = "checking clock diagnostics without relaxing sign-in deadlines"
    responseDate = new Date(Date.now() - 300000).toUTCString()
    assert.equal(await signIn(), "/?discovery=identity-ahead")
    responseDate = new Date(Date.now() + 300000).toUTCString()
    assert.equal(await signIn(), "/?discovery=identityexpired")
    expired = false
    early = true
    assert.equal(await signIn(), "/?discovery=identity-behind")
    responseDate = "invalid"
    assert.equal(await signIn(), "/?discovery=identity-early")
    responseDate = new Date().toUTCString()
    assert.equal(await signIn(), "/?discovery=identity-early")
    early = false
    responseDate = ""
    assert.deepEqual(await call("/api/chat/status"), { connected: false })
    stage = "checking refusal of missing plan permission offline"
    assert.equal(await signIn(), "/?discovery=permission")
    assert.deepEqual(await call("/api/chat/status"), { connected: false })
    stage = "verifying a simulated signed ChatGPT return"
    authorized = true
    assert.equal(await signIn(), "/?discovery=connected")
    stage = "checking a signed-in session with an unreachable model host"
    modelOffline = true
    const failedLookup = await call("/api/chat/status")
    assert.match(failedLookup.modelError, /DNS could not resolve api\.openai\.com/)
    assert.doesNotMatch(JSON.stringify(failedLookup), /Private|connectionId/)
    assert.equal(failedLookup.connected, false)
    assert.equal(reviews, 0)
    modelOffline = false
    stage = "checking simulated model access and session isolation"
    const status = await call("/api/chat/status")
    assert.deepEqual(status.models, ["offline-model"])
    assert.ok(status.connectionId)
    const sample = { input: "offline", model: status.models[0] }
    assert.equal((await call("/api/chat/review", sample)).notSent, true)
    assert.equal(reviews, 0)
    stage = "checking simulated review output and token reporting"
    assert.deepEqual(
      await call("/api/chat/review", {
        ...sample,
        connectionId: status.connectionId,
      }),
      { ai: "offline", tokens: 42 },
    )
    assert.equal(reviews, 1)
    stage = "clearing the simulated local registration"
    await call("/api/chat/forget")
    assert.deepEqual(await call("/api/chat/status"), { connected: false })
    assert.equal(
      db.prepare("SELECT COUNT(*) AS n FROM registrations").get().n,
      0,
    )
  } finally {
    db.close()
  }
}
