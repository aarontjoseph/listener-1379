import { Worker, parentPort, workerData } from "node:worker_threads"
import { analyze, count } from "./science.mjs"
import { compare } from "./cadence.mjs"
import { verifyBytes } from "./replay.mjs"

async function measure(id, bytes) {
  await verifyBytes(id, bytes)
  return id < count
    ? analyze(new Float32Array(bytes), id)
    : compare(JSON.parse(new TextDecoder().decode(bytes)), id)
}

if (parentPort && workerData?.job === "listener-radio") {
  parentPort.postMessage(await measure(workerData.id, workerData.bytes))
}

// A probe receives only the observation and its index. Session and HTTP
// handling stay in the coordinator. Transferring the buffer avoids a copy.
export async function compute(id, bytes, parallel, signal) {
  signal?.throwIfAborted()
  if (!parallel) return measure(id, bytes)
  const worker = new Worker(new URL("./compute.mjs", import.meta.url), {
    workerData: { job: "listener-radio", id, bytes },
    transferList: [bytes],
    env: {},
    execArgv: [],
  })
  let cancel
  try {
    return await new Promise((resolve, reject) => {
      cancel = () => reject(signal.reason)
      signal?.addEventListener("abort", cancel, { once: true })
      worker.once("message", resolve)
      worker.once("error", reject)
      worker.once("exit", () =>
        reject(Error("Probe stopped before completing the measurement.")),
      )
    })
  } finally {
    signal?.removeEventListener("abort", cancel)
    await worker.terminate()
  }
}
