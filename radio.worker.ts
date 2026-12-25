import { count, peakTiming } from "./science.mjs"
import { fetchWindow, checkedPower, checkedCadence } from "./replay.mjs"

self.onmessage = async ({
  data: { id, evidence },
}: MessageEvent<{ id: number; evidence: boolean }>) => {
  try {
    const bytes = await fetchWindow(id)
    if (id < count) {
      const sample = new Float32Array(bytes)
      const result = checkedPower(sample, id)
      // The viewer takes ownership of the verified sample buffer.
      if (evidence)
        self.postMessage({ result, data: sample }, { transfer: [bytes] })
      else self.postMessage({ result, timing: peakTiming(sample, result.channel) })
    } else {
      const scans = JSON.parse(new TextDecoder().decode(bytes))
      const result = checkedCadence(scans, id)
      self.postMessage(evidence ? { result, scans } : { result })
    }
  } catch (error) {
    self.postMessage({ error: String(error) })
  }
}
