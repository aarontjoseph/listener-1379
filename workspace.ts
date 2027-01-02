export const loopback =
  location.hostname === "127.0.0.1" && location.protocol === "http:"
const key = "listener-public"
// Privacy settings can make accessing the storage object itself throw. Do
// not silently switch networks or start a fresh ledger when that happens.
function readWorkspace() {
  try {
    const shared = loopback && sessionStorage.getItem(key) === "yes"
    localStorage.getItem("probes")
    return shared
  } catch {
    return null
  }
}
const workspace = readWorkspace()
export const storageBlocked = workspace === null
export const publicMode = workspace === true
// Notify other local tabs without sharing identities, models or credentials.
// The server still checks the connection ID before every paid request.
export const chatChanges =
  loopback && !storageBlocked && typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("listener-chat-session")
    : null
export function switchNetwork() {
  if (publicMode) sessionStorage.removeItem(key)
  else sessionStorage.setItem(key, "yes")
  location.reload()
}
// Authorization is a separate browser navigation. API requests must never
// replay private POST bodies at a redirect destination.
export async function listenerRequest(path: string, options: RequestInit) {
  const response = await fetch(path, {
    ...options,
    mode: "same-origin",
    redirect: "manual",
    cache: "no-store",
  })
  if (response.type === "opaqueredirect")
    throw Error(
      path.startsWith("/api/chat/")
        ? "Listener blocked a redirected ChatGPT request. Check the local app and retry from AI setup."
        : "Listener blocked a redirected network request. Check the server connection.",
    )
  return response
}
export const providerOptions = {
  redirect: "error",
  credentials: "omit",
  referrerPolicy: "no-referrer",
  cache: "no-store",
} as const

export function networkPath(action: string) {
  return (
    (publicMode &&
    /^(state|evidence|claim|submit|pilot|stop|team|review|account|logout)(\/|$)/.test(
      action,
    )
      ? "/community/"
      : "/api/") + action
  )
}
export const workspaceKey = (name: string) =>
  publicMode ? "beta:" + name : name

// A pilot cookie is shared across tabs on one network. Send no identity,
// credentials or research data. Each tab obtains its own server snapshot.
const pilotEvents = new EventTarget()
const pilotChannel =
  !storageBlocked && typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel(workspaceKey("listener-pilot-change"))
    : null
pilotChannel?.addEventListener("message", () =>
  pilotEvents.dispatchEvent(new Event("remote")),
)
export function notifyPilotChange() {
  pilotEvents.dispatchEvent(new Event("local"))
  pilotChannel?.postMessage(null)
}
export function onPilotChange(listener: (event: Event) => void) {
  pilotEvents.addEventListener("local", listener)
  pilotEvents.addEventListener("remote", listener)
  return () => {
    pilotEvents.removeEventListener("local", listener)
    pilotEvents.removeEventListener("remote", listener)
  }
}
