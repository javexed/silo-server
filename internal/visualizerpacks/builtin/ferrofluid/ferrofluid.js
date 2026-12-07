// Ferrofluid: a raymarched dish of black magnetic liquid in a dark studio.
// The spectrum is the magnet: spikes stand on a lattice, bass in the middle
// (fat, tall) to treble at the rim (fine), left channel on the left half and
// right on the right. Everything is seen by reflection: the cover as a lit
// panel behind, a softbox for loudness, strips for bass and mids, and twelve
// small lights that are the twelve pitch classes, so harmony is colour.
// Spikes reflect each other (a second march). The shader is ferro.frag.
(function () {
"use strict";
const { initGL, program, texture, bind, draw, imageTexture, Post } = window.GLKit;

const NB = 64;
// How much of the screen's pixels each level of quality draws: the television
// asks for the next one down when the frames come late.
const SCALES = [1, 0.75, 0.5];
// The cover is drawn onto a canvas of this size at most before it is a texture.
const COVER_PIXELS = 1024;

/** Five colours from a picture (linear-ish 0..1 rgb): four vivid ones by hue weight, then the average. */
function paletteOf(img) {
  const c = document.createElement("canvas");
  c.width = c.height = 48;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0, 48, 48);
  const px = g.getImageData(0, 0, 48, 48).data;
  const B = 18, w = new Float32Array(B), acc = Array.from({ length: B }, () => [0, 0, 0]);
  const avg = [0, 0, 0];
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i] / 255, gg = px[i + 1] / 255, b = px[i + 2] / 255;
    const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), d = mx - mn;
    avg[0] += r; avg[1] += gg; avg[2] += b;
    if (d < 0.08 || mx < 0.15) continue;
    let h = mx === r ? ((gg - b) / d + 6) % 6 : mx === gg ? (b - r) / d + 2 : (r - gg) / d + 4;
    const k = Math.min(B - 1, Math.floor((h / 6) * B)), wt = (d / mx) * mx * mx;
    w[k] += wt; acc[k][0] += r * wt; acc[k][1] += gg * wt; acc[k][2] += b * wt;
  }
  const n = px.length / 4;
  const average = avg.map((v) => v / n);
  const order = [...w.keys()].sort((a, b) => w[b] - w[a]);
  const picked = [];
  for (const k of order) {
    if (w[k] < 0.4) break;
    if (picked.some((p) => Math.min(Math.abs(p - k), B - Math.abs(p - k)) < 2)) continue;
    picked.push(k);
    if (picked.length === 4) break;
  }
  const vivid = (rgb) => { // lift saturation and value so a muted cover still lights a scene
    const mx = Math.max(...rgb), mn = Math.min(...rgb);
    const s = mx > 0 ? (mx - mn) / mx : 0, ts = Math.max(s, 0.6);
    return rgb.map((v) => { const u = mx > 0 ? v / mx : 1; const sat = 1 - (1 - u) * (s > 0 ? ts / s : 0); return Math.pow(Math.max(0, sat), 2.2); });
  };
  let cols = picked.map((k) => vivid(acc[k].map((v) => v / w[k])));
  const fallback = [[1.0, 0.25, 0.05], [0.05, 0.45, 1.0], [0.9, 0.05, 0.5], [0.1, 0.9, 0.6]];
  if (cols.length === 0) cols = fallback;
  while (cols.length < 4) { // fill by rotating what there is
    const s = cols[cols.length % Math.max(1, picked.length || 4)];
    cols.push(cols.length % 2 ? [s[2], s[0], s[1]] : [s[1], s[2], s[0]]);
  }
  cols.push(average.map((v) => Math.pow(v, 2.2)));
  return cols;
}

/** A stand-in for a track without a cover, so the panel behind the dish is never dark. */
function standIn() {
  const c = document.createElement("canvas");
  c.width = c.height = 768;
  const g = c.getContext("2d");
  const bg = g.createLinearGradient(0, 0, 768, 768);
  bg.addColorStop(0, "#12063a"); bg.addColorStop(0.5, "#7a1158"); bg.addColorStop(1, "#f2762e");
  g.fillStyle = bg; g.fillRect(0, 0, 768, 768);
  for (let i = 0; i < 9; i++) {
    g.beginPath(); g.arc(384, 440, 330 - i * 34, Math.PI, 0);
    g.fillStyle = `hsl(${28 + i * 22} 90% ${58 - i * 3}%)`; g.fill();
  }
  g.fillStyle = "#0a0a1e"; g.fillRect(0, 440, 768, 328);
  g.strokeStyle = "#5fd8ff"; g.lineWidth = 3;
  for (let i = 0; i < 14; i++) { const y = 448 + i * i * 1.7; g.globalAlpha = 0.8 - i * 0.04; g.beginPath(); g.moveTo(0, y); g.lineTo(768, y); g.stroke(); }
  g.globalAlpha = 1;
  return c;
}

/** The cover the television sent, on a canvas: a texture is made of that, and its colours read from it. */
function coverCanvas(bitmap) {
  const scale = Math.min(1, COVER_PIXELS / Math.max(bitmap.width, bitmap.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bitmap.width * scale));
  c.height = Math.max(1, Math.round(bitmap.height * scale));
  c.getContext("2d").drawImage(bitmap, 0, 0, c.width, c.height);
  return c;
}

const canvas = document.getElementById("view");
let gl, post, spec, prog;
try {
  gl = initGL(canvas);
  post = new Post(gl);
  spec = texture(gl, NB, 2, { internal: gl.R16F, format: gl.RED, type: gl.FLOAT, data: new Float32Array(NB * 2) });
  prog = program(gl, SiloVis.text("ferro.frag"));
} catch (error) {
  SiloVis.fail(error);
  return;
}
// A lost picture is the television's to answer: it draws another style.
canvas.addEventListener("webglcontextlost", (event) => { event.preventDefault(); SiloVis.fail("WebGL context lost"); });

let pal = [[1, 0.3, 0.05], [0.05, 0.4, 1], [0.8, 0.05, 0.5], [0.1, 0.9, 0.6], [0.2, 0.2, 0.2]], cover = null;
const setCover = (picture) => {
  pal = paletteOf(picture);
  if (cover) gl.deleteTexture(cover);
  cover = imageTexture(gl, picture);
};
setCover(standIn());
SiloVis.on("track", (track) => {
  setCover(track.cover ? coverCanvas(track.cover) : standIn());
  // The bitmap was drawn; its memory can go back.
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

const row = new Float32Array(NB * 2);
const still = new Float32Array(12);
let a = null, last = 0, time = 0, kick = 0, snare = 0, snares = 0, snareAge = 9, hue = 0;
SiloVis.on("init", (init) => { a = new window.FerroAnalysis(init.audio.sampleRate, { bands: NB }); });

SiloVis.onFrame((music) => {
  const now = music.time;
  const dt = Math.min(0.1, (now - (last || now)) / 1000); last = now; time += dt;
  if (a) a.update(dt, music);
  if (fit() || !post.scene) post.resize(canvas.width, canvas.height);
  if (a) {
    // a spike stands as tall as its band is loud now, and holds a little for a sustained note
    // and rises and settles smoothly rather than following every jolt of the sound
    const up = 1 - Math.exp(-dt / 0.09), down = 1 - Math.exp(-dt / 0.45);
    for (let i = 0; i < NB; i++) {
      const l = Math.max(a.punchL[i], 0.6 * a.sustain[i]), r = Math.max(a.punchR[i], 0.6 * a.sustain[i]);
      row[i] += (l - row[i]) * (l > row[i] ? up : down);
      row[NB + i] += (r - row[NB + i]) * (r > row[NB + i] ? up : down);
    }
    kick += (a.kick - kick) * (a.kick > kick ? 1 - Math.exp(-dt / 0.05) : 1 - Math.exp(-dt / 0.35));
    snare += (a.snare - snare) * (a.snare > snare ? 1 - Math.exp(-dt / 0.05) : 1 - Math.exp(-dt / 0.3));
    gl.bindTexture(gl.TEXTURE_2D, spec);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, NB, 2, gl.RED, gl.FLOAT, row);
    if (a.snareCount !== snares) { snares = a.snareCount; snareAge = 0; }
    const ch = a.chromaHue();
    hue += (((ch.hue - hue + 1.5) % 1) - 0.5) * Math.min(1, dt * 1.5);
  }
  snareAge += dt;
  post.begin();
  gl.useProgram(prog.p);
  const u = prog.u;
  bind(gl, 0, spec, u.uSpec); bind(gl, 1, cover, u.uCover);
  gl.uniform2f(u.uRes, canvas.width, canvas.height);
  const ang = 0.55 * Math.sin(time * 0.06);
  gl.uniform3f(u.uCam, Math.sin(ang) * 3.2, 1.0 + 0.1 * Math.sin(time * 0.045), -Math.cos(ang) * 3.2);
  gl.uniform3fv(u.uC, pal.slice(0, 5).flat());
  gl.uniform1f(u.uTime, time * 0.75); gl.uniform1f(u.uKick, kick); gl.uniform1f(u.uSnare, snare); gl.uniform1f(u.uSnareAge, snareAge * 0.7);
  gl.uniform1f(u.uBass, a ? Math.max(a.sub, a.bass) : 0); gl.uniform1f(u.uMid, a ? a.mid : 0); gl.uniform1f(u.uHigh, a ? a.high : 0);
  gl.uniform1f(u.uLoud, a ? a.loud : 0); gl.uniform1f(u.uTension, a ? a.tension : 0); gl.uniform1f(u.uDrop, a ? a.drop : 0); gl.uniform1f(u.uHue, hue);
  gl.uniform1fv(u.uChroma, a ? a.chroma : still);
  draw(gl);
  post.end({ exposure: 1.25, bloom: 0.85, threshold: 1.3, time, aberr: 0.0012 });
  // For whoever looks from the pack's own page: what the music is taken for.
  window.__ferro = a;
}, { finish: () => gl.finish() });

SiloVis.ready();
})();
