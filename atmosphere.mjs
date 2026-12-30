import samples from "./wasp39.json" with { type: "json" }
import { spectrum, spectralChecks } from "./methods.ts"
import { same } from "./replay.mjs"

export const atmosphereLimit = 128 * 1024

export function atmosphereReport() {
  return {
    method: "wasp39-contrast-1",
    planet: "WASP-39 b",
    instrument: "JWST NIRSpec G395H",
    source: "https://arxiv.org/abs/2211.10488",
    inputUnits:
      "Wavelength and bandwidth in micrometers. Depth and upper uncertainty in percent.",
    assumptions:
      "Independent symmetric errors from upper uncertainties. No covariance or instrument systematics. Widths share samples. No biological inference.",
    medianContrastPpm: spectrum(samples).difference,
    checks: spectralChecks(samples),
    samples: samples.map(row => ({ ...row })),
  }
}

export function reproduceAtmosphere(text) {
  if (typeof text !== "string" || new TextEncoder().encode(text).length > atmosphereLimit)
    throw Error("Invalid report size.")
  // Compare against the release's original spectrum, never an input file's
  // self-reported source or a calculation using substituted samples.
  const expected = atmosphereReport()
  const supplied = JSON.parse(text)
  if (!same(expected.samples, supplied?.samples)) throw Error("Spectrum mismatch.")
  // Math.hypot rounding can vary across JS engines. Allow only floating
  // point noise in propagated errors, never in samples or omission results.
  for (const [i, row] of expected.checks.entries()) {
    const check = supplied.checks?.[i]
    if (typeof check?.errorPpm === "number" &&
        Math.abs(check.errorPpm - row.errorPpm) <= 1e-10)
      check.errorPpm = row.errorPpm
  }
  if (!same(expected, supplied)) throw Error("Report mismatch.")
  return {
    method: expected.method,
    samples: expected.samples.length,
    omissions: expected.checks.reduce((n, row) => n + row.omissions.length, 0),
    bands: expected.checks.map(({ widthNm, contrastPpm, errorPpm }) =>
      ({ widthNm, contrastPpm, errorPpm })),
  }
}
