// Pool: the album cover lies on the floor of a pool, from the GPU
// showcase's prototype (Cover Pool). The water surface is a wave simulation
// (1024x576 cells, eight steps a frame) driven by the music: 24 bands a
// channel are oscillators around the rim (left channel on the left, right on
// the right), each at a wavelength that matches its pitch; kicks plunge the
// middle, snares and hats are drops. Caustics are real: a third of a million
// light rays a colour are refracted through the surface and splatted on the
// floor, with dispersion.
(function () {
"use strict";
const { initGL, program, target, bind, draw, imageTexture, Post, NOISE } = window.GLKit;
const { paletteOf, standIn, coverCanvas } = window.PackCover;

const SW = 1024, SH = 576, ASP = SW / SH, SUB = 8, NE = 24, MAXE = 64;
const GW = 768, GH = 432;
// How much of the screen's pixels each level of quality draws: the television
// asks for the next one down when the frames come late. The simulation and
// the caustics do not change with it.
const SCALES = [1, 0.75, 0.5];

let canvas = document.getElementById("view");
let gl, post, simA, simB, caus, sim, causProg, view;
/** Makes the picture's context and everything on it, on `canvas`; throws when it cannot. */
function build() {
  gl = initGL(canvas);
  post = new Post(gl);
  const simOpt = { internal: gl.RG32F, format: gl.RG, type: gl.FLOAT }; // half floats are too coarse: their steps show up as grain in the slopes
  simA = target(gl, SW, SH, simOpt);
  simB = target(gl, SW, SH, simOpt);
  caus = target(gl, SW, SH);
  sim = program(gl, `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D S; uniform vec2 px; uniform vec4 uEm[${MAXE}]; uniform int uN; uniform float uBoil, uSeed;
float h21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main(){
  vec2 c = texture(S, uv).rg;
  float avg = (texture(S, uv + vec2(px.x, 0)).r + texture(S, uv - vec2(px.x, 0)).r + texture(S, uv + vec2(0, px.y)).r + texture(S, uv - vec2(0, px.y)).r) * 0.25;
  float v = c.g + (avg - c.r) * 1.0;
  vec2 P = (uv - 0.5) * 2.0 * vec2(${ASP.toFixed(5)}, 1.0);
  for (int i = 0; i < uN; i++) { vec2 d = P - uEm[i].xy; float e = dot(d, d) * uEm[i].w; if (e < 9.0) v += uEm[i].z * exp(-e); }
  v += (h21(uv * vec2(${SW}.0, ${SH}.0) + uSeed) - 0.5) * uBoil;
  vec2 ed = min(uv, 1.0 - uv);
  v *= mix(0.985, 0.9988, smoothstep(0.0, 0.04, min(ed.x * ${ASP.toFixed(5)}, ed.y)));
  o = vec4(mix(c.r + v, avg, 0.015) * 0.9997, v, 0.0, 1.0);
}`);
  causProg = program(gl, `#version 300 es
precision highp float;
out vec4 o; uniform vec4 uMask;
void main(){ o = uMask; }`, `#version 300 es
precision highp float;
uniform sampler2D S; uniform float uEta, uK, uDepth;
void main(){
  int ix = gl_VertexID % ${GW}, iy = gl_VertexID / ${GW};
  vec2 uv = (vec2(ix, iy) + 0.5) / vec2(${GW}.0, ${GH}.0), px = 1.0 / vec2(${SW}.0, ${SH}.0);
  float gx = textureLod(S, uv + vec2(px.x, 0), 0.0).r - textureLod(S, uv - vec2(px.x, 0), 0.0).r;
  float gz = textureLod(S, uv + vec2(0, px.y), 0.0).r - textureLod(S, uv - vec2(0, px.y), 0.0).r;
  vec3 n = normalize(vec3(-gx * uK, 1.0, -gz * uK));
  vec3 r = refract(normalize(vec3(0.12, -1.0, 0.08)), n, uEta);
  vec2 P = (uv - 0.5) * 2.0 * vec2(${ASP.toFixed(5)}, 1.0) + r.xz * (uDepth / -r.y);
  gl_Position = vec4(P.x / ${ASP.toFixed(5)}, P.y, 0.0, 1.0);
  gl_PointSize = 3.0;
}`);
  view = program(gl, `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D S, C, K;
uniform vec2 uRes; uniform vec3 uCam, uC[5]; uniform float uTime, uK, uDepth, uBass, uMid, uHigh, uLoud, uDrop, uKick, uTension;
const float ASP = ${ASP.toFixed(5)}, CS = 0.8;
${NOISE}
vec3 env(vec3 r){
  vec3 col = mix(vec3(0.012, 0.016, 0.03), vec3(0.0015, 0.002, 0.006), clamp(r.y, 0.0, 1.0));
  // three soft lights overhead, one a band range: bass, mids, highs
  col += uC[0] * pow(max(dot(r, normalize(vec3(-0.55, 0.62, 0.55))), 0.0), 26.0) * (0.5 + 9.0 * uBass);
  col += uC[1] * pow(max(dot(r, normalize(vec3(0.6, 0.6, 0.5))), 0.0), 26.0) * (0.5 + 9.0 * uMid);
  col += uC[2] * pow(max(dot(r, normalize(vec3(0.0, 0.45, 0.9))), 0.0), 40.0) * (0.5 + 12.0 * uHigh);
  col += vec3(1.0, 0.95, 0.85) * pow(max(dot(r, normalize(vec3(-0.12, 1.0, -0.08))), 0.0), 900.0) * (8.0 + 30.0 * uLoud);
  return col * (1.0 + 3.0 * uDrop);
}
vec3 floorCol(vec2 F){
  vec2 cu = vec2(F.x, F.y) / CS;
  float inside = step(abs(cu.x), 1.0) * step(abs(cu.y), 1.0);
  // mosaic around the cover
  vec2 tp = F / 0.055, id = floor(tp), f = fract(tp);
  float grout = smoothstep(0.0, 0.06, min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)));
  float hsh = hash21(id);
  vec3 tile = mix(vec3(0.05, 0.07, 0.09), mix(uC[3], uC[1], hsh) * 0.35, 0.15 + 0.3 * hash21(id + 7.0)) * (0.5 + 0.5 * hsh) * mix(0.3, 1.0, grout);
  vec3 cov = texture(C, vec2(cu.x, cu.y) * 0.5 + 0.5).rgb;
  float frame = smoothstep(1.0, 0.985, max(abs(cu.x), abs(cu.y)));
  return mix(tile, cov * frame + vec3(0.9, 0.8, 0.6) * (1.0 - frame) * 0.6, inside);
}
vec3 caustic(vec2 F){
  vec2 cu = vec2(F.x / ASP, F.y) * 0.5 + 0.5, px = 0.8 / vec2(${SW}.0, ${SH}.0);
  return (texture(K, cu + px).rgb + texture(K, cu - px).rgb + texture(K, cu + vec2(px.x, -px.y)).rgb + texture(K, cu + vec2(-px.x, px.y)).rgb) * 0.25;
}
void main(){
  vec2 q = (uv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
  vec3 ro = uCam, f = normalize(vec3(ro.x * 0.85, 0.0, 0.02) - ro), rt = normalize(cross(vec3(0, 1, 0), f)), up = cross(f, rt);
  vec3 rd = normalize(f * 2.45 + rt * q.x * 2.0 + up * q.y * 2.0);
  float t = -ro.y / rd.y;
  vec3 P = ro + rd * t;
  vec2 su = vec2(P.x / ASP, P.z) * 0.5 + 0.5, px = 1.0 / vec2(${SW}.0, ${SH}.0);
  float h = texture(S, su).r;
  float gx = (texture(S, su + vec2(px.x * 1.5, 0)).r - texture(S, su - vec2(px.x * 1.5, 0)).r) / 1.5;
  float gz = (texture(S, su + vec2(0, px.y * 1.5)).r - texture(S, su - vec2(0, px.y * 1.5)).r) / 1.5;
  float inPool = smoothstep(0.0, 0.01, min(min(su.x, 1.0 - su.x), min(su.y, 1.0 - su.y)));
  vec3 n = normalize(vec3(-gx * uK * inPool, 1.0, -gz * uK * inPool));
  vec3 rf = refract(rd, n, 1.0 / 1.333);
  float path = (uDepth + h * 0.1) / -rf.y;
  vec2 F = P.xz + rf.xz * path;
  vec2 fe = 1.0 - abs(vec2(F.x / ASP, F.y));
  vec3 ca = mix(vec3(1.0), caustic(F), smoothstep(0.0, 0.03, min(fe.x, fe.y)));
  vec3 fl = floorCol(F) * (0.2 + ca * 1.1) * exp(-path * vec3(0.55, 0.16, 0.10));
  fl += uC[0] * 0.02 * uKick * exp(-dot(F, F) * 2.0);
  vec3 r = reflect(rd, n);
  r.y = abs(r.y);
  float fr = 0.02 + 0.98 * pow(1.0 - max(dot(-rd, n), 0.0), 5.0);
  vec3 col = fl * (1.0 - fr) + env(r) * fr;
  float deck = smoothstep(0.0, 0.004, min(min(su.x, 1.0 - su.x), min(su.y, 1.0 - su.y)));
  col = mix(vec3(0.004, 0.005, 0.007), col, deck);
  o = vec4(max(col, 0.0), 1.0);
}`);
}
// A lost context is made again once, on a canvas of its own (a lost context
// does not come back to its canvas), as Fluid and Flythrough do; lost again,
// the pack fails and the television draws another style.
let made = 0;
const watchLoss = () => {
  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    if (made > 1) {
      SiloVis.fail("WebGL context lost twice");
      return;
    }
    const fresh = document.createElement("canvas");
    fresh.id = "view";
    canvas.replaceWith(fresh);
    canvas = fresh;
    try {
      build();
      made++;
      canvas.dataset.made = String(made);
      watchLoss();
      remade();
    } catch (error) {
      SiloVis.fail(error);
    }
  });
};
try {
  build();
  made = 1;
  canvas.dataset.made = "1";
  watchLoss();
} catch (error) {
  SiloVis.fail(error);
  return;
}

let pal = [[1, 0.3, 0.05], [0.05, 0.4, 1], [0.8, 0.05, 0.5], [0.1, 0.9, 0.6], [0.2, 0.2, 0.2]];
let cover = null, shownPicture = null;
const setCover = (picture) => {
  shownPicture = picture;
  pal = paletteOf(picture);
  if (cover) gl.deleteTexture(cover);
  cover = imageTexture(gl, picture);
};
setCover(standIn());
/** The picture made again on a new context: the cover's texture with it. */
function remade() {
  cover = null;
  setCover(shownPicture);
}
SiloVis.on("track", (track) => {
  setCover(track.cover ? coverCanvas(track.cover) : standIn());
  if (track.cover && track.cover.close) track.cover.close();
});

/** Sizes the canvas to the view times the level of quality; true when it changed. */
const fit = () => {
  const size = SiloVis.state.size || { width: innerWidth, height: innerHeight, dpr: devicePixelRatio || 1 };
  const s = SCALES[Math.min(SCALES.length - 1, SiloVis.state.quality)] * Math.min(size.dpr || 1, 2);
  const w = Math.max(16, Math.round(size.width * s)), h = Math.max(16, Math.round(size.height * s));
  if (canvas.width === w && canvas.height === h) return false;
  canvas.width = w; canvas.height = h;
  return true;
};

// the oscillators: band i of a channel sits on that side's arc, bass nearest the viewer
const CELL = 2 / SH, SPEED = Math.sqrt(1.0 / 4);
const osc = [];
for (let side = 0; side < 2; side++) for (let i = 0; i < NE; i++) {
  const th = (-72 + (144 * i) / (NE - 1)) * Math.PI / 180, lambda = 110 * Math.pow(15 / 110, i / (NE - 1));
  osc.push({ side, i, x: (side ? 1 : -1) * 1.5 * Math.cos(th), y: 0.86 * Math.sin(th), lambda, w: (2 * Math.PI * SPEED) / lambda, r: Math.max(0.012, lambda * 0.22 * CELL), phase: Math.random() * 6.28 });
}
const em = new Float32Array(MAXE * 4);
const pulses = []; // one-off pushes: {x,y,f,r,steps}
const counts = { kick: 0, snare: 0, hat: 0, drop: 0 };
let last = 0, time = 0, seed = 0;
let a = null;
SiloVis.on("init", (init) => { a = new window.MusicAnalysis(init.audio.sampleRate, { bands: NE * 2 }); });

SiloVis.onFrame((music) => {
  const now = music.time;
  const dt = Math.min(0.1, (now - (last || now)) / 1000); last = now; time += dt;
  if (a) a.update(dt, music);
  if (fit() || !post.scene) post.resize(canvas.width, canvas.height);
  if (a) {
    if (a.kickCount !== counts.kick) { counts.kick = a.kickCount; pulses.push({ x: 0, y: 0, f: -0.003 * a.kick, r: 0.11, steps: 3 }); }
    if (a.snareCount !== counts.snare) { counts.snare = a.snareCount; const an = Math.random() * 6.28, rr = 0.25 + Math.random() * 0.5; pulses.push({ x: Math.cos(an) * rr * 1.3, y: Math.sin(an) * rr, f: -0.0035 * a.snare, r: 0.035, steps: 2 }); }
    if (a.hatCount !== counts.hat) { counts.hat = a.hatCount; for (let k = 0; k < 2; k++) pulses.push({ x: (Math.random() * 2 - 1) * ASP * 0.95, y: (Math.random() * 2 - 1) * 0.95, f: -0.0035 * a.hat, r: 0.02, steps: 2 }); }
    if (a.dropCount !== counts.drop) { counts.drop = a.dropCount; pulses.push({ x: 0, y: 0, f: -0.001, r: 0.4, steps: 4 }); for (const sx of [-1, 1]) for (const sy of [-1, 1]) pulses.push({ x: sx * ASP, y: sy, f: 0.0015, r: 0.3, steps: 4 }); }
  }
  // simulate
  gl.disable(gl.BLEND);
  gl.useProgram(sim.p);
  gl.viewport(0, 0, SW, SH);
  gl.uniform2f(sim.u.px, 1 / SW, 1 / SH);
  gl.uniform1f(sim.u.uBoil, 0.0025 * (a ? a.tension : 0));
  const swell = 2e-7; // a slow breath so still water is never dead; tiny, because a slow push piles up
  for (let s = 0; s < SUB; s++) {
    let n = 0;
    const put = (x, y, f, r) => { if (n < MAXE && Math.abs(f) > 1e-6) { em[n * 4] = x; em[n * 4 + 1] = y; em[n * 4 + 2] = f; em[n * 4 + 3] = 1 / (r * r); n++; } };
    for (const o of osc) {
      o.phase += o.w;
      const lv = a ? Math.max(a[o.side ? "punchR" : "punchL"][o.i * 2], a[o.side ? "punchR" : "punchL"][o.i * 2 + 1]) : 0;
      const fx = a ? a.flux[o.i * 2] + a.flux[o.i * 2 + 1] : 0;
      const amp = (0.02 / o.lambda) * (Math.pow(lv, 1.5) + 2 * fx) * (1 - 0.4 * o.i / (NE - 1));
      if (amp > 2e-5) put(o.x, o.y, amp * Math.sin(o.phase), o.r);
    }
    put(-0.9, 0.3, swell * Math.sin(time * 1.3 + s * 0.02), 0.5); put(1.0, -0.4, swell * Math.sin(time * 0.9 + 2 + s * 0.02), 0.6);
    for (const p of pulses) if (p.steps > 0) { put(p.x, p.y, p.f, p.r); p.steps--; }
    gl.bindFramebuffer(gl.FRAMEBUFFER, simB.fbo);
    bind(gl, 0, simA.tex, sim.u.S);
    gl.uniform4fv(sim.u.uEm, em); gl.uniform1i(sim.u.uN, n); gl.uniform1f(sim.u.uSeed, (seed = (seed + 17.31) % 1000));
    draw(gl);
    [simA, simB] = [simB, simA];
  }
  while (pulses.length && pulses[0].steps <= 0) pulses.shift();
  // caustics: rays through the surface onto the floor, one colour at a time with its own refraction
  const K = 16, DEPTH = 0.42;
  gl.bindFramebuffer(gl.FRAMEBUFFER, caus.fbo);
  gl.viewport(0, 0, SW, SH);
  gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
  gl.useProgram(causProg.p);
  bind(gl, 0, simA.tex, causProg.u.S);
  gl.uniform1f(causProg.u.uK, K * 1.6); gl.uniform1f(causProg.u.uDepth, DEPTH);
  const v = (SW * SH) / (GW * GH * 9);
  [[1 / 1.30, [v, 0, 0, 0]], [1 / 1.333, [0, v, 0, 0]], [1 / 1.37, [0, 0, v, 0]]].forEach(([eta, mask]) => {
    gl.uniform1f(causProg.u.uEta, eta); gl.uniform4fv(causProg.u.uMask, mask);
    gl.drawArrays(gl.POINTS, 0, GW * GH);
  });
  gl.disable(gl.BLEND);
  // the view
  post.begin();
  gl.useProgram(view.p);
  const u = view.u;
  bind(gl, 0, simA.tex, u.S); bind(gl, 1, cover, u.C); bind(gl, 2, caus.tex, u.K);
  gl.uniform2f(u.uRes, canvas.width, canvas.height);
  gl.uniform3f(u.uCam, 0.06 * Math.sin(time * 0.09), 2.0 + 0.04 * Math.sin(time * 0.13), -0.78 + 0.04 * Math.cos(time * 0.07));
  gl.uniform3fv(u.uC, pal.slice(0, 5).flat());
  gl.uniform1f(u.uTime, time); gl.uniform1f(u.uK, K); gl.uniform1f(u.uDepth, DEPTH);
  gl.uniform1f(u.uBass, a ? a.bass : 0); gl.uniform1f(u.uMid, a ? a.mid : 0); gl.uniform1f(u.uHigh, a ? a.high : 0);
  gl.uniform1f(u.uLoud, a ? a.loud : 0); gl.uniform1f(u.uDrop, a ? a.drop : 0); gl.uniform1f(u.uKick, a ? a.kick : 0); gl.uniform1f(u.uTension, a ? a.tension : 0);
  draw(gl);
  post.end({ exposure: 1.15, bloom: 0.7, threshold: 1.1, time, aberr: 0.001 });
  window.__analysis = a;
}, { finish: () => gl.finish() });

SiloVis.ready();
})();
