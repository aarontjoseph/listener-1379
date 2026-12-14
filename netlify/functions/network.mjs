import { getStore } from "@netlify/blobs"
import { shared } from "../../shared.mjs"
import pg from "pg"
let pool
const stateCache = {}
import { respond } from "../../hosted.mjs"
import references from "../../.generated/references.json" with { type: "json" }
export default async (request, context) => {
  const path = new URL(request.url).pathname.replace(
    /^\/(api|\.netlify\/functions\/network)\//,
    "",
  )
  if (path.startsWith("chat/"))
    return Response.json(
      {
        error:
          "ChatGPT sign-in runs on your own computer. Download Listener from Network to connect.",
      },
      { status: 403 },
    )
  try {
    if (!process.env.LISTENER_POSTGRES_URL) {
      const live = new URL(request.url).hostname === "listener-1379.netlify.app"
      const name = live ? "research-v1" : "preview-" + context.deploy.id
      const store = getStore({
        name,
        consistency: "strong",
      })
      if (stateCache.name !== name) {
        stateCache.name = name
        stateCache.snapshot = {}
      }
      return await shared(
        store,
        request,
        path,
        references,
        context.ip,
        stateCache.snapshot,
      )
    }
    pool ??= new pg.Pool({
      connectionString: process.env.LISTENER_POSTGRES_URL,
      max: 3,
    })
    const client = await pool.connect()
    try {
      return await respond(client, request, path, references, context.ip)
    } finally {
      client.release()
    }
  } catch (e) {
    console.error("Network unavailable", e.code || e.name)
    return Response.json(
      { error: "Research network unavailable. Please retry." },
      { status: 503 },
    )
  }
}
