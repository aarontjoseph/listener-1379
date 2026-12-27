import { total, hostFor, windowLabel, archive } from "./cadence.mjs"
import { source, band, count } from "./science.mjs"
import hashes from "./window-hashes.json" with { type: "json" }

// Preserve published ranges, even when the catalogue grows.
export const campaigns = Object.freeze(
  [
    {
      name: "hip35136-v1",
      start: 0,
      end: 256,
      method: "persistent-1",
      source,
      referenceSha256:
        "d9e23162b8b428db44c902c94d6b6dc29a1b9c2d13fde25b45b16ea60f11aaf5",
    },
    {
      name: "cadence-v1",
      start: 256,
      end: 400,
      method: "cadence-1",
      source: archive,
      referenceSha256:
        "dbabc58cab0f0743ee32f76f2e5953f99975acd8b6c0d6c4fa75830ecbd0c367",
    },
  ].map((c) => Object.freeze(c)),
)

export function scope(name) {
  if (name === undefined) return { start: 0, end: total }
  return campaigns.find((c) => c.name === name)
}
export function contains(range, id) {
  return Number.isInteger(id) && id >= range.start && id < range.end
}
// Omit id, next and host on a strict first repeat. Older servers must reject
// the request instead of silently assigning a later repeat or another window.
export function claimId(body) {
  if (body.firstRepeatId === undefined) return body.id
  return body.verify === true && body.id === undefined &&
    body.next === undefined && body.host === undefined &&
    Number.isInteger(body.firstRepeatId) ? body.firstRepeatId : null
}
export function identity(id) {
  const c = campaigns.find((c) => contains(c, id))
  if (!c) throw Error("Unknown campaign window")
  return {
    campaign: c.name,
    key: [c.name, c.method, id - c.start].join("/"),
    windowSha256: hashes[id],
    referenceSha256: c.referenceSha256,
  }
}
export function manifest() {
  if (
    hashes.length !== total ||
    campaigns.at(-1).end !== total ||
    campaigns.some(
      (c, i) =>
        c.start !== (campaigns[i - 1]?.end ?? 0) ||
        c.end <= c.start ||
        scope(c.name) !== c,
    )
  )
    throw Error("Inconsistent campaign ranges")
  return {
    schema: "listener-campaigns-1",
    campaigns,
    windows: Array.from({ length: total }, (_, id) => {
      const { key, windowSha256 } = identity(id)
      return {
        id,
        window: id + 1,
        key,
        host: hostFor(id),
        band: id < count ? band(id) : windowLabel(id),
        data: "/api/" + (id < count ? "data/" : "cadence/") + id,
        windowSha256,
      }
    }),
  }
}
export async function verifyCampaigns(refs) {
  const { windows } = manifest()
  if (refs.length !== windows.length) throw Error("Incomplete release")
  for (const c of campaigns) {
    const pairs = refs.slice(c.start, c.end).map((r, i) => {
      const w = windows[c.start + i]
      if (
        r.id !== w.id ||
        r.host !== w.host ||
        r.band !== w.band ||
        r.measurement.method !== c.method ||
        r.provenance.source !== c.source ||
        r.provenance.data !== w.data
      )
        throw Error("Campaign metadata changed at window " + w.window)
      return [w.windowSha256, r]
    })
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(JSON.stringify(pairs)),
    )
    const hex = Array.from(new Uint8Array(digest), (v) =>
      v.toString(16).padStart(2, "0"),
    ).join("")
    if (hex !== c.referenceSha256)
      throw Error("Published campaign changed: " + c.name)
  }
}
