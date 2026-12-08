// Spectral Range: the last seventeen seconds of the spectrum as a raymarched
// mountain range. Left channel on the left, right on the right, bass in the
// middle; "now" is the soft shore in front of the camera and the past recedes
// to the horizon. Soft shadows, a reflecting lake, fog, an aurora that is the
// live spectrum, HDR bloom.
(function () {
"use strict";
const { initGL, program, texture, bind, draw, Post, NOISE } = window.GLKit;
const { paletteOf, standIn, coverCanvas } = window.PackCover;

// 128 bands a channel; a row of history every 1/60 s, 1024 rows of it.
const NB = 128, TW = NB * 2, TH = 1024, STEP = 1 / 60;
// How much of the screen's pixels each level of quality draws: the television
// asks for the next one down when the frames come late.
const SCALES = [1, 0.75, 0.5];

let canvas = document.getElementById("view");
let gl, post, hist, prog;
/** Makes the picture's context and everything on it, on `canvas`; throws when it cannot. */
function build() {
  gl = initGL(canvas);
  post = new Post(gl);
  hist = texture(gl, TW, TH, { internal: gl.R16F, format: gl.RED, type: gl.FLOAT, wrapT: gl.REPEAT, data: new Float32Array(TW * TH) });
  prog = program(gl, `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D uHist;
uniform vec2 uRes;
uniform float uTime, uHead, uPhase, uKick, uSnare, uHat, uLoud, uLoudLong, uTension, uDrop, uDropAge, uBass;
uniform vec3 uCam, uTarget, uC[4];
const float TW = ${TW}.0, TH = ${TH}.0, W = 9.0, L = 84.0, HMAX = 3.4;
${NOISE}
vec3 sunDir = normalize(vec3(0.2, 0.11, 1.0));

float fan(float z){ return 1.0 + 0.012 * max(z, 0.0); } // the range widens a little as it recedes, less than distance narrows it
float level(vec2 p){
  float u = p.x / (2.0 * W * fan(p.y)) + 0.5, a = p.y / L;
  if (a <= 0.0 || a >= 1.0 || u <= 0.0 || u >= 1.0) return 0.0;
  vec2 tc = vec2(u * TW, uHead - (a * (TH - 4.0) + 1.0 - uPhase));
  vec2 i = floor(tc - 0.5), f = fract(tc - 0.5);
  f = f * f * (3.0 - 2.0 * f);
  float s = texture(uHist, (i + 0.5 + f) / vec2(TW, TH)).r;
  // The front is a long, gentle shore (about 7 units) so the newest sound swells out of the lake rather than standing as a wall.
  float shore = smoothstep(0.0, 7.0, p.y); shore *= shore;
  return s * shore * (1.0 - smoothstep(0.86, 1.0, a)) * smoothstep(0.0, 0.06, u) * smoothstep(1.0, 0.94, u);
}
float amp(float x){ return mix(3.2, 1.25, smoothstep(0.0, 0.85, abs(x) / W)); }
float terrain(vec2 p){ return level(p) * amp(p.x / fan(p.y)) - 0.07; }

float march(vec3 ro, vec3 rd, float tmax, int steps, out bool hit){
  float t = 0.0; hit = false;
  if (ro.y > HMAX) { if (rd.y >= 0.0) return tmax; t = (ro.y - HMAX) / -rd.y; }
  float pt = t, ph = 1.0, h = 1.0;
  for (int i = 0; i < steps; i++) {
    vec3 p = ro + rd * t;
    h = p.y - terrain(p.xz);
    if (h < 0.0012 * t) { hit = true; break; }
    if (t > tmax || (p.y > HMAX && rd.y > 0.0)) break;
    pt = t; ph = h;
    t += max(h * 0.42, 0.01 * t + 0.008);
  }
  if (hit) t = mix(pt, t, clamp(ph / max(ph - h, 1e-4), 0.0, 1.0));
  return t;
}
float shadow(vec3 p){
  float res = 1.0, t = 0.06;
  for (int i = 0; i < 18; i++) {
    vec3 q = p + sunDir * t;
    float h = q.y - terrain(q.xz);
    res = min(res, 9.0 * h / t);
    if (res < 0.01 || q.y > HMAX) break;
    t += clamp(h, 0.06, 0.6);
  }
  return clamp(res, 0.0, 1.0);
}
vec3 bandCol(float cx){ // bass (centre) to treble (flank) through the cover's colours
  cx = clamp(cx, 0.0, 1.0) * 3.0;
  return cx < 1.0 ? mix(uC[0], uC[1], cx) : cx < 2.0 ? mix(uC[1], uC[2], cx - 1.0) : mix(uC[2], uC[3], cx - 2.0);
}
vec3 sunCol(){ return mix(uC[0], vec3(1.0, 0.85, 0.7), 0.55) * (1.6 + 0.8 * uLoud + 0.8 * uDrop) * (1.0 - 0.6 * uTension); }
vec3 sky(vec3 rd){
  float e = max(rd.y, 0.0);
  vec3 hor = mix(uC[1] * 0.035 + uC[0] * 0.02, vec3(0.01), 0.3 + 0.5 * uTension) * (1.0 + 0.8 * uDrop);
  vec3 col = mix(hor, vec3(0.002, 0.004, 0.012), pow(e, 0.38));
  float sd = max(dot(rd, sunDir), 0.0);
  // A low sun, kept soft: a small disc and a faint halo that loud passages barely brighten, so it does not wash out the view.
  col += sunCol() * (smoothstep(0.9990, 0.9994, sd) * 1.6 + pow(sd, 900.0) * 0.25 + pow(sd, 40.0) * 0.012);
  if (rd.y > 0.0) {
    vec2 sp = rd.xz / (rd.y + 0.4) * 48.0, id = floor(sp), h = hash22(id);
    float d = length(fract(sp) - 0.2 - 0.6 * h);
    float tw = 0.5 + 0.5 * sin(uTime * (1.5 + 5.0 * h.x) + h.y * 40.0);
    col += smoothstep(0.07, 0.0, d) * step(0.72, h.y) * (0.25 + 0.6 * tw + 5.0 * uHat * h.x) * smoothstep(0.02, 0.3, rd.y) * vec3(0.8, 0.9, 1.0);
    // the aurora is the spectrum as it is this instant
    float u = atan(rd.x, rd.z) / 1.7 + 0.5;
    if (u > 0.0 && u < 1.0) {
      float s = texture(uHist, vec2(u, uHead / TH)).r;
      float s2 = (texture(uHist, vec2(u - 0.012, uHead / TH)).r + texture(uHist, vec2(u + 0.012, uHead / TH)).r + s) / 3.0;
      float base = 0.2 + 0.035 * sin(u * 11.0 + uTime * 0.23) + 0.02 * sin(u * 27.0 - uTime * 0.31);
      float y = (rd.y - base) / (0.03 + 0.42 * s2);
      float curtain = smoothstep(-0.05, 0.03, y) * exp(-max(y, 0.0) * 2.6);
      float rays = 0.55 + 0.45 * vnoise(vec2(u * 170.0, uTime * 0.5)) + 0.6 * s * vnoise(vec2(u * 420.0, uTime * 2.0));
      col += bandCol(abs(u - 0.5) * 2.0) * curtain * rays * (0.03 + s2 * 1.5) * smoothstep(0.0, 0.06, u) * smoothstep(1.0, 0.94, u);
    }
  }
  return col;
}
vec3 fogged(vec3 col, vec3 rd, float t, float y){
  float dens = (0.0035 + 0.04 * uTension) * exp(-max(y, 0.0) * 0.35);
  float f = 1.0 - exp(-t * dens);
  float sd = max(dot(rd, sunDir), 0.0);
  vec3 fc = mix(uC[1] * 0.02 + vec3(0.004, 0.006, 0.012), sunCol() * 0.16, pow(sd, 10.0));
  return mix(col, fc, f);
}
vec3 shade(vec3 p, vec3 rd, float t){
  float e = 0.012 + 0.0025 * t;
  vec2 q = p.xz;
  vec3 n = normalize(vec3(terrain(q - vec2(e, 0)) - terrain(q + vec2(e, 0)), 2.0 * e, terrain(q - vec2(0, e)) - terrain(q + vec2(0, e))));
  float s = level(q), age = q.y / L, cx = abs(q.x) / (W * fan(q.y));
  // rock: fine grain on the normal, strata by height
  float gr = fbm(q * 9.0) - 0.5;
  n = normalize(n + vec3(gr, 0.0, fbm(q * 9.0 + 31.0) - 0.5) * 0.35);
  vec3 alb = mix(vec3(0.018, 0.02, 0.026), vec3(0.06, 0.055, 0.05), smoothstep(0.3, 0.9, fbm(vec2(q.x * 0.7, p.y * 14.0))));
  float sh = shadow(p + n * 0.03);
  vec3 sc = sunCol();
  float dif = max(dot(n, sunDir), 0.0) * sh;
  vec3 r = reflect(rd, n);
  float fre = pow(1.0 - max(dot(-rd, n), 0.0), 5.0);
  float spec = pow(max(dot(r, sunDir), 0.0), 60.0) * sh;
  vec3 col = alb * (sc * dif * 2.2 + (0.5 + 0.5 * n.y) * (uC[1] * 0.05 + 0.02)) + sc * spec * (0.3 + 3.0 * fre) + sky(vec3(r.x, abs(r.y), r.z)) * fre * 0.35;
  // heat: what has just been played glows, cooling as it recedes; colour is frequency
  vec3 bc = bandCol(cx);
  float fresh = exp(-age * 5.0);
  col += bc * s * s * (2.6 * fresh + 0.5) * (1.0 + 2.0 * uKick * fresh);
  col += mix(bc, vec3(1.0), 0.6) * pow(s, 4.0) * fresh * 5.0;
  // contours
  float hh = (p.y + 0.07) * 5.0, w = fwidth(hh);
  float line = (1.0 - smoothstep(0.0, 1.6 * w + 0.01, abs(fract(hh) - 0.5))) * smoothstep(1.2, 0.1, w);
  col += bc * line * s * (0.5 + 1.6 * exp(-age * 4.0));
  // a drop sends a wave of light out along the range
  float zr = uDropAge * 17.0;
  col += mix(bc, vec3(1.0), 0.4) * exp(-pow((q.y - zr) / 1.6, 2.0)) * min(uDrop * 2.0, 1.0) * (0.3 + 3.0 * s);
  return col;
}
float wv(vec2 p){
  return fbm(p * 2.2 + vec2(0.0, uTime * 0.35)) * (0.035 + 0.05 * uBass) + sin(p.y * 7.0 + uTime * 9.0) * 0.012 * uKick * exp(-abs(p.y) * 0.25);
}
void main(){
  vec2 q = (uv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
  vec3 ro = uCam, f = normalize(uTarget - ro), rt = normalize(cross(vec3(0, 1, 0), f)), up = cross(f, rt);
  vec3 rd = normalize(f * 1.35 + rt * q.x * 2.0 + up * q.y * 2.0);
  float tW = rd.y < 0.0 ? ro.y / -rd.y : 1e9;
  bool hit;
  float t = march(ro, rd, min(tW, 140.0), 170, hit);
  vec3 col;
  if (hit && t < tW) {
    vec3 p = ro + rd * t;
    col = fogged(shade(p, rd, t), rd, t, p.y);
  } else if (tW < 400.0) {
    vec3 p = ro + rd * tW;
    float e = 0.03 + 0.002 * tW, h0 = wv(p.xz);
    vec3 n = normalize(vec3(h0 - wv(p.xz + vec2(e, 0)), e * (1.0 + 0.04 * tW), h0 - wv(p.xz + vec2(0, e))));
    vec3 r = reflect(rd, n);
    r.y = abs(r.y);
    bool rh;
    float rtt = march(p + vec3(0, 0.002, 0), r, 50.0, 56, rh);
    vec3 rc = rh ? fogged(shade(p + r * rtt, r, tW + rtt), r, rtt, 0.5) : sky(r);
    float fr = 0.04 + 0.96 * pow(1.0 - max(dot(-rd, n), 0.0), 5.0);
    col = mix(vec3(0.002, 0.006, 0.012), rc, clamp(fr + 0.25, 0.0, 1.0));
    // the shore: where the present is being cast
    col += bandCol(abs(p.x) / W) * uKick * 0.25 * exp(-abs(p.z) * 0.8) * smoothstep(W, W * 0.8, abs(p.x));
    col = fogged(col, rd, tW, 0.0);
  } else col = sky(rd);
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

let pal = paletteOf(standIn());
/** The picture made again on a new context: its history starts empty, as it does. */
function remade() {}
SiloVis.on("track", (track) => {
  pal = paletteOf(track.cover ? coverCanvas(track.cover) : standIn());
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

const row = new Float32Array(TW);
let a = null, head = 0, acc = 0, last = 0, time = 0;
SiloVis.on("init", (init) => { a = new window.MusicAnalysis(init.audio.sampleRate, { bands: NB }); });

SiloVis.onFrame((music) => {
  const now = music.time;
  const dt = Math.min(0.1, (now - (last || now)) / 1000); last = now; time += dt;
  if (a) a.update(dt, music);
  if (fit() || !post.scene) post.resize(canvas.width, canvas.height);
  acc += dt;
  gl.bindTexture(gl.TEXTURE_2D, hist);
  while (acc >= STEP) {
    acc -= STEP; head = (head + 1) % TH;
    if (a) for (let i = 0; i < NB; i++) { row[NB - 1 - i] = a.punchL[i]; row[NB + i] = a.punchR[i]; }
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, head, TW, 1, gl.RED, gl.FLOAT, row);
  }
  post.begin();
  gl.useProgram(prog.p);
  const u = prog.u, kick = a ? a.kick : 0;
  bind(gl, 0, hist, u.uHist);
  gl.uniform2f(u.uRes, canvas.width, canvas.height);
  gl.uniform1f(u.uTime, time); gl.uniform1f(u.uHead, head + 0.5); gl.uniform1f(u.uPhase, acc / STEP);
  gl.uniform1f(u.uKick, kick); gl.uniform1f(u.uSnare, a ? a.snare : 0); gl.uniform1f(u.uHat, a ? a.hat : 0);
  gl.uniform1f(u.uLoud, a ? a.loud : 0); gl.uniform1f(u.uLoudLong, a ? a.loudLong : 0); gl.uniform1f(u.uBass, a ? a.bass : 0);
  gl.uniform1f(u.uTension, a ? a.tension : 0); gl.uniform1f(u.uDrop, a ? a.drop : 0); gl.uniform1f(u.uDropAge, a ? a.dropAge : 99);
  gl.uniform3f(u.uCam, 1.3 * Math.sin(time * 0.05), 4.3 + 0.8 * (a ? a.loudLong : 0) + 0.04 * kick + 0.25 * Math.sin(time * 0.037), -5.2);
  gl.uniform3f(u.uTarget, 0.5 * Math.sin(time * 0.031), 0.6, 10);
  gl.uniform3fv(u.uC, pal.slice(0, 4).flat());
  draw(gl);
  post.end({ exposure: 1.0, bloom: 0.6, threshold: 1.3, time });
  // For whoever looks from the pack's own page: what the music is taken for.
  window.__analysis = a;
}, { finish: () => gl.finish() });

SiloVis.ready();
})();
