import { count, peakTiming } from "./science.mjs"
import { fetchWindow, checkedPower, checkedCadence } from "./replay.mjs"

self.onmessage = async ({ data: id }: MessageEvent<number>) => {
  try {
    const bytes = await fetchWindow(id)
    if (id < count) {
      const sample = new Float32Array(bytes)
      const result = checkedPower(sample, id)
      self.postMessage({ result, timing: peakTiming(sample, result.channel) })
    } else
      self.postMessage({
        result: checkedCadence(JSON.parse(new TextDecoder().decode(bytes)), id),
      })
  } catch (error) {
    self.postMessage({ error: String(error) })
  }
}
