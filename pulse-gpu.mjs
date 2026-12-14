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
export async function gpuSeries(data) {
  if (!(data instanceof Float32Array) || data.length !== 273 * 256)
    throw Error("Invalid window")
  const adapter = await navigator.gpu?.requestAdapter()
  if (!adapter) return null
  const device = await adapter.requestDevice()
  try {
    const size = 273 * 4
    const input = device.createBuffer({
      size: data.byteLength,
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
    device.queue.writeBuffer(input, 0, data)
    const pipeline = await device.createComputePipelineAsync({
      layout: "auto",
      compute: {
        module: device.createShaderModule({ code: shader }),
        entryPoint: "average",
      },
    })
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [input, output].map((buffer, binding) => ({
        binding,
        resource: { buffer },
      })),
    })
    const encoder = device.createCommandEncoder()
    const pass = encoder.beginComputePass()
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, group)
    pass.dispatchWorkgroups(273)
    pass.end()
    encoder.copyBufferToBuffer(output, 0, read, 0, size)
    device.queue.submit([encoder.finish()])
    await read.mapAsync(GPUMapMode.READ)
    const result = Array.from(new Float32Array(read.getMappedRange()))
    read.unmap()
    return result
  } finally {
    device.destroy()
  }
}
