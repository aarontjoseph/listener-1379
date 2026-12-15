import { calibrate } from "./calibration.mjs"
import { observationPath } from "./replay.mjs"
self.onmessage = async ({ data: id }: MessageEvent<number>) => {
  try {
    const response = await fetch(observationPath(id), {
      signal: AbortSignal.timeout(60000),
    })
    if (!response.ok) throw Error()
    self.postMessage(await calibrate(await response.arrayBuffer(), id))
  } catch {
    self.postMessage(null)
  }
}
