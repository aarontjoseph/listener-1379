import type { Comparison } from "./cadence.mjs"
import type { analyze } from "./science.mjs"
type Measurement =
  | { result: Comparison }
  | { result: ReturnType<typeof analyze>; thirds: number[] }
export function measure(id: number): Promise<Measurement> {
  const worker = new Worker(new URL("./radio.worker.ts", import.meta.url), {
    type: "module",
  })
  return new Promise<Measurement>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(Error("Observation timed out.")),
      90000,
    )
    worker.onmessage = ({ data }) => {
      clearTimeout(timer)
      if (data.error) reject(Error(data.error))
      else resolve(data)
    }
    worker.onerror = () => {
      clearTimeout(timer)
      reject(Error("Research worker could not start."))
    }
    worker.postMessage(id)
  }).finally(() => worker.terminate())
}
