import { fileURLToPath } from "node:url"
import { once } from "node:events"
import assert from "node:assert/strict"

const check = process.argv[2] === "--check"
if (process.argv.length > 3 || (process.argv.length === 3 && !check)) {
  console.error("Usage: node listener.mjs [--check]")
  process.exit(2)
}
if (Number(process.versions.node.split(".")[0]) < 24) {
  console.error("Listener needs Node.js 24 or newer.")
  process.exit(1)
}
process.chdir(fileURLToPath(new URL(".", import.meta.url)))
process.env.HOST = "127.0.0.1"
process.env.LISTENER_DB = check ? ":memory:" : "listener.sqlite"
delete process.env.SECURE_COOKIE
let server
let stage = "loading the server, dependencies and radio catalog"
try {
  server = (await import("./server.mjs")).server
  stage = "starting the local server"
  server.listen(check ? 0 : 5190, "127.0.0.1")
  await once(server, "listening")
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
    for (const [extension, type] of [
      ["js", "text/javascript"],
      ["css", "text/css"],
    ]) {
      const asset = [
        ...html.matchAll(
          /(?:src|href)="(\/assets\/index-[\w-]+\.(?:js|css))"/g,
        ),
      ].find((match) => match[1].endsWith("." + extension))
      assert.ok(asset)
      const response = await fetch(origin + asset[1], { redirect: "error" })
      assert.ok(
        response.ok && response.headers.get("content-type")?.startsWith(type),
      )
      assert.ok((await response.arrayBuffer()).byteLength)
    }
    stage = "checking the campaign manifest"
    assert.equal(
      (await (await fetch(origin + "/campaigns.json")).json()).windows.length,
      400,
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
        cookie,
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
      ["", "expired"],
      [cookie, "denied"],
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
  }
} catch (error) {
  server?.close()
  console.error(
    error.code === "EADDRINUSE"
      ? "Port 5190 is already in use. Close the previous server before starting Listener."
      : "Listener failed while " +
          stage +
          ". Check Node.js and extract the complete ZIP into a writable folder.",
  )
  process.exitCode = 1
}
