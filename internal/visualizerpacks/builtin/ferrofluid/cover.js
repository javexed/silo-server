// The cover the television sends, made ready for a picture: its colours,
// a canvas of it, and a stand-in for a track without one. The same file in
// every hand-written pack that has it (TestBuiltinSharedFilesAlike).
(function () {
"use strict";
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

/** A stand-in for a track without a cover, so the picture is never without colours. */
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

window.PackCover = { paletteOf, standIn, coverCanvas };
})();
