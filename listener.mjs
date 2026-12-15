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
    const auth = new URL((await (await post("start")).json()).url)
    assert.equal(auth.origin, "https://auth.openai.com")
    assert.equal(
      auth.searchParams.get("redirect_uri"),
      origin + "/auth/callback",
    )
    console.log(
      "Local app and sign-in route passed. ChatGPT access has not been tested.",
    )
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
