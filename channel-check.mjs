import { width } from "./science.mjs"
export const benchmark =
  "73b600c3c0297fbd6b303c2dcc0b57b2fef8a5e02acaa0256f15e0bd956c34ed"
export const maxBytes = 65536
export const archive = "hip35136-window-3"
export const cases = [
  { name: "null", targets: [] },
  { name: "persistent", targets: [0, 73, 255] },
  { name: "limited", targets: [19, 151] },
  { name: "interference", targets: [] },
  { name: archive, targets: null },
]

function exact(value, keys) {
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((k) => Object.hasOwn(value, k))
  )
}
export function score(prediction) {
  return evaluate(prediction, benchmark, cases)
}
export function evaluate(prediction, benchmark, cases) {
  if (
    !exact(prediction, ["benchmark", "method", "channels"]) ||
    prediction.benchmark !== benchmark ||
    typeof prediction.method !== "string" ||
    !/^[a-z][a-z0-9-]{0,46}-[1-9][0-9]{0,5}$/.test(prediction.method) ||
    !exact(
      prediction.channels,
      cases.map((c) => c.name),
    )
  )
    throw Error(
      "Expected this benchmark, a versioned method and every channel list.",
    )
  let recovered = 0,
    planted = 0,
    extra = 0
  const results = []
  for (const { name, targets } of cases) {
    const found = prediction.channels[name]
    if (
      !Array.isArray(found) ||
      found.length > width ||
      new Set(found).size !== found.length ||
      !found.every((n) => Number.isInteger(n) && n >= 0 && n < width)
    )
      throw Error(
        "Expected unique integer offsets from 0 to 255 for " + name + ".",
      )
    const offsets = [...found].sort((a, b) => a - b)
    if (targets === null) {
      results.push({ name, offsets, groundTruth: "unknown" })
      continue
    }
    const missed = targets.filter((c) => !found.includes(c))
    const other = offsets.filter((c) => !targets.includes(c))
    recovered += targets.length - missed.length
    planted += targets.length
    extra += other.length
    results.push({ name, offsets, missed, extra: other })
  }
  return {
    benchmark,
    method: prediction.method,
    synthetic: {
      recovered,
      planted,
      extra,
      nonTargets:
        cases.filter((c) => c.targets !== null).length * width - planted,
    },
    results,
  }
}
