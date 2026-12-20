// Runs LvW-CoverSR on WebGPU: 16 convolutions that redraw a small picture at 4 times the size.
// onnxruntime-web would do the same, but is a download of 15 MB or more.
const CHANNELS = 64, LAYERS = 16;

const CONVOLUTION = `
override W: i32; override H: i32; override IN: i32; override OUT: i32;
@group(0) @binding(0) var<storage, read> source: array<vec4f>;
@group(0) @binding(1) var<storage, read_write> result: array<vec4f>;
@group(0) @binding(2) var<storage, read> weights: array<mat4x4f>;
@group(0) @binding(3) var<storage, read> extra: array<vec4f>; // bias, then the slope for negative values
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let at = vec2i(id.xy);
  if (at.x >= W || at.y >= H) { return; }
  var sum: array<vec4f, 16>;
  for (var n = 0; n < 9; n++) {
    let p = at + vec2i(n % 3 - 1, n / 3 - 1);
    if (p.x < 0 || p.y < 0 || p.x >= W || p.y >= H) { continue; }
    for (var i = 0; i < IN; i++) {
      let v = source[(p.y * W + p.x) * IN + i];
      for (var o = 0; o < OUT; o++) { sum[o] += weights[(n * IN + i) * OUT + o] * v; }
    }
  }
  for (var o = 0; o < OUT; o++) {
    let v = sum[o] + extra[o];
    result[(at.y * W + at.x) * OUT + o] = select(v, v * extra[OUT + o], v < vec4f(0));
  }
}`;

const LOAD = `
@group(0) @binding(0) var picture: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> result: array<vec4f>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(picture);
  if (id.x < size.x && id.y < size.y) { result[id.y * size.x + id.x] = vec4f(textureLoad(picture, id.xy, 0).rgb, 0); }
}`;

const SHOW = `
override W: i32;
@group(0) @binding(0) var<storage, read> picture: array<vec4f>;
@group(0) @binding(1) var<storage, read> detail: array<vec4f>;
@vertex fn corner(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1) * 4 - 1, f32(i >> 1) * 4 - 1, 0, 1);
}
@fragment fn color(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let at = vec2i(position.xy);
  let pixel = at.y / 4 * W + at.x / 4;
  let sub = at.y % 4 * 4 + at.x % 4;
  var rgb: vec3f;
  for (var c = 0; c < 3; c++) { rgb[c] = picture[pixel][c] + detail[pixel * 12 + c * 4 + sub / 4][sub % 4]; }
  return vec4f(rgb, 1);
}`;

let setup;

async function prepare() {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw new Error('this browser has no WebGPU');
  const [device, response] = await Promise.all([adapter.requestDevice(), fetch(new URL('models/coversr-v1.bin', import.meta.url))]);
  if (!response.ok) throw new Error('the model could not be loaded');
  const numbers = new Float32Array(new Float16Array(await response.arrayBuffer()));
  const buffer = (data) => {
    const b = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(b, 0, data);
    return b;
  };
  let at = 0;
  const layers = Array.from({ length: LAYERS }, (_, i) => {
    const IN = i ? CHANNELS / 4 : 1, OUT = i < LAYERS - 1 ? CHANNELS / 4 : 12;
    const weights = buffer(numbers.subarray(at, at += 9 * 16 * IN * OUT));
    const extra = buffer(numbers.subarray(at, at += 8 * OUT));
    return { IN, OUT, weights, extra };
  });
  device.lost.then(() => { setup = null; });
  return { device, layers };
}

export async function redraw(bitmap) {
  setup ??= prepare().catch((e) => { setup = null; throw e; });
  const { device, layers } = await setup;
  const { width: W, height: H } = bitmap;
  const module = (code) => device.createShaderModule({ code });
  const features = (vectors) => device.createBuffer({ size: W * H * vectors * 16, usage: GPUBufferUsage.STORAGE });
  const bind = (pipeline, ...resources) => device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: resources.map((r, binding) => ({ binding, resource: r instanceof GPUBuffer ? { buffer: r } : r })),
  });

  const texture = device.createTexture({ size: [W, H], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
  device.queue.copyExternalImageToTexture({ source: bitmap }, { texture }, [W, H]);
  const picture = features(1), buffers = [features(CHANNELS / 4), features(CHANNELS / 4)];

  const convolution = module(CONVOLUTION);
  const pipelineFor = (constants) => device.createComputePipelineAsync({ layout: 'auto', compute: { module: convolution, constants: { W, H, ...constants } } });
  const canvas = Object.assign(document.createElement('canvas'), { width: W * 4, height: H * 4 });
  const format = navigator.gpu.getPreferredCanvasFormat(), show = module(SHOW);
  const [load, first, middle, last, paint] = await Promise.all([
    device.createComputePipelineAsync({ layout: 'auto', compute: { module: module(LOAD) } }),
    pipelineFor({ IN: 1, OUT: 16 }), pipelineFor({ IN: 16, OUT: 16 }), pipelineFor({ IN: 16, OUT: 12 }),
    device.createRenderPipelineAsync({ layout: 'auto', vertex: { module: show }, fragment: { module: show, constants: { W }, targets: [{ format }] } }),
  ]);

  const commands = device.createCommandEncoder();
  const compute = (pipeline, ...resources) => {
    const pass = commands.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bind(pipeline, ...resources));
    pass.dispatchWorkgroups(Math.ceil(W / 8), Math.ceil(H / 8));
    pass.end();
  };
  compute(load, texture.createView(), picture);
  let from = picture;
  layers.forEach(({ weights, extra }, i) => {
    compute(i === 0 ? first : i === LAYERS - 1 ? last : middle, from, buffers[i % 2], weights, extra);
    from = buffers[i % 2];
  });
  const context = canvas.getContext('webgpu');
  context.configure({ device, format });
  const pass = commands.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }] });
  pass.setPipeline(paint);
  pass.setBindGroup(0, bind(paint, picture, from));
  pass.draw(3);
  pass.end();
  device.queue.submit([commands.finish()]);

  // A WebGPU canvas is emptied once the browser shows a frame, so keep a copy.
  const copy = Object.assign(document.createElement('canvas'), { width: W * 4, height: H * 4 });
  copy.getContext('2d').drawImage(canvas, 0, 0);
  for (const b of [picture, ...buffers, texture]) b.destroy();
  return copy;
}
