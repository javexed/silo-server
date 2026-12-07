// Physarum: a slime-mould colony in WebGPU compute, from the GPU showcase's
// prototype (Mycelium). Millions of agents in three species (bass, mids,
// highs) lay trails and follow their own kind's. The music feeds them: the
// spectrum is a ring of food (left channel on the left half, right on the
// right, bass at the bottom), each species moves as fast as its range is
// loud, hits scatter them, a kick sends a ring through the colony, a drop
// collapses it to the centre to burst out again. The cover is food too, and
// tints what grows over it.
(function () {
"use strict";
const { paletteOf, standIn, coverCanvas } = window.PackCover;

// Agents at each level of quality, best first; a card the television
// measured slow starts at the second.
const COUNTS = [3e6, 1.5e6, 0.75e6];
/** The trail is at most this wide, as in the prototype. */
const MAX_TRAIL_WIDTH = 2560;
/** What a frame cost is the least of this many measured last: one that waited for the page is not the card's. */
const COSTS_KEPT = 5;
/** A frame the card has not said it has drawn is waited for this long; then the next is sent all the same. */
const LONGEST_WAIT_MS = 1000;

const COMMON = /* wgsl */ `
struct U {
  size: vec2f, time: f32, frame: f32,
  kick: f32, kickAge: f32, drop: f32, tension: f32,
  loud: f32, coverW: f32, respawn: f32, gain: f32,
  speed: vec4f, sdist: vec4f, sangle: vec4f, jitter: vec4f, turn: vec4f, deposit: vec4f, decay: vec4f,
  pal0: vec4f, pal1: vec4f, pal2: vec4f,
  bands: array<vec4f, 32>,
};
@group(0) @binding(0) var<uniform> u: U;
`;
const AGENTS = COMMON + /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> agents: array<vec4f>;
@group(0) @binding(2) var trail: texture_2d<f32>;
@group(0) @binding(3) var samp: sampler;
@group(0) @binding(4) var cover: texture_2d<f32>;
fn hash(x: u32) -> u32 { var v = x; v ^= v >> 16u; v *= 0x7feb352du; v ^= v >> 15u; v *= 0x846ca68bu; v ^= v >> 16u; return v; }
fn rnd(seed: ptr<function, u32>) -> f32 { *seed = hash(*seed); return f32(*seed) / 4294967296.0; }
fn band(i: i32) -> f32 { return u.bands[i >> 2u][i & 3]; }
fn stimulus(p: vec2f) -> f32 {
  let d = p - u.size * 0.5;
  let r = length(d);
  let R = u.size.y * 0.40;
  let w = u.size.y * 0.03;
  var s = 0.0;
  if (abs(r - R) < 3.0 * w) {
    let f = atan2(abs(d.x), d.y) / 3.14159265 * 63.0; // 0 at the bottom (bass), 63 at the top
    let i0 = i32(floor(f));
    let off = select(0, 64, d.x > 0.0);
    let lv = mix(band(off + i0), band(off + min(i0 + 1, 63)), fract(f));
    s = lv * exp(-((r - R) * (r - R)) / (w * w)) * 6.0;
  }
  let q = d / (u.size.y * 0.29);
  if (abs(q.x) < 1.0 && abs(q.y) < 1.0) {
    let c = textureSampleLevel(cover, samp, q * 0.5 + 0.5, 0.0).rgb;
    s += (dot(c, vec3f(0.3, 0.55, 0.15)) - 0.45) * u.coverW * smoothstep(1.0, 0.9, max(abs(q.x), abs(q.y)));
  }
  return s;
}
fn sense(p: vec2f, sp: i32) -> f32 {
  let t = textureSampleLevel(trail, samp, p / u.size, 0.0).rgb;
  var wgt = vec3f(-0.3);
  wgt[sp] = 1.0;
  return dot(t, wgt) + stimulus(p);
}
fn dir(a: f32) -> vec2f { return vec2f(cos(a), sin(a)); }
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= arrayLength(&agents)) { return; }
  let a = agents[i];
  var seed = hash(i * 747796405u + u32(u.frame) * 2891336453u);
  let sp = i32(i % 3u);
  var pos = a.xy;
  var ang = a.z;
  if (u.respawn > 0.5 && a.w < 0.6) {
    let th = rnd(&seed) * 6.2831853;
    pos = u.size * 0.5 + dir(th) * sqrt(rnd(&seed)) * u.size.y * 0.05;
    ang = th;
  } else {
    let sd = u.sdist[sp] * (0.7 + 0.6 * a.w);
    let sa = u.sangle[sp];
    let f = sense(pos + dir(ang) * sd, sp);
    let l = sense(pos + dir(ang - sa) * sd, sp);
    let r = sense(pos + dir(ang + sa) * sd, sp);
    let tn = u.turn[sp];
    if (f >= l && f >= r) { }
    else if (f < l && f < r) { ang += (rnd(&seed) - 0.5) * 2.0 * tn; }
    else if (l > r) { ang -= tn; }
    else { ang += tn; }
    ang += (rnd(&seed) - 0.5) * u.jitter[sp];
    var v = dir(ang) * u.speed[sp] * (0.75 + 0.5 * a.w) * (1.0 + 2.5 * u.drop);
    let d = pos - u.size * 0.5;
    let r0 = length(d) + 0.001;
    let ring = u.kickAge * u.size.y * 1.1;
    let ww = (r0 - ring) / (u.size.y * 0.035);
    v += d / r0 * exp(-ww * ww) * u.kick * 7.0;
    pos = (pos + v + u.size) % u.size;
  }
  agents[i] = vec4f(pos, ang, a.w);
}`;
const DEPOSIT = COMMON + /* wgsl */ `
@group(0) @binding(1) var<storage, read> agents: array<vec4f>;
struct V { @builtin(position) pos: vec4f, @location(0) col: vec3f };
@vertex fn vs(@builtin(vertex_index) vi: u32) -> V {
  let a = agents[vi];
  let ndc = a.xy / u.size * 2.0 - 1.0;
  let sp = vi % 3u;
  var o: V;
  o.pos = vec4f(ndc.x, -ndc.y, 0.0, 1.0);
  o.col = vec3f(f32(sp == 0u), f32(sp == 1u), f32(sp == 2u)) * u.deposit[sp];
  return o;
}
@fragment fn fs(v: V) -> @location(0) vec4f { return vec4f(v.col, 0.0); }`;
const QUAD = /* wgsl */ `
struct Q { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) vi: u32) -> Q {
  let p = vec2f(f32((vi << 1u) & 2u), f32(vi & 2u));
  var o: Q;
  o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
  o.uv = vec2f(p.x, 1.0 - p.y);
  return o;
}`;
const DIFFUSE = COMMON + QUAD + /* wgsl */ `
@group(0) @binding(2) var trail: texture_2d<f32>;
@group(0) @binding(3) var samp: sampler;
@fragment fn fs(q: Q) -> @location(0) vec4f {
  let px = 1.0 / u.size;
  let c = textureSampleLevel(trail, samp, q.uv, 0.0).rgb;
  var s = c;
  s += textureSampleLevel(trail, samp, q.uv + px * vec2f(1.0, 0.0), 0.0).rgb + textureSampleLevel(trail, samp, q.uv + px * vec2f(-1.0, 0.0), 0.0).rgb;
  s += textureSampleLevel(trail, samp, q.uv + px * vec2f(0.0, 1.0), 0.0).rgb + textureSampleLevel(trail, samp, q.uv + px * vec2f(0.0, -1.0), 0.0).rgb;
  s += textureSampleLevel(trail, samp, q.uv + px * vec2f(1.0, 1.0), 0.0).rgb + textureSampleLevel(trail, samp, q.uv + px * vec2f(-1.0, 1.0), 0.0).rgb;
  s += textureSampleLevel(trail, samp, q.uv + px * vec2f(1.0, -1.0), 0.0).rgb + textureSampleLevel(trail, samp, q.uv + px * vec2f(-1.0, -1.0), 0.0).rgb;
  return vec4f(min(mix(c, s / 9.0, 0.4) * u.decay.xyz, vec3f(200.0)), 1.0);
}`;
const SHOW = COMMON + QUAD + /* wgsl */ `
@group(0) @binding(2) var trail: texture_2d<f32>;
@group(0) @binding(3) var samp: sampler;
@group(0) @binding(4) var cover: texture_2d<f32>;
fn band(i: i32) -> f32 { return u.bands[i >> 2u][i & 3]; }
fn tr(uv: vec2f) -> vec3f { return textureSampleLevel(trail, samp, uv, 0.0).rgb; }
fn aces(x: vec3f) -> vec3f { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0)); }
@fragment fn fs(q: Q) -> @location(0) vec4f {
  let px = 1.0 / u.size;
  let t = tr(q.uv);
  // a haze around the bright veins
  var g = vec3f(0.0);
  for (var k = 0; k < 8; k++) {
    let a = f32(k) * 0.7853982 + 0.3;
    let dv = vec2f(cos(a), sin(a));
    g += tr(q.uv + dv * px * 5.0) + tr(q.uv + dv * px * 13.0) * 0.7 + tr(q.uv + dv * px * 30.0) * 0.4;
  }
  g /= 16.8;
  let v = 1.0 - exp(-t * u.gain);
  let gv = 1.0 - exp(-g * u.gain);
  var col = u.pal0.rgb * v.r + u.pal1.rgb * v.g + u.pal2.rgb * v.b;
  var glow = u.pal0.rgb * gv.r + u.pal1.rgb * gv.g + u.pal2.rgb * gv.b;
  // over the cover, the colony takes the cover's colours
  let d = (q.uv - 0.5) * u.size;
  let cq = d / (u.size.y * 0.29);
  if (abs(cq.x) < 1.0 && abs(cq.y) < 1.0) {
    let cc = pow(textureSampleLevel(cover, samp, cq * 0.5 + 0.5, 0.0).rgb, vec3f(2.2));
    let edge = smoothstep(1.0, 0.92, max(abs(cq.x), abs(cq.y)));
    let amt = (v.r + v.g + v.b) * 0.8;
    col = mix(col, cc * amt * 1.6 + col * 0.25, edge * 0.85);
    glow = mix(glow, cc * (gv.r + gv.g + gv.b) * 0.8, edge * 0.7);
  }
  // the trail as a height field, lit: wet highlights along the veins
  let hx = dot(tr(q.uv + vec2f(px.x, 0.0)) - tr(q.uv - vec2f(px.x, 0.0)), vec3f(1.0));
  let hy = dot(tr(q.uv + vec2f(0.0, px.y)) - tr(q.uv - vec2f(0.0, px.y)), vec3f(1.0));
  let n = normalize(vec3f(-hx, -hy, 2.2 / u.gain));
  let hv = normalize(vec3f(-0.4, -0.5, 0.75));
  let spec = pow(max(dot(n, hv), 0.0), 36.0) * min(1.0, dot(v, vec3f(1.0)));
  col = col * (0.55 + 0.6 * max(dot(n, normalize(vec3f(-0.5, -0.6, 0.6))), 0.0)) + vec3f(1.0, 0.95, 0.9) * spec * 0.9;
  col += glow * 0.32;
  // the ring of food shows what feeds it: a flare outward for every band, as long as the band is loud
  let rr = length(d);
  let R = u.size.y * 0.40;
  let bf = atan2(abs(d.x), d.y) / 3.14159265 * 63.0;
  let b0 = i32(floor(bf));
  let off = select(0, 64, d.x > 0.0);
  let lv = mix(band(off + b0), band(off + min(b0 + 1, 63)), fract(bf));
  let bcol = mix(mix(u.pal0.rgb, u.pal1.rgb, smoothstep(0.0, 0.5, bf / 63.0)), u.pal2.rgb, smoothstep(0.5, 1.0, bf / 63.0));
  let outw = (rr - R) / (u.size.y * (0.015 + 0.22 * lv));
  let flare = lv * exp(-max(outw, 0.0) * 3.2) * step(0.0, outw) * (0.75 + 0.25 * sin(bf * 6.2831853));
  col += mix(bcol, vec3f(1.0), 0.3) * (flare * 1.3 + lv * exp(-abs(rr - R) / (u.size.y * 0.005)) * 1.5);
  col += vec3f(0.004, 0.006, 0.012);
  col *= 1.0 + 2.5 * u.drop;
  let r = length(q.uv - 0.5);
  col *= smoothstep(0.95, 0.3, r);
  return vec4f(pow(aces(col * 1.25), vec3f(1.0 / 2.2)), 1.0);
}`;

let canvas = document.getElementById("view");

/** The canvas's size in device pixels for the view the television said. */
const sized = () => {
  const size = SiloVis.state.size || { width: innerWidth, height: innerHeight, dpr: devicePixelRatio || 1 };
  const s = Math.min(size.dpr || 1, 2);
  return { width: Math.max(16, Math.round(size.width * s)), height: Math.max(16, Math.round(size.height * s)) };
};

async function start(slow, canvas) {
  if (!navigator.gpu) throw new Error("no WebGPU");
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new Error("no WebGPU adapter");
  const device = await adapter.requestDevice();
  device.addEventListener("uncapturederror", (e) => SiloVis.fail("WebGPU: " + e.error.message));
  const ctx = canvas.getContext("webgpu"), format = navigator.gpu.getPreferredCanvasFormat();
  Object.assign(canvas, sized());
  ctx.configure({ device, format, alphaMode: "opaque" });
  const N = COUNTS[0];
  let W = 0, H = 0;
  const place = (data, from, to) => {
    for (let i = from; i < to; i++) { data[i * 4] = Math.random() * W; data[i * 4 + 1] = Math.random() * H; data[i * 4 + 2] = Math.random() * 6.2832; data[i * 4 + 3] = Math.random(); }
  };
  const trailSize = () => {
    const w = Math.min(canvas.width, MAX_TRAIL_WIDTH);
    return [w, Math.round(w * canvas.height / canvas.width)];
  };
  [W, H] = trailSize();
  const init = new Float32Array(N * 4);
  place(init, 0, N);
  const agents = device.createBuffer({ size: init.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, mappedAtCreation: true });
  new Float32Array(agents.getMappedRange()).set(init); agents.unmap();
  const ubuf = device.createBuffer({ size: 720, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const uni = new Float32Array(180);
  const samp = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "repeat", addressModeV: "repeat" });
  const coverTex = device.createTexture({ size: [512, 512], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
  let pal = [[1, 0.3, 0.05], [0.05, 0.4, 1], [0.8, 0.05, 0.5]];
  const setCover = (picture) => {
    pal = paletteOf(picture);
    const c = document.createElement("canvas"); c.width = c.height = 512;
    c.getContext("2d").drawImage(picture, 0, 0, 512, 512);
    device.queue.copyExternalImageToTexture({ source: c }, { texture: coverTex }, [512, 512]);
  };
  setCover(shownPicture);
  const mod = (code) => device.createShaderModule({ code });
  const agentPipe = await device.createComputePipelineAsync({ layout: "auto", compute: { module: mod(AGENTS), entryPoint: "main" } });
  const depMod = mod(DEPOSIT), difMod = mod(DIFFUSE), showMod = mod(SHOW);
  const depPipe = await device.createRenderPipelineAsync({ layout: "auto", vertex: { module: depMod, entryPoint: "vs" }, fragment: { module: depMod, entryPoint: "fs", targets: [{ format: "rgba16float", blend: { color: { srcFactor: "one", dstFactor: "one" }, alpha: { srcFactor: "one", dstFactor: "one" } } }] }, primitive: { topology: "point-list" } });
  const difPipe = await device.createRenderPipelineAsync({ layout: "auto", vertex: { module: difMod, entryPoint: "vs" }, fragment: { module: difMod, entryPoint: "fs", targets: [{ format: "rgba16float" }] } });
  const showPipe = await device.createRenderPipelineAsync({ layout: "auto", vertex: { module: showMod, entryPoint: "vs" }, fragment: { module: showMod, entryPoint: "fs", targets: [{ format }] } });
  const U0 = { binding: 0, resource: { buffer: ubuf } }, S3 = { binding: 3, resource: samp }, C4 = { binding: 4, resource: coverTex.createView() };
  const depBG = device.createBindGroup({ layout: depPipe.getBindGroupLayout(0), entries: [U0, { binding: 1, resource: { buffer: agents } }] });
  // The trails and what reads them, made again for another size of view.
  let trails = [], agentBG, difBG, showBG;
  const makeTrails = () => {
    for (const tr of trails) tr.t.destroy();
    const mk = () => device.createTexture({ size: [W, H], format: "rgba16float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });
    trails = [mk(), mk()].map((t) => ({ t, v: t.createView() }));
    agentBG = trails.map((tr) => device.createBindGroup({ layout: agentPipe.getBindGroupLayout(0), entries: [U0, { binding: 1, resource: { buffer: agents } }, { binding: 2, resource: tr.v }, S3, C4] }));
    difBG = trails.map((tr) => device.createBindGroup({ layout: difPipe.getBindGroupLayout(0), entries: [U0, { binding: 2, resource: tr.v }, S3] }));
    showBG = trails.map((tr) => device.createBindGroup({ layout: showPipe.getBindGroupLayout(0), entries: [U0, { binding: 2, resource: tr.v }, S3, C4] }));
  };
  makeTrails();
  const resize = () => {
    const size = sized();
    if (size.width === canvas.width && size.height === canvas.height) return;
    Object.assign(canvas, size);
    [W, H] = trailSize();
    // The agents are scattered over the new field again.
    const again = new Float32Array(N * 4);
    place(again, 0, N);
    device.queue.writeBuffer(agents, 0, again);
    makeTrails();
  };

  let level = Math.max(SiloVis.state.quality, slow ? 1 : 0);
  const costs = [];
  const quality = (next) => { level = Math.max(next, slow ? 1 : 0); costs.length = 0; };
  const a = analysis;

  let cur = 0, last = 0, time = 0, frameNo = 0, drops = 0, kicks = 0, kickAge = 9, coverW = 0, sent = 0;
  const frame = (music) => {
    const from = performance.now();
    // No frame is drawn on top of one the card has not drawn yet: the frames then come late, and the watch takes fewer agents.
    if (sent > 0 && from - sent < LONGEST_WAIT_MS) return false;
    const now = music.time;
    const n = COUNTS[Math.min(COUNTS.length - 1, level)];
    const dt = Math.min(0.1, (now - (last || now)) / 1000); last = now; time += dt; frameNo++;
    if (a) a.update(dt, music);
    const sc = H / 1080; // sizes are in pixels of a 1080-line picture
    let respawn = 0;
    if (a) {
      if (a.dropCount !== drops) { drops = a.dropCount; respawn = 1; }
      if (a.kickCount !== kicks) { kicks = a.kickCount; kickAge = 0; }
    }
    kickAge += dt;
    const lv = a ? [Math.max(a.sub, a.bass), (a.lowmid + a.mid) / 2, (a.high + a.air) / 2] : [0, 0, 0];
    const hit = a ? [a.kick, a.snare, a.hat] : [0, 0, 0];
    const ten = a ? a.tension : 0, loud = a ? a.loud : 0;
    // the cover draws the colony most when the music is quiet
    coverW += ((5.0 - 4.0 * Math.min(1, loud * 1.5)) - coverW) * Math.min(1, dt * 2);
    uni.set([W, H, time, frameNo, hit[0], kickAge, a ? a.drop : 0, ten, loud, coverW, respawn, 0.16], 0);
    const base = { speed: [1.5, 1.3, 1.1], sdist: [15, 10, 6], sangle: [0.45, 0.6, 0.8], turn: [0.35, 0.5, 0.7], deposit: [0.07, 0.07, 0.07], decay: [0.93, 0.915, 0.9] };
    // Fewer agents lay as much trail between them.
    const lay = N / n;
    for (let s = 0; s < 3; s++) {
      uni[12 + s] = base.speed[s] * sc * (0.25 + 2.6 * lv[s] + 1.2 * hit[s]);
      uni[16 + s] = base.sdist[s] * sc * (1 + 0.5 * ten);
      uni[20 + s] = base.sangle[s] * (1 - 0.55 * ten);
      uni[24 + s] = 0.12 + 3.0 * hit[s];
      uni[28 + s] = base.turn[s];
      uni[32 + s] = base.deposit[s] * (0.5 + 0.9 * lv[s]) * lay;
      uni[36 + s] = base.decay[s] - 0.02 * loud;
      uni.set(pal[s], 40 + s * 4);
    }
    if (a) { uni.set(a.punchL, 52); uni.set(a.punchR, 52 + 64); }
    device.queue.writeBuffer(ubuf, 0, uni);
    const enc = device.createCommandEncoder();
    const cp = enc.beginComputePass();
    cp.setPipeline(agentPipe); cp.setBindGroup(0, agentBG[cur]); cp.dispatchWorkgroups(Math.ceil(n / 256)); cp.end();
    const dp = enc.beginRenderPass({ colorAttachments: [{ view: trails[cur].v, loadOp: "load", storeOp: "store" }] });
    dp.setPipeline(depPipe); dp.setBindGroup(0, depBG); dp.draw(n); dp.end();
    const fp = enc.beginRenderPass({ colorAttachments: [{ view: trails[1 - cur].v, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }] });
    fp.setPipeline(difPipe); fp.setBindGroup(0, difBG[cur]); fp.draw(3); fp.end();
    cur = 1 - cur;
    const sp = enc.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }] });
    sp.setPipeline(showPipe); sp.setBindGroup(0, showBG[cur]); sp.draw(3); sp.end();
    device.queue.submit([enc.finish()]);
    canvas.dataset.count = String(n);
    // The card says when it is done, later: what frames cost is what the last few took.
    sent = from;
    device.queue.onSubmittedWorkDone().then(() => {
      costs.push(performance.now() - from);
      if (costs.length > COSTS_KEPT) costs.shift();
    }).catch(() => {}).finally(() => { if (sent === from) sent = 0; });
    window.__analysis = a;
  };
  return { device, frame, setCover, resize, quality, cost: () => (costs.length > 0 ? Math.min(...costs) : null) };
}

let analysis = null, shownPicture = standIn(), colony = null, slow = false, made = 0;
SiloVis.on("track", (track) => {
  shownPicture = track.cover ? coverCanvas(track.cover) : standIn();
  if (track.cover && track.cover.close) track.cover.close();
  if (colony) colony.setCover(shownPicture);
});
SiloVis.on("size", () => { if (colony) colony.resize(); });
SiloVis.on("quality", (next) => { if (colony) colony.quality(next); });
SiloVis.onFrame((music) => (colony ? colony.frame(music) : false), { cost: () => (colony ? colony.cost() : null) });

/**
 * Makes the colony on a canvas of its own. A lost device is asked for once
 * more, on a new canvas (as Particles HD does); lost again, or not to be had,
 * the pack fails and the television draws another style.
 */
const make = async () => {
  if (made > 0) {
    const fresh = document.createElement("canvas");
    fresh.id = "view";
    canvas.replaceWith(fresh);
    canvas = fresh;
  }
  made++;
  const next = await start(slow, canvas);
  colony = next;
  canvas.dataset.made = String(made);
  // For whoever looks from the pack's own page.
  window.__physarumDevice = next.device;
  next.device.lost.then((info) => {
    if (colony !== next) return;
    colony = null;
    if (made > 1) {
      SiloVis.fail("WebGPU device lost twice: " + info.message);
      return;
    }
    make().catch((error) => SiloVis.fail(error));
  });
};

// The colony is made once the television has said how quick the card is.
let started = false;
SiloVis.on("init", (init) => {
  if (started) return;
  started = true;
  slow = init.measuredFrameMs != null && init.measuredFrameMs > 4;
  analysis = new window.MusicAnalysis(init.audio.sampleRate, { bands: 64 });
  make().then(() => SiloVis.ready(), (error) => SiloVis.fail(error));
});
})();
