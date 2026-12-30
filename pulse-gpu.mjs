// One workgroup per GBT integration, four frequency bins per lane.
const shader = `
@group(0) @binding(0) var<storage,read> samples:array<f32>;
@group(0) @binding(1) var<storage,read_write> means:array<f32>;
var<workgroup> partial:array<f32,64>;
@compute @workgroup_size(64)
fn average(@builtin(workgroup_id) row:vec3<u32>,@builtin(local_invocation_index) lane:u32){
 let i=row.x*256u+lane;
 partial[lane]=samples[i]+samples[i+64u]+samples[i+128u]+samples[i+192u];
 workgroupBarrier();
 for(var stride=32u;stride>0u;stride=stride/2u){
   if(lane<stride){partial[lane]=partial[lane]+partial[lane+stride];}
   workgroupBarrier();
 }
 if(lane==0u){means[row.x]=partial[0]/256.0;}
}`
// One device and pipeline per sweep. The caller submits windows serially
// and checks each returned copy against the independent CPU calculation.
export function pulseVerifier(signal) {
  let device, dispatch, busy = false, closed = false
  function close() {
    if (closed) return
    closed = true
    signal.removeEventListener("abort", close)
    device?.destroy()
    dispatch = undefined
  }
  signal.throwIfAborted()
  signal.addEventListener("abort", close, { once: true })
  async function prepare() {
    const adapter = await navigator.gpu?.requestAdapter()
    if (!adapter || closed) throw Error("No GPU available")
    device = await adapter.requestDevice()
    if (closed) {
      device.destroy()
      throw Error("Verification stopped")
    }
    const size = 273 * 4
    const input = device.createBuffer({
      size: 273 * 256 * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    })
    const output = device.createBuffer({
      size,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    })
    const read = device.createBuffer({
      size,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    })
    const pipeline = await device.createComputePipelineAsync({
      layout: "auto",
      compute: {
        module: device.createShaderModule({ code: shader }),
        entryPoint: "average",
      },
    })
    if (closed) throw Error("Verification stopped")
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [input, output].map((buffer, binding) => ({
        binding,
        resource: { buffer },
      })),
    })
    return async data => {
      if (closed) throw Error("Verification stopped")
      device.queue.writeBuffer(input, 0, data)
      const encoder = device.createCommandEncoder()
      const pass = encoder.beginComputePass()
      pass.setPipeline(pipeline)
      pass.setBindGroup(0, group)
      pass.dispatchWorkgroups(273)
      pass.end()
      encoder.copyBufferToBuffer(output, 0, read, 0, size)
      device.queue.submit([encoder.finish()])
      await read.mapAsync(GPUMapMode.READ)
      try {
        return Array.from(new Float32Array(read.getMappedRange()))
      } finally {
        read.unmap()
      }
    }
  }
  async function series(data) {
    if (closed || busy || !(data instanceof Float32Array) || data.length !== 273 * 256)
      throw Error("Invalid pulse verification request")
    busy = true
    // Driver initialization and readback may stall. Allow Stop and the
    // CPU fallback to proceed even if the driver hasn't settled yet.
    let deadline, cancel
    try {
      deadline = AbortSignal.any([signal, AbortSignal.timeout(10000)])
      const stopped = new Promise((_, reject) => {
        cancel = () => reject(deadline.reason)
        deadline.addEventListener("abort", cancel, { once: true })
      })
      dispatch ??= await Promise.race([prepare(), stopped])
      return await Promise.race([dispatch(data), stopped])
    } catch {
      close()
      return null
    } finally {
      deadline?.removeEventListener("abort", cancel)
      busy = false
    }
  }
  return { series, close }
}
