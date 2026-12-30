import { screenInfrared, infraredSensitivity, wiseExample } from "./methods.ts"
import { same } from "./replay.mjs"

export const infraredLimit = 8 * 1024 * 1024

export function infraredExport(data, local) {
  return { ...data, input: local ? "local CSV" : "HD 69830 · AllWISE" }
}

// The caller supplies a screen of the selected CSV or the bundled example.
// Never take measurements, paths or exclusion counts from the report itself.
export function checkInfrared(text, batch) {
  if (typeof text !== "string" || new TextEncoder().encode(text).length > infraredLimit)
    throw Error("Report exceeds 8 MiB.")
  const supplied = JSON.parse(text)
  const screen = batch ?? screenInfrared(wiseExample)
  const data = supplied?.method === "afterglow-correlation-1"
    ? infraredSensitivity(screen) : screen
  const expected = infraredExport(data, !!batch)
  if (!Array.isArray(supplied?.sources) || supplied.sources.length !== expected.sources.length)
    throw Error("Source count mismatch.")
  // Allow last-bit differences in hypot and exponentiation across engines.
  // Original photometry, ordering, classifications and counts remain exact.
  const derived = ["errorMag", "lowerMag", "upperMag", "relativeRatio", "minRatio", "maxRatio"]
  for (const [i, source] of expected.sources.entries()) {
    const row = supplied.sources[i]
    for (const key of derived) {
      const n = row?.[key]
      if (typeof n === "number" && Number.isFinite(n) &&
          Math.abs(n - source[key]) <= 1e-12 * Math.abs(source[key]))
        row[key] = source[key]
    }
  }
  if (!same(expected, supplied)) throw Error("Infrared results differ.")
  return { method: data.method, accepted: data.sources.length }
}
