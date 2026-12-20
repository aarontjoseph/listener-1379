import { calibrate, gridCheck, gridIds } from "./calibration.mjs"
import { observationPath } from "./replay.mjs"
async function read(id: number) {
  const response = await fetch(observationPath(id), {
    signal: AbortSignal.timeout(60000),
  })
  if (!response.ok) throw Error()
  return response.arrayBuffer()
}
self.onmessage = async ({ data }: MessageEvent<number | { grid: number }>) => {
  try {
    if (typeof data === "number")
      self.postMessage(await calibrate(await read(data), data))
    else {
      const id = data.grid
      if (!gridIds.includes(id)) throw Error()
      const [left, right] = await Promise.all([read(id - 1), read(id)])
      self.postMessage(await gridCheck(id, left, right))
    }
  } catch {
    self.postMessage(null)
  }
}
