import { Worker, parentPort, workerData } from "node:worker_threads"
import { count } from "./science.mjs"
import { verifyBytes, checkedPower, checkedCadence } from "./replay.mjs"

async function measure(id, bytes) {
  await verifyBytes(id, bytes)
  return id < count
    ? checkedPower(new Float32Array(bytes), id)
    : checkedCadence(JSON.parse(new TextDecoder().decode(bytes)), id)
}

if (parentPort && workerData?.job === "listener-radio") {
  parentPort.on("message", async ({ id, bytes }) => {
    try {
      parentPort.postMessage({ result: await measure(id, bytes) })
    } catch (error) {
      parentPort.postMessage({ error: error.message })
    }
  })
}

// One lazy thread per active probe loop. Only observation bytes and the
// index cross the boundary. A failed probe never accepts another window.
export function createProbe(parallel, signal) {
  let worker, pending, failure, closing
  function stop(reason) {
    failure ??= reason
    pending?.reject(failure)
    if (worker) closing ??= worker.terminate()
    return closing
  }
  function start() {
    worker = new Worker(new URL("./compute.mjs", import.meta.url), {
      workerData: { job: "listener-radio" },
      env: {},
      execArgv: [],
    })
    worker.on("message", ({ result, error }) => {
      if (error) stop(Error(error))
      else pending?.resolve(result)
    })
    worker.once("error", stop)
    worker.once("exit", () => {
      if (!failure) stop(Error("Probe stopped before completing the measurement."))
    })
  }
  const cancel = () => stop(signal.reason)
  async function compute(id, bytes) {
    signal?.throwIfAborted()
    if (failure) throw failure
    if (!parallel) return measure(id, bytes)
    if (pending) throw Error("Probe already has an active measurement.")
    if (!worker) start()
    pending = Promise.withResolvers()
    signal?.addEventListener("abort", cancel, { once: true })
    try {
      worker.postMessage({ id, bytes }, [bytes])
      return await pending.promise
    } finally {
      signal?.removeEventListener("abort", cancel)
      pending = undefined
    }
  }
  return { compute, close: () => stop(Error("Probe closed.")) }
}

export async function compute(id, bytes, parallel, signal) {
  const probe = createProbe(parallel, signal)
  try {
    return await probe.compute(id, bytes)
  } finally {
    await probe.close()
  }
}
