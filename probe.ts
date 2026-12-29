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

// Only successful probes can return to the idle pool. Active requests
// always own a dedicated worker, including cancellable local replays.
const idle = new Map<Worker, number>()
let sequence = 0
function discard(worker: Worker) {
  window.clearTimeout(idle.get(worker))
  idle.delete(worker)
  worker.terminate()
}
function clearIdle() {
  for (const worker of idle.keys()) discard(worker)
}
window.addEventListener("pagehide", clearIdle)
document.addEventListener("visibilitychange", () => {
  if (document.hidden) clearIdle()
})
function acquire() {
  const worker = idle.keys().next().value
  if (!worker) return new Worker(new URL("./radio.worker.ts", import.meta.url), {
    type: "module",
  })
  window.clearTimeout(idle.get(worker))
  idle.delete(worker)
  return worker
}
function release(worker: Worker) {
  if (document.hidden || idle.size >= 3) return discard(worker)
  worker.onmessage = worker.onerror = worker.onmessageerror = () => discard(worker)
  idle.set(worker, window.setTimeout(() => discard(worker), 10000))
}

function runProbe<T extends Evidence | Measurement>(
  id: number,
  evidence: boolean,
  signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted()
  const worker = acquire()
  const task = ++sequence
  let reusable = false
  let cancel: () => void, timer: ReturnType<typeof setTimeout>
  return new Promise<T>((resolve, reject) => {
    cancel = () => reject(signal?.reason)
    signal?.addEventListener("abort", cancel, { once: true })
    timer = setTimeout(() => reject(Error("Observation timed out.")), 90000)
    worker.onmessage = ({ data }) => {
      if (data?.task !== task || data.id !== id)
        reject(Error("Unexpected observation response."))
      else if (data.error) reject(Error(data.error))
      else if (!data.value?.result) reject(Error("Missing observation result."))
      else {
        reusable = true
        resolve(data.value)
      }
    }
    worker.onerror = worker.onmessageerror = () => {
      reject(Error("Research worker could not start."))
    }
    worker.postMessage({ id, evidence, task })
  }).finally(() => {
    clearTimeout(timer)
    signal?.removeEventListener("abort", cancel)
    if (reusable && !signal?.aborted) release(worker)
    else discard(worker)
  })
}
