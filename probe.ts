import type { Comparison, Scan } from "./cadence.mjs"
import type { analyze, peakTiming } from "./science.mjs"
type Measurement =
  | { result: Comparison }
  | {
      result: ReturnType<typeof analyze>
      timing: ReturnType<typeof peakTiming>
    }
type Evidence =
  | { result: Comparison; scans: Scan[] }
  | { result: ReturnType<typeof analyze>; data: Float32Array }

export function measure(id: number, signal?: AbortSignal) {
  return runProbe<Measurement>(id, false, signal)
}

export function measureWithEvidence(id: number) {
  return runProbe<Evidence>(id, true)
}

function runProbe<T extends Evidence | Measurement>(
  id: number,
  evidence: boolean,
  signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted()
  const worker = new Worker(new URL("./radio.worker.ts", import.meta.url), {
    type: "module",
  })
  let cancel: () => void, timer: ReturnType<typeof setTimeout>
  return new Promise<T>((resolve, reject) => {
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
    worker.postMessage({ id, evidence })
  }).finally(() => {
    clearTimeout(timer)
    signal?.removeEventListener("abort", cancel)
    worker.terminate()
  })
}
