import { analyze, count, stability } from "./science.mjs"
import { compare } from "./cadence.mjs"
import { fetchWindow } from "./replay.mjs"

self.onmessage = async ({ data: id }: MessageEvent<number>) => {
  try {
    const bytes = await fetchWindow(id)
    if (id < count) {
      const sample = new Float32Array(bytes)
      const result = analyze(sample, id)
      self.postMessage({ result, thirds: stability(sample, result.channel) })
    } else
      self.postMessage({
        result: compare(JSON.parse(new TextDecoder().decode(bytes)), id),
      })
  } catch (error) {
    self.postMessage({ error: String(error) })
  }
}
