export const loopback =
  location.hostname === "127.0.0.1" && location.protocol === "http:"
const key = "listener-public"
export const publicMode = loopback && sessionStorage.getItem(key) === "yes"
export function switchNetwork() {
  if (publicMode) sessionStorage.removeItem(key)
  else sessionStorage.setItem(key, "yes")
  location.reload()
}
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
