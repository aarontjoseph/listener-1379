import { count, peakTiming } from "./science.mjs"
import { fetchWindow, checkedPower, checkedCadence } from "./replay.mjs"

self.onmessage = async ({
  data: { id, evidence, task },
}: MessageEvent<{ id: number; evidence: boolean; task: number }>) => {
  const reply = (value: unknown, transfer: Transferable[] = []) =>
    self.postMessage({ task, id, value }, { transfer })
  try {
    const bytes = await fetchWindow(id)
    if (id < count) {
      const sample = new Float32Array(bytes)
      const result = checkedPower(sample, id)
      // The viewer takes ownership of the verified sample buffer.
      if (evidence)
        reply({ result, data: sample }, [bytes])
      else reply({ result, timing: peakTiming(sample, result.channel) })
    } else {
      const scans = JSON.parse(new TextDecoder().decode(bytes))
      const result = checkedCadence(scans, id)
      reply(evidence ? { result, scans } : { result })
    }
  } catch (error) {
    self.postMessage({ task, id, error: String(error) })
  }
}
