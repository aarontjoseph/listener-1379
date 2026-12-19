import type { Comparison } from "./cadence.mjs"
import type { analyze, peakTiming } from "./science.mjs"
type Measurement =
  | { result: Comparison }
  | {
      result: ReturnType<typeof analyze>
      timing: ReturnType<typeof peakTiming>
    }
export function measure(
  id: number,
  signal?: AbortSignal,
): Promise<Measurement> {
  signal?.throwIfAborted()
  const worker = new Worker(new URL("./radio.worker.ts", import.meta.url), {
    type: "module",
  })
  let cancel: () => void, timer: ReturnType<typeof setTimeout>
  return new Promise<Measurement>((resolve, reject) => {
    cancel = () => reject(signal?.reason)
    signal?.addEventListener("abort", cancel, { once: true })
    timer = setTimeout(() => reject(Error("Observation timed out.")), 90000)
    worker.onmessage = ({ data }) => {
      if (data.error) reject(Error(data.error))
      else resolve(data)
    }
    worker.onerror = () => {
      reject(Error("Research worker could not start."))
    }
    worker.postMessage(id)
  }).finally(() => {
    clearTimeout(timer)
    signal?.removeEventListener("abort", cancel)
    worker.terminate()
  })
}
