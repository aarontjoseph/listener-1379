import { fileURLToPath } from "node:url"
import { once } from "node:events"
import assert from "node:assert/strict"

const check = process.argv[2] === "--check"
if (Number(process.versions.node.split(".")[0]) < 24) {
  console.error("Listener needs Node.js 24 or newer.")
  process.exit(1)
}
process.chdir(fileURLToPath(new URL(".", import.meta.url)))
process.env.HOST = "127.0.0.1"
process.env.LISTENER_DB = check ? ":memory:" : "listener.sqlite"
delete process.env.SECURE_COOKIE
const { server } = await import("./server.mjs")
try {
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
    assert.ok((await fetch(origin + "/")).ok)
    assert.equal(
      (await (await fetch(origin + "/campaigns.json")).json()).windows.length,
      400,
    )
    assert.equal((await (await post("status")).json()).connected, false)
    const started = await post("start")
    const auth = new URL((await started.json()).url)
    assert.equal(auth.origin, "https://auth.openai.com")
    assert.equal(
      auth.searchParams.get("redirect_uri"),
      origin + "/auth/callback",
    )
    const ready = await fetch(origin + "/api/chat/ready", {
      method: "POST",
      redirect: "error",
      headers: {
        origin,
        "content-type": "application/json",
        cookie: started.headers
          .getSetCookie()
          .map((c) => c.split(";")[0])
          .join("; "),
      },
      body: JSON.stringify({ state: auth.searchParams.get("state") }),
    })
    assert.equal((await ready.json()).ready, true)
    console.log(
      "Local app and sign-in route passed. ChatGPT access has not been tested.",
    )
    const { work } = await import("./worker.mjs")
    const validated = await work({
      origin,
      limit: 2,
      slots: 2,
      campaign: "cadence-v1",
      log: () => {},
    })
    assert.equal(validated, 2)
    const state = await (await fetch(origin + "/api/state")).json()
    assert.equal(state.active.length, 0)
    assert.equal(new Set(state.runs.map((row) => row.id)).size, 2)
    console.log("Two CPU probes validated separate radio windows in memory.")
    server.close()
  } else {
    console.log("Open " + origin + "/?setup=ai in your browser.")
    console.log("Keep this terminal open. Press Ctrl+C to stop Listener.")
  }
} catch (error) {
  server.close()
  console.error(
    error.code === "EADDRINUSE"
      ? "Port 5190 is already in use. Close the previous server before starting Listener."
      : "Listener could not start or verify this installation. Check Node.js and extract the complete ZIP into a writable folder.",
  )
  process.exitCode = 1
}
