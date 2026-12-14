import { analyze, count, stability } from "./science.mjs"
import { compare } from "./cadence.mjs"

self.onmessage = async ({ data: id }: MessageEvent<number>) => {
  try {
    const response = await fetch(
      "/api/" + (id < count ? "data/" : "cadence/") + id,
    )
    if (!response.ok) throw Error("Unable to download observation.")
    if (id < count) {
      const sample = new Float32Array(await response.arrayBuffer())
      const result = analyze(sample, id)
      self.postMessage({ result, thirds: stability(sample, result.channel) })
    } else self.postMessage({ result: compare(await response.json(), id) })
  } catch (error) {
    self.postMessage({ error: String(error) })
  }
}
