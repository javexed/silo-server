#!/usr/bin/env node
// Shows a pack as the television would, without a Silo server:
//
//   node preview.mjs <pack folder> [--music <folder of music>] [--port 8770] [--tier light|full]
//
// It serves a page that plays a track (one of the music folder's, or a file
// chosen in the page) and frames the pack's document, built by assemble.mjs
// and sent with the server's own policy, in the same sandbox; and it speaks
// silo-vis/1 to it. The pack is built anew on every load of the frame: edit,
// then reload. What it does not do is what the television does besides:
// lyrics (none are sent), the frame-rate watch (press q to step the quality
// by hand) and the app's own beat detector (a plain one stands in). The
// manifest's settings have controls at the bottom, checked as the
// television checks them, and sent live; n asks for the next scene, h hides
// the one shown.
import http from "node:http";
import { createReadStream, existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { assemble, FRAME_CSP, readPackFolder } from "./assemble.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : fallback);
const MUSIC = option("--music", null);
const PORT = Number(option("--port", 8770));
const TIER = option("--tier", "full");
const PACK = args[0];
if (!PACK || !existsSync(path.join(PACK, "manifest.json"))) {
  console.error("usage: node preview.mjs <pack folder> [--music <folder>] [--port 8770] [--tier light|full]");
  process.exit(2);
}
const AUDIO = { ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".flac": "audio/flac", ".ogg": "audio/ogg", ".opus": "audio/ogg", ".wav": "audio/wav" };
const PICTURES = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

/** The music folder's tracks, a few hundred at most, as paths under /music/. */
function tracks() {
  const found = [];
  const walk = (dir, prefix) => {
    for (const item of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (found.length >= 400) return;
      if (item.isDirectory()) walk(path.join(dir, item.name), `${prefix}${item.name}/`);
      else if (AUDIO[path.extname(item.name).toLowerCase()]) found.push(prefix + item.name);
    }
  };
  if (MUSIC) walk(MUSIC, "");
  return found;
}

// The page that stands in for the television. It runs in the browser.
const HOST = () => {
  const PROTOCOL = "silo-vis/1";
  const { manifest, tier, list } = window.PREVIEW;
  const frame = document.querySelector("iframe");
  const audio = document.querySelector("audio");
  const select = document.querySelector("select");
  const status = document.querySelector("output");
  for (const name of list) select.add(new Option(name, `/music/${name.split("/").map(encodeURIComponent).join("/")}`));
  let context, smooth, raw, left, right, greeted = false, ready = false, sent = 0, drawn = 0, level = 0, last = 0, flux = 0, lastBeat = 0;
  const post = (type, data, transfer) => frame.contentWindow.postMessage({ silo: PROTOCOL, type, ...data }, "*", transfer ?? []);
  const size = () => ({ width: frame.clientWidth, height: frame.clientHeight, dpr: devicePixelRatio });
  const settings = Object.fromEntries((manifest.settings ?? []).map((setting) => [setting.key, setting.default]));
  // A value as the television takes it: within min and max, on the steps from min; the option's value.
  const checked = (setting, value) => {
    if (setting.type === "boolean") return value === true;
    if (setting.type === "select") return setting.options.some((option) => option.value === value) ? value : setting.default;
    let number = Math.min(setting.max, Math.max(setting.min, Number(value)));
    if (!Number.isFinite(number)) return setting.default;
    if (setting.step > 0) { number = setting.min + Math.round((number - setting.min) / setting.step) * setting.step; if (number > setting.max) number -= setting.step; number = Number.parseFloat(number.toPrecision(12)); }
    return number;
  };
  const controls = document.querySelector("#settings");
  for (const setting of manifest.settings ?? []) {
    const label = document.createElement("label");
    label.append(setting.label, " ");
    let input;
    if (setting.type === "select") {
      input = document.createElement("select");
      for (const option of setting.options) input.add(new Option(option.label, option.value));
      input.value = setting.default;
    } else {
      input = document.createElement("input");
      input.type = setting.type === "boolean" ? "checkbox" : "range";
      if (setting.type === "boolean") input.checked = setting.default;
      else Object.assign(input, { min: setting.min, max: setting.max, step: setting.step ?? "any", value: setting.default });
    }
    input.addEventListener("input", () => {
      settings[setting.key] = checked(setting, setting.type === "boolean" ? input.checked : setting.type === "number" ? Number(input.value) : input.value);
      label.title = String(settings[setting.key]);
      if (greeted) post("settings", { values: { ...settings } });
    });
    label.append(input);
    controls.append(label);
  }
  let scene = null;
  const hidden = [];
  function wire() {
    if (context) return;
    context = new AudioContext();
    const source = context.createMediaElementSource(audio);
    const analyser = (fft, smoothing, from = source) => { const node = context.createAnalyser(); node.fftSize = fft; node.smoothingTimeConstant = smoothing; from.connect(node); return node; };
    smooth = analyser(1024, 0.82);
    raw = analyser(1024, 0);
    const split = context.createChannelSplitter(2);
    source.connect(split);
    left = context.createAnalyser(); right = context.createAnalyser();
    for (const [node, channel] of [[left, 0], [right, 1]]) { node.fftSize = 4096; node.smoothingTimeConstant = 0; split.connect(node, channel); }
    source.connect(context.destination);
  }
  async function sendTrack() {
    // No track chosen yet (no music folder): the pack waits for one.
    if (!greeted || !audio.src) return;
    const name = decodeURIComponent(audio.src.split("/").pop() ?? "").replace(/\.\w+$/, "") || "Track";
    const parts = decodeURIComponent(new URL(audio.src).pathname).split("/");
    let cover = null;
    let colors = [[236, 72, 153], [56, 189, 248], [250, 204, 21]];
    if (audio.src.includes("/music/")) {
      const image = await fetch(`${audio.src.slice(0, audio.src.lastIndexOf("/"))}/cover.jpg`).then((res) => (res.ok ? res.blob() : null)).then((blob) => (blob ? createImageBitmap(blob) : null)).catch(() => null);
      if (image) {
        // Three colours of the cover: the means of three bands of it.
        const canvas = new OffscreenCanvas(3, 1);
        const draw = canvas.getContext("2d");
        draw.drawImage(image, 0, 0, 3, 1);
        const pixels = draw.getImageData(0, 0, 3, 1).data;
        colors = [0, 4, 8].map((at) => [pixels[at], pixels[at + 1], pixels[at + 2]]);
        cover = image;
      }
    }
    post("track", { id: audio.src, title: name, artist: parts.at(-3) ?? "", album: parts.at(-2) ?? "", duration: audio.duration || 0, colors, cover }, cover ? [cover] : []);
    post("lyrics", { synced: false, lines: [] });
  }
  const band = (levels, rate, from, to) => { const hz = rate / (levels.length * 2); let sum = 0, count = 0; for (let bin = Math.max(1, Math.floor(from / hz)); bin < Math.min(levels.length, Math.ceil(to / hz)); bin++) { sum += levels[bin]; count++; } return count ? sum / count / 255 : 0; };
  window.addEventListener("message", (event) => {
    const message = event.data;
    if (event.source !== frame.contentWindow || message?.silo !== PROTOCOL) return;
    if (message.type === "hello") {
      greeted = true;
      ready = false;
      post("init", { protocol: PROTOCOL, pack: { id: manifest.id, revision: "preview" }, tier, quality: level, size: size(), reducedMotion: false, settings: { ...settings }, measuredFrameMs: null, hiddenScenes: [...hidden], view: { lyrics: false }, audio: { sampleRate: context?.sampleRate ?? 48000, spectrumBins: 512, waveformSamples: 1024, stereoBins: manifest.audio?.stereo ? 2048 : 0 } });
      void sendTrack();
    } else if (message.type === "ready") ready = true;
    else if (message.type === "drawn") drawn++;
    else if (message.type === "error") status.value = `the pack failed: ${message.message}`;
    else if (message.type === "scene") { scene = message; status.value = message.name ? `scene: ${message.name}` : ""; }
  });
  new ResizeObserver(() => greeted && post("size", size())).observe(frame);
  audio.addEventListener("play", () => { wire(); void context.resume(); });
  audio.addEventListener("loadedmetadata", () => void sendTrack());
  select.addEventListener("change", () => { audio.src = select.value; void audio.play(); });
  document.querySelector("input").addEventListener("change", (event) => { const file = event.target.files[0]; if (file) { audio.src = URL.createObjectURL(file); void audio.play(); } });
  addEventListener("keydown", (event) => {
    if (event.key === "q") { level = (level + 1) % (manifest.quality_levels ?? 1); post("quality", { level }); }
    if (event.key === "n") post("scene", { action: "next" });
    // Hide: the key is kept, the pack is told the hidden keys, then to go on.
    if (event.key === "h" && scene?.key && scene.canHide) { hidden.push(scene.key); post("hidden", { keys: [...hidden] }); post("scene", { action: "hide" }); }
  });
  let counted = 0, since = performance.now();
  const every = manifest.frame_rate === 30 ? 2 : 1;
  let turn = 0;
  const tick = (now) => {
    requestAnimationFrame(tick);
    if (now - since >= 1000) { if (ready) status.value = status.value.startsWith("the pack failed") ? status.value : `${Math.round(((drawn - counted) * 1000) / (now - since))} frames a second, quality ${level}`; counted = drawn; since = now; }
    if (!ready || !context || audio.paused || ++turn % every) return;
    const rate = context.sampleRate;
    const spectrum = new Uint8Array(512), db = new Float32Array(512), waveform = new Float32Array(1024);
    smooth.getByteFrequencyData(spectrum); raw.getFloatFrequencyData(db); raw.getFloatTimeDomainData(waveform);
    const transfer = [spectrum.buffer, db.buffer, waveform.buffer];
    let l = null, r = null, lw = null, rw = null;
    if (manifest.audio?.stereo) {
      l = new Float32Array(2048); r = new Float32Array(2048); left.getFloatFrequencyData(l); right.getFloatFrequencyData(r);
      // Each channel's newest 1024 samples, as the television sends them.
      const samples = new Float32Array(4096);
      left.getFloatTimeDomainData(samples); lw = samples.slice(-1024);
      right.getFloatTimeDomainData(samples); rw = samples.slice(-1024);
      transfer.push(l.buffer, r.buffer, lw.buffer, rw.buffer);
    }
    // A plain beat: the low end's power jumps over its recent mean.
    let low = 0;
    for (let bin = 1; bin < 6; bin++) low += 10 ** (db[bin] / 10);
    const beat = low > flux * 2.2 && low > 1e-7 && now - lastBeat > 220;
    if (beat) lastBeat = now;
    flux = flux * 0.93 + low * 0.07;
    const bass = band(spectrum, rate, 30, 180), mid = band(spectrum, rate, 300, 2000), high = band(spectrum, rate, 4000, 12000);
    post("frame", { frame: ++sent, time: now, dt: last ? Math.min(0.1, (now - last) / 1000) : 1 / 60, position: audio.currentTime, playing: true, spectrum, db, waveform, left: l, right: r, leftWave: lw, rightWave: rw, bass, mid, high, beat }, transfer);
    last = now;
  };
  requestAnimationFrame(tick);
  if (list.length) audio.src = select.value;
};

function page() {
  const { manifest } = assemble(readPackFolder(PACK));
  return `<!doctype html><html><head><meta charset="utf-8"><title>${String(manifest.name).replace(/[<&]/g, "")}: preview</title>
<style>html,body{margin:0;height:100%;background:#000;color:#ddd;font:14px system-ui}iframe{position:fixed;inset:0;width:100%;height:100%;border:0;background:#000}
form{position:fixed;left:12px;bottom:12px;display:flex;gap:10px;align-items:center;background:#000a;padding:8px 12px;border-radius:10px;opacity:.25;transition:opacity .2s}form:hover,form:focus-within{opacity:1}select{max-width:22em}#settings{display:flex;gap:10px}#settings label{display:flex;gap:4px;align-items:center}</style></head>
<body><iframe sandbox="allow-scripts" src="/frame"></iframe>
<form onsubmit="return false"><audio controls></audio><select></select><input type="file" accept="audio/*"><span id="settings"></span><output></output></form>
<script>window.PREVIEW = ${JSON.stringify({ manifest, tier: TIER, list: tracks() }).replace(/</g, "\\u003c")};(${HOST})();</script></body></html>`;
}

http.createServer((req, res) => {
  let rel;
  try { rel = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { res.writeHead(400).end(); return; }
  try {
    if (rel === "/") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(page()); return; }
    if (rel === "/frame") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": FRAME_CSP, "Cache-Control": "no-store" }).end(assemble(readPackFolder(PACK)).document);
      return;
    }
  } catch (error) {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" }).end(String(error.message ?? error));
    return;
  }
  if (!MUSIC || !rel.startsWith("/music/")) { res.writeHead(404).end("not found"); return; }
  const base = path.resolve(MUSIC);
  const file = path.join(base, rel.slice(7));
  const type = AUDIO[path.extname(file).toLowerCase()] ?? PICTURES[path.extname(file).toLowerCase()];
  let st;
  try { st = statSync(file); } catch { st = null; }
  if (!file.startsWith(base + path.sep) || !type || !st?.isFile()) { res.writeHead(404).end("not found"); return; }
  const head = { "Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": "no-store" };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, st.size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
    if (start > end || start >= st.size) { res.writeHead(416, { "Content-Range": `bytes */${st.size}` }).end(); return; }
    res.writeHead(206, { ...head, "Content-Range": `bytes ${start}-${end}/${st.size}`, "Content-Length": end - start + 1 });
    createReadStream(file, { start, end }).pipe(res);
  } else {
    res.writeHead(200, { ...head, "Content-Length": st.size });
    createReadStream(file).pipe(res);
  }
}).listen(PORT, "127.0.0.1", () => console.log(`preview of ${PACK} on http://127.0.0.1:${PORT}/${MUSIC ? `  (music from ${MUSIC})` : ""}`));
