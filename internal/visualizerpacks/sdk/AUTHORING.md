# Writing a visualizer pack for Silo

A visualizer pack is a small web page that draws to the music on Silo's music
television (`/listen/tv`). This document is all that is needed to write one:
hand it to an AI assistant, or read it yourself.

## 0. Prompt for an AI assistant

Paste this, followed by the whole of this document:

```text
You are helping me build a visualizer pack for Silo's music television: a
small web page, in a zip, that draws to the music in a sandboxed frame. The
document below is the complete specification. Read all of it before writing
anything; where it says "must", it is checked by the server or the browser
and the pack will not work otherwise. Do not rely on what you know of other
visualizer systems, and do not invent fields, messages or APIs it does not
describe.

1. Ask me what I want to see: the picture, how it should move with the music
   (low end, beats, spectrum, waveform), whether it uses the album cover or
   its colours, and whether it is 2D canvas or WebGL2. Ask only what you need;
   propose a default for the rest.
2. Choose the manifest (section 3): 2d and tier "light" for something simple;
   webgl2 with quality_levels for shaders.
3. Write the complete pack folder: manifest.json, index.html and every other
   file, each in full, ready to save. Start from the worked examples in
   section 6. No build step, no npm packages, no imports between files.
4. Go through the checklist in section 7 item by item and say how the pack
   meets each one. Fix anything that does not before handing it over.
5. Tell me how to try it (preview.mjs) and how to zip it.
```

## 1. What a pack is

A folder, zipped, with `manifest.json` at its top and the files of one web
page:

```
my-pack/
  manifest.json     what the pack is (section 3)
  index.html        the page; names silo-vis.js and the pack's scripts
  main.js           the drawing
  shader.frag       any other files: shaders, pictures, data (optional)
```

The server builds **one HTML document** from it: every `<script src>` and
stylesheet the page names is set into the page inline, and the other files
are carried inside the document as data. The television shows that document
in a sandboxed `<iframe>` and talks to it with messages: it sends the music,
sixty or thirty frames a second, and the pack draws. `silo-vis.js` is the
helper that speaks those messages; the server provides it, so the pack does
not carry it.

The smallest working page:

```html
<!doctype html>
<html><head><meta charset="utf-8"><script src="silo-vis.js"></script></head>
<body><canvas id="view"></canvas><script src="main.js"></script></body></html>
```

```js
SiloVis.on("track", function (track) { /* title, colours, cover */ });
SiloVis.onFrame(function (music) { /* draw: music.spectrum, music.bass, music.beat ... */ });
SiloVis.ready();
```

## 2. Hard rules

These are checked by the server on upload, or enforced by the browser. A pack
that breaks one is refused or does not run.

### The document

- The entry page **must have a `<head>` element**.
- Include the helper first: `<script src="silo-vis.js"></script>`.
- A script is set inline only when written **exactly** as an empty element
  with a **quoted** `src`: `<script src="main.js"></script>`. Anything
  between the tags, an unquoted `src=main.js`, or a self-closing
  `<script ... />` is left as it is, and then the browser refuses to load it.
  The file must be a `.js` file of the pack (paths like `js/a.js` are fine).
- Stylesheets likewise: `<link rel="stylesheet" href="style.css">`, a `.css`
  file of the pack. Inline `<style>` and inline `<script>` blocks in the page
  work as well.
- Scripts are **classic scripts**, run in the order the page names them,
  sharing the window. **No ES module `import`/`export` between files**, no
  `import()`, no bundler output that loads chunks. Share code through globals
  (`window.MyLib = ...`), or bundle everything into one classic script.
- Every other file (shaders, JSON, pictures, fonts) is reached **only through
  the helper**: `SiloVis.text("a.frag")`, `SiloVis.json("data.json")`,
  `SiloVis.bytes("a.png")`, `SiloVis.url("a.png")`. An `<img src="a.png">`,
  a CSS `url(a.png)` or `fetch("a.png")` loads nothing. The path is the
  file's path in the pack, as written in the zip (`shaders/a.frag`).
- In a script, the texts `</script` and `<!--` are rewritten as `<\/script`
  and `<\!--` when the document is built. That changes nothing inside an
  ordinary string or regular expression, but does inside `String.raw`.

### Files and limits

| Limit | Value |
|---|---|
| Zip | 8 MiB at most |
| Unpacked | 16 MiB at most, all files together |
| Document | 24 MiB at most, as served: other files than scripts and stylesheets are carried as base64, or as JSON text with each `<`, `>` and `&` as six bytes |
| Files | 200 at most |
| Path | 120 bytes at most; relative, forward slashes, no `..`, no `:`, no `\`, no leading `/` |
| Hidden files | refused: no segment may start with `.` (so no `.DS_Store`, no `.git`) |
| Names | two paths that differ only in letter case are refused |
| Text files | must be UTF-8 |

Allowed files, by extension (letter case of the extension does not matter):

| Kind | Extensions |
|---|---|
| Text | `.html` `.js` `.css` `.json` `.txt` `.md` `.glsl` `.vert` `.frag` `.wgsl` `.milk` |
| Binary | `.png` `.jpg` `.jpeg` `.webp` `.gif` `.woff2` |
| Without extension | `LICENSE`, `NOTICE`, `README` (as text) |

Anything else is refused: no `.svg`, no `.wasm`, no `.mp3`, no `.ts`, no
`.map`, no `package.json`-and-`node_modules` (`.json` is allowed but
`node_modules` blows the limits). WebAssembly is still possible: carry the
bytes as base64 in a `.txt` or `.js` file and compile them.

### The sandbox

The document runs in a frame of its own with this policy:

```
sandbox allow-scripts; default-src 'none';
script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:;
style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:;
font-src data:; connect-src 'none'; worker-src blob:; child-src blob:;
frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';
frame-ancestors 'self'
```

Tried in Chromium:

| Blocked | |
|---|---|
| Network | **None at all.** `fetch`, XHR, WebSocket, EventSource, beacons fail, even `fetch("data:...")`. No CDN, no web fonts, no remote pictures, no analytics. |
| Storage | `localStorage`, `sessionStorage`, `document.cookie`, IndexedDB **throw** a SecurityError: do not touch them (a pack keeps nothing between visits). |
| Windows | `window.open` returns null; `alert`, `confirm`, `prompt` do nothing; no forms, no navigating the page. |
| Input | The frame is inert: no keys, no mouse, no touch, no focus. A pack cannot be clicked. |
| Fonts by address | A font from a `blob:` address is refused (`font-src data:`). |
| Cross-origin isolation | No `SharedArrayBuffer`. |

| Allowed | How |
|---|---|
| Canvas 2D, WebGL2 | as usual |
| WebGPU | `navigator.gpu` works where the browser has it (the manifest must say `webgpu`) |
| `eval`, `new Function` | yes |
| WebAssembly | `WebAssembly.instantiate(bytes)` from bytes the pack carries or builds |
| Workers | `new Worker(SiloVis.url("worker.js"))` (a `.js` file the page does **not** name in a script element), or from a `Blob` of text; `OffscreenCanvas` and `transferControlToOffscreen` work |
| Pictures | `createImageBitmap(new Blob([SiloVis.bytes("a.png")]))`, or an `Image` whose `src` is `SiloVis.url("a.png")` |
| Fonts | `new FontFace("Name", SiloVis.bytes("f.woff2"))`, then `await face.load(); document.fonts.add(face)`; or a `data:` address. System fonts by name also work. |
| `requestAnimationFrame`, timers, `performance.now`, `crypto` | yes |

## 3. The manifest

`manifest.json`, at the root of the zip. **A field not in this table makes the
upload fail**, and so does a value outside its rule.

| Field | Required | Rule |
|---|---|---|
| `format` | yes | exactly `"silo-vis/1"` |
| `id` | yes | 2 to 40 characters: lower-case letters and digits, in groups joined by single hyphens (`^[a-z0-9]+(-[a-z0-9]+)*$`). Uploading the same id replaces the pack. Not the id of a pack that ships: `bars`, `ring`, `waveform`, `pulse`, `particles`, `particles-hd`, `aurora`, `fluid`, `flythrough`, `milkdrop`, `ferrofluid`, `spectral-range`, `pool`, `physarum`. |
| `name` | yes | 1 to 40 characters, shown to viewers |
| `version` | yes | three numbers: `1.0.0` (no leading zeros, no `v`, no suffix) |
| `author` | yes | 1 to 80 characters |
| `license` | yes | 1 to 64 characters, such as `MIT` |
| `description` | no | up to 280 characters |
| `entry` | no | the page: an `.html` file at the root, letters, digits, `.`, `_`, `-`. Default `index.html` |
| `needs` | yes | non-empty list, no repeats, of `"2d"`, `"webgl2"`, `"webgpu"`: what the pack draws with. A screen without one of them is not offered the pack. |
| `tier` | no | `"light"` (default): offered on every screen. `"full"`: only where the graphics card was measured to manage heavy styles. |
| `covers_view` | no | `true`: the pack paints the whole view. `false` (default): the page should be transparent, and Silo's collage of covers shows through it. |
| `frame_rate` | no | `60` (default) or `30`. 60 means every screen refresh, which may be more than 60. |
| `quality_levels` | no | 1 (default) to 4: how many levels of quality the pack can draw at, 0 the best (section 5). |
| `audio` | no | `{ "stereo": true }` or `{ "stereo": false }`; no other key. Stereo adds each channel's fine spectrum and samples to every frame. |
| `settings` | no | up to 16, below |

The texts (`name`, `author`, `license`, `description`, labels) must have no
leading or trailing space and no control characters (no newlines).

A setting is a value with a default that the pack is handed, and that a
viewer may change: on the television (a button in the ambient view's
corner) or on a phone that controls it. Values are kept for each screen, by
setting key. Silo checks every value against the manifest before the pack
sees it: a `number` within `min` and `max` and on its `step`s counted from
`min`, a `boolean` true or false, a `select` one of the options' values. A
pack always gets **every** key of its settings, the default where nothing
else was set. When a new version of the pack is uploaded, a value kept for
a key that is still there, of the same type, is kept (a number brought into
the new bounds); the others fall back to the default. So keep a key's
meaning across versions, and give a changed meaning a new key.

| Setting field | Rule |
|---|---|
| `key` | lower-case letter, then up to 31 letters, digits, `_` (`^[a-z][a-z0-9_]{0,31}$`); unique |
| `type` | `"number"`, `"boolean"` or `"select"` |
| `label` | 1 to 40 characters |
| `default` | a number for `number`, `true`/`false` for `boolean`, one option's `value` for `select` |
| `min`, `max` | `number` only, both required, `min` below `max`, `default` between them |
| `step` | `number` only, optional, above 0 |
| `options` | `select` only: 2 to 16 of `{ "value": "<key-like>", "label": "<text>" }`, values unique and shaped like a key |

A `boolean` setting has none of `min`, `max`, `step`, `options`; a `select`
none of `min`, `max`, `step`; a `number` no `options`.

```json
{
  "format": "silo-vis/1",
  "id": "my-pack",
  "name": "My pack",
  "version": "0.1.0",
  "author": "Your name",
  "license": "MIT",
  "description": "One line.",
  "needs": ["2d"],
  "tier": "light",
  "covers_view": true,
  "frame_rate": 60,
  "quality_levels": 1,
  "audio": { "stereo": false },
  "settings": [
    { "key": "count", "type": "number", "label": "Count", "default": 64, "min": 16, "max": 256, "step": 16 },
    { "key": "trails", "type": "boolean", "label": "Trails", "default": true },
    { "key": "shape", "type": "select", "label": "Shape", "default": "dots",
      "options": [{ "value": "dots", "label": "Dots" }, { "value": "lines", "label": "Lines" }] }
  ]
}
```

## 4. The protocol

The page loads `silo-vis.js`, which puts `SiloVis` on the window and says
hello to the television. Everything goes through it; do not use
`postMessage` yourself.

### What the pack is told

`SiloVis.on(name, listener)`. For `init`, `track`, `lyrics`, `size` and
(once `init` has come) `settings`, a
listener added after the message came is called at once with the newest,
so the order of a pack's code does not matter. `SiloVis.state` always holds
the newest of each: `init`, `track`, `lyrics`, `size`, `quality`,
`settings`, `tier`, `hidden`, `view` (`init`, `track`, `lyrics`, `size` and
`tier` are null until they come; `settings` is `{}`, `quality` 0, `hidden`
`[]`). `init` always comes before the first frame, so in `onFrame`
`state.size` and `state.settings` are set. Before `init` the canvas has the
browser's default size; there is nothing to draw yet.

| Event | When | What |
|---|---|---|
| `init` | once, first | `tier` (`"light"`/`"full"`), `quality` (level to start at), `size`, `reducedMotion` (boolean), `settings` (by key), `measuredFrameMs` (what a heavy test frame took on this card, ms, or null), `hiddenScenes` (keys), `view` (`{ lyrics }`), `audio { sampleRate, spectrumBins: 512, waveformSamples: 1024, stereoBins: 2048 or 0 }`, `pack { id, revision }` |
| `track` | after `init`, and when the track or its cover changes | `id`, `title`, `artist`, `album`, `duration` (seconds, 0 when unknown), `colors`, `cover` |
| `lyrics` | after each track | `synced` (boolean), `lines: [{ startMs, text }]`; `startMs` is null when not synced; no lines when the track has none |
| `size` | the view changed size | `{ width, height, dpr }`: CSS pixels and device pixels per CSS pixel |
| `quality` | frames came late (section 5) | the level to draw at from now on |
| `tier` | the screen's graphics tier changed | `"light"`/`"full"`; quality is back at 0 |
| `settings` | the viewer changed a setting | every value by key, as in `init` (a listener added after `init` is called at once) |
| `scene` | the viewer pressed Next scene or Hide scene | `"next"` or `"hide"` |
| `hidden` | the hidden scene keys changed | list of keys |
| `view` | the lyric line was put over the view or taken off | `{ lyrics: boolean }` |

- **`colors`**: the cover's colours as `[r, g, b]`, 0 to 255, most telling
  first, raised to show on black. Always **at least two**, at most four in
  practice; white and grey when the cover gives none.
- **`cover`**: an `ImageBitmap`, 1024 pixels at most on its longer side, or
  **null** (a track without a cover). Draw it with `drawImage` or upload it
  with `texImage2D`. Every `track` message carries a new bitmap, and it is
  the pack's: keep it while drawing it, `close()` it when the next `track`
  replaces it, or at once when only the colours are used.
  `SiloVis.state.track.cover` is the same object, unusable once closed.
- **`size`**: size canvases from it (`width * dpr`), not from the frame's own
  `devicePixelRatio`, which may differ. It can be 0 by 0 for a moment at the
  start: keep canvases at least 1 pixel.
- **`view.lyrics`** true: Silo draws the sung line over the lower middle of
  the view. Keep important things out of the lower third then.

### Each frame

`SiloVis.onFrame(function (music) { ... }, options)`. Called once per screen
refresh at most, with the newest frame; frames that arrive while the pack is
busy are dropped, not queued. The arrays are the pack's to keep.

| Field | Type | Meaning |
|---|---|---|
| `frame` | number | counts up from 1 |
| `time` | number | ms, the television's clock (not the pack's `performance.now`) |
| `dt` | number | seconds since the frame before: 1/60 on the first frame, never 0, at most 0.1 (also after a pause). **Move things by `dt`**, never by frame count: frame rates differ. |
| `position` | number | seconds into the track |
| `playing` | boolean | false in the second or so after a pause, while the picture comes to rest; then frames stop |
| `spectrum` | `Uint8Array(512)` | smoothed spectrum, 0 to 255 for -100 to -30 dB. Bin `n` is `n * sampleRate / 1024` Hz (about 47 Hz a bin at 48 kHz). The top 40 % is nearly empty in most music: use the lower 60 %. |
| `db` | `Float32Array(512)` | same bins, unsmoothed, in dB (negative; `-Infinity` in silence) |
| `waveform` | `Float32Array(1024)` | newest samples, -1 to 1 |
| `left`, `right` | `Float32Array(2048)` or null | each channel's spectrum in dB, four times finer (bin `n` is `n * sampleRate / 4096` Hz). Null unless `audio.stereo`. |
| `leftWave`, `rightWave` | `Float32Array(1024)` or null | each channel's newest samples. Null unless `audio.stereo`. |
| `bass` | 0 to 1 | the low end, up to 250 Hz. Stays near 0 in quiet music; reaches about 0.9 in loud music. |
| `mid` | 0 to 1 | 250 to 2000 Hz |
| `high` | 0 to 1 | 2000 to 8000 Hz |
| `beat` | boolean | a beat fell in this frame (a jump in the low end). At most one every 300 ms, so **up to three a second**. |

`options`:

- `finish: function () { gl.finish(); }` — **WebGL packs pass this.** When the
  television asks what a frame really costs, the helper calls it after the
  frame to wait for the graphics card.
- `cost: function () { return ms; }` — for WebGPU packs that cannot wait in
  the frame: what recent frames cost, in ms.
- The callback may **return `false`** when it drew nothing; nothing is
  reported for that frame. Do not do it for long: a pack that reports no
  frame for six seconds while frames come is given up.

### What the pack says

| Call | Meaning |
|---|---|
| `SiloVis.ready()` | The pack can draw. **No frames come before.** Call it once, after setup (it may be called before `init` has come). |
| `SiloVis.fail(reason)` | The pack cannot go on; Silo draws another style. Any uncaught error or rejected promise does the same automatically. |
| `SiloVis.scene(name, canNext, more)` | The pack has scenes (presets, modes). `name` (80 characters at most) is shown for four seconds when it changes; `canNext` (default true) offers a Next scene button; `more.key` (200 at most) with `more.canHide: true` offers Hide scene; `more.announce: false` keeps the name off the screen. `scene(null)` for none. |
| (automatic) | After each frame drawn, the helper reports it and its cost. |

Scenes, in short: on `"next"`, go to the next scene and call `scene()` with
it. On `"hide"`, Silo has already added the scene's key to the hidden list
(the `hidden` event comes first): go to the next scene not in
`SiloVis.state.hidden`. Skip hidden keys when choosing scenes yourself, and
leave at least one scene unhidden (`canHide: false` on the last).

### Lifecycle and timing

1. The frame loads; `silo-vis.js` says hello.
2. Silo sends `init`, then `track` (the cover may take a moment) and
   `lyrics`.
3. The pack calls `ready()`. Frames start.
4. Frames come while music plays and the page is visible: 60 a second (or
   the screen's own rate) with `frame_rate` 60, about 30 with 30. **None
   come while paused or hidden**: the last picture stays. Do not animate on
   your own `requestAnimationFrame` loop; draw in `onFrame`.
5. A new track: `track` and `lyrics` again; the frame is not reloaded.

The pack is **given up** for the rest of the visit, and another style drawn,
when:

| Case | |
|---|---|
| It has not called `ready()` 12 seconds after the frame was made | |
| It throws (anything uncaught, in a listener, the frame callback or elsewhere), or rejects a promise unhandled | the helper reports the error; nothing more of the pack is called |
| It calls `SiloVis.fail()` | |
| It reports no frame for 6 seconds while frames are sent | a busy loop, or returning `false` for too long |

The next visit tries the pack again.

## 5. A good pack

**Hold the frame rate.** Draw only in `onFrame`, keep each frame well under
16 ms (a measured frame of 12 ms or more counts as late), allocate nothing
per frame that you can keep. For a sense of scale: the light Bars style draws
48 rectangles 30 times a second, written for a television's small
processor; a light pack should be a few hundred simple shapes or one simple
shader, not thousands. Cap the canvas: 2D
canvases look the same at 1280 pixels wide, stretched by CSS; a WebGL canvas
at the screen's pixels times `dpr` (at most 2).

**Quality levels.** With `quality_levels` above 1, on screens of the full
tier, Silo watches the frames: when they come late for about four seconds it
asks for one measured frame (that is what `finish` is for), and if it cost
12 ms or more it sends `quality` with the next level. Level 0 is the best;
make each next level clearly cheaper (fewer pixels: scale 1, 0.7, 0.5 is
simple and works; fewer particles, fewer passes). Read
`SiloVis.state.quality` every frame, so `init` and `quality` both apply.
Past the last level, Silo gives the screen its light styles: a `full` pack is
then not drawn; a `light` pack goes on and is told `tier: "light"`. This
holds with `quality_levels` 1 too (the one level is the last). On a screen of
the light tier nothing is watched. Settings can change at any
moment: read `SiloVis.state.settings` in each frame, or rebuild what depends
on them in the `settings` event, and never assume the defaults.

**Lost WebGL context or WebGPU device.** Make it again once, on a new
canvas (a lost context does not come back to its canvas), and rebuild
everything on it; lost a second time, `SiloVis.fail(...)`. Example 2 shows
it.

**Reduced motion.** When `init.reducedMotion` is true, draw something
still or slow: no spinning, no zooming, no beat pulses. (Silo currently draws
its own still style for viewers who ask for reduced motion, but a pack
should not depend on that.)

**Cover and colours.** Use `track.colors` for colour, so the picture belongs
to the album. Expect `cover` to be null, and the colours to be white and a grey. Keep a
default palette for before the first `track`.

**light or full.** `light` if it runs well on a small television's
processor: a 2D canvas, or a simple shader. `full` for heavy shaders,
simulations, many passes: it is then only offered where the card was
measured to manage it. `measuredFrameMs` (the card's time for a heavy test
frame, null if unmeasured) can choose a starting size.

**Flash safety.** Viewers include people with photosensitive epilepsy. The
accessibility limit is **three flashes a second**; the Milkdrop presets
Silo ships were chosen to stay at one a second or fewer. A flash is a pair of opposing changes (brighter then
darker, or the reverse) of a tenth of full brightness or more, in the whole
picture or in any quarter of it. That is how Silo measured its presets: the
average brightness of the picture, whole and by quarter, frame by frame,
counting such pairs in each second, against real music. Since `beat` can
come three times a second and more, **do not flash the picture on beats**:
let beats move, grow, push or brighten small things, so few or small that
together they change the whole picture's brightness, and each quarter's, by
well under a tenth; let any brightness
change of the whole picture rise and fall over a third of a second or more;
no strobing, no white frames, no rapid inversion of colours.

**Transparent packs.** With `covers_view: false`, keep `html, body`
transparent (`background: transparent`) and draw only what you need; Silo's
collage of covers shows beneath.

## 6. Worked examples

Both are complete and were run as written.

### Example 1: Halo (2D canvas)

The cover in a circle, a ring of dots that follow the spectrum in the cover's
colours, a ring that swells on beats.

`manifest.json`

```json
{
  "format": "silo-vis/1",
  "id": "halo",
  "name": "Halo",
  "version": "1.0.0",
  "author": "Example",
  "license": "MIT",
  "description": "The cover in a ring of dots that follow the spectrum.",
  "needs": ["2d"],
  "tier": "light",
  "covers_view": true,
  "frame_rate": 30,
  "settings": [
    { "key": "dots", "type": "number", "label": "Dots", "default": 64, "min": 24, "max": 128, "step": 8 },
    { "key": "trails", "type": "boolean", "label": "Trails", "default": true }
  ]
}
```

`index.html`

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Halo</title>
<style>
  html, body { margin: 0; height: 100%; background: #000; overflow: hidden; }
  canvas { position: fixed; inset: 0; width: 100%; height: 100%; display: block; }
</style>
<script src="silo-vis.js"></script>
</head>
<body>
<canvas id="view"></canvas>
<script src="main.js"></script>
</body>
</html>
```

`main.js`

```js
(function () {
  "use strict";
  var canvas = document.getElementById("view");
  var g = canvas.getContext("2d");
  if (!g) { SiloVis.fail("no 2d canvas"); return; }
  var colors = [[255, 255, 255], [140, 170, 255]];
  var cover = null;
  var still = false;
  var swell = 0;
  var turn = 0;

  function fit(size) {
    // A 2D canvas wider than 1280 pixels costs more than it shows: let the browser stretch it.
    var scale = Math.min(size.dpr || 1, 1280 / Math.max(1, size.width));
    canvas.width = Math.max(1, Math.round(size.width * scale));
    canvas.height = Math.max(1, Math.round(size.height * scale));
  }
  function rgb(c, alpha) {
    return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + alpha + ")";
  }

  SiloVis.on("init", function (init) { still = init.reducedMotion; fit(init.size); });
  SiloVis.on("size", fit);
  SiloVis.on("track", function (track) {
    if (cover) cover.close();
    cover = track.cover;
    colors = track.colors;
  });

  SiloVis.onFrame(function (music) {
    var w = canvas.width, h = canvas.height, s = Math.min(w, h);
    var settings = SiloVis.state.settings;
    var dots = settings.dots || 64;
    // A beat swells the ring; it eases back over about half a second. Size, not brightness.
    swell = music.beat ? 1 : Math.max(0, swell - music.dt * 2);
    if (!still) turn += music.dt * (0.05 + 0.25 * music.mid);

    g.fillStyle = settings.trails === false ? "#000" : "rgba(0, 0, 0, 0.25)";
    g.fillRect(0, 0, w, h);

    var inner = s * 0.2;
    if (cover) {
      g.save();
      g.beginPath();
      g.arc(w / 2, h / 2, inner, 0, Math.PI * 2);
      g.clip();
      g.drawImage(cover, w / 2 - inner, h / 2 - inner, inner * 2, inner * 2);
      g.restore();
    }

    var ring = inner * (1.25 + 0.1 * music.bass + 0.06 * swell);
    var bins = music.spectrum.length * 0.6;
    for (var i = 0; i < dots; i++) {
      // Mirrored: the low end at the top, the highs at the bottom, on both sides.
      var half = i < dots / 2 ? i / (dots / 2) : (dots - i) / (dots / 2);
      var level = music.spectrum[Math.floor(half * (bins - 1))] / 255;
      var angle = (i / dots) * Math.PI * 2 - Math.PI / 2 + turn;
      var r = ring + level * level * s * 0.18;
      g.fillStyle = rgb(colors[i % colors.length], 0.35 + 0.65 * level);
      g.beginPath();
      g.arc(w / 2 + Math.cos(angle) * r, h / 2 + Math.sin(angle) * r, s * (0.004 + 0.01 * level), 0, Math.PI * 2);
      g.fill();
    }
  });

  SiloVis.ready();
})();
```

### Example 2: Ripple (WebGL2 shader)

Rings of light in the cover's colours, carried outwards by the low end, with
the spectrum round them; three quality levels; a lost context made again
once. The shader is a file of its own, read with `SiloVis.text`.

`manifest.json`

```json
{
  "format": "silo-vis/1",
  "id": "ripple",
  "name": "Ripple",
  "version": "1.0.0",
  "author": "Example",
  "license": "MIT",
  "description": "Rings of light in the cover's colours, pushed out by the low end.",
  "needs": ["webgl2"],
  "tier": "light",
  "covers_view": true,
  "frame_rate": 60,
  "quality_levels": 3
}
```

`index.html`: the same as Halo's, with the title `Ripple`.

`ripple.frag`

```glsl
#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime, uBass, uPush;
uniform sampler2D uSpectrum;
uniform vec3 uColor0, uColor1;
out vec4 outColor;

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  float r = length(p);
  float a = atan(p.y, p.x);
  // The spectrum round the circle, mirrored: lows at the sides, highs top and bottom.
  float level = texture(uSpectrum, vec2(0.02 + 0.55 * abs(sin(a)), 0.5)).r;
  float wave = sin(r * 26.0 - uTime * 2.0 - uPush * 1.2 + level * 3.0);
  float ring = smoothstep(0.7, 1.0, wave) * (0.2 + 0.8 * level);
  vec3 color = mix(uColor0, uColor1, 0.5 + 0.5 * sin(a * 2.0 + uTime * 0.3)) * ring;
  color += uColor0 * 0.2 * uBass * exp(-r * 5.0);
  color *= smoothstep(1.1, 0.15, r);
  outColor = vec4(color, 1.0);
}
```

`main.js`

```js
(function () {
  "use strict";
  // How much of the screen's pixels each quality level draws; the television asks for the next when frames come late.
  var SCALES = [1, 0.7, 0.5];
  var VERTEX = "#version 300 es\n" +
    "void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }";
  var FRAGMENT = SiloVis.text("ripple.frag");

  var canvas = document.getElementById("view");
  var gl, program, uniforms, spectrum;
  var lost = 0;
  var color0 = [1, 0.3, 0.6], color1 = [0.25, 0.7, 1];
  var time = 0, push = 0, still = false;

  function compile(type, source) {
    var shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error("shader: " + gl.getShaderInfoLog(shader));
    return shader;
  }
  // Makes the context and everything on it; throws when it cannot.
  function build() {
    gl = canvas.getContext("webgl2", { antialias: false, alpha: false, depth: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("WebGL2 is not available");
    program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("link: " + gl.getProgramInfoLog(program));
    gl.useProgram(program);
    uniforms = {};
    ["uRes", "uTime", "uBass", "uPush", "uSpectrum", "uColor0", "uColor1"].forEach(function (name) {
      uniforms[name] = gl.getUniformLocation(program, name);
    });
    spectrum = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, spectrum);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.uniform1i(uniforms.uSpectrum, 0);
  }
  // A lost context is made again once, on a new canvas; lost twice, the pack gives up.
  function watchLoss() {
    canvas.addEventListener("webglcontextlost", function (event) {
      event.preventDefault();
      if (++lost > 1) { SiloVis.fail("WebGL context lost twice"); return; }
      var fresh = document.createElement("canvas");
      fresh.id = "view";
      canvas.replaceWith(fresh);
      canvas = fresh;
      try { build(); watchLoss(); } catch (error) { SiloVis.fail(error); }
    });
  }
  function fit() {
    var size = SiloVis.state.size || { width: innerWidth, height: innerHeight, dpr: 1 };
    var scale = SCALES[Math.min(SCALES.length - 1, SiloVis.state.quality)] * Math.min(size.dpr || 1, 2);
    var w = Math.max(16, Math.round(size.width * scale)), h = Math.max(16, Math.round(size.height * scale));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }

  try { build(); watchLoss(); } catch (error) { SiloVis.fail(error); return; }

  SiloVis.on("init", function (init) { still = init.reducedMotion; });
  SiloVis.on("track", function (track) {
    color0 = track.colors[0].map(function (v) { return v / 255; });
    color1 = track.colors[1].map(function (v) { return v / 255; });
    if (track.cover) track.cover.close(); // not drawn here
  });

  SiloVis.onFrame(function (music) {
    fit();
    var speed = still ? 0.15 : 0.6 + music.bass;
    time += music.dt * speed;
    push = music.beat && !still ? 1 : Math.max(0, push - music.dt * 2.5);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.bindTexture(gl.TEXTURE_2D, spectrum);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, music.spectrum.length, 1, 0, gl.RED, gl.UNSIGNED_BYTE, music.spectrum);
    gl.uniform2f(uniforms.uRes, canvas.width, canvas.height);
    gl.uniform1f(uniforms.uTime, time);
    gl.uniform1f(uniforms.uBass, music.bass);
    gl.uniform1f(uniforms.uPush, push);
    gl.uniform3fv(uniforms.uColor0, color0);
    gl.uniform3fv(uniforms.uColor1, color1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }, { finish: function () { gl.finish(); } });

  SiloVis.ready();
})();
```

## 7. Testing, packing, uploading

**Preview.** The author's kit, the folder `internal/visualizerpacks/sdk/`
of Silo's source code (copy that folder; it needs nothing else), has
`preview.mjs`, which plays music to a pack in the same sandbox,
built the same way as the server builds it, without a Silo server. Node 20
or later, nothing to install:

```sh
node path/to/sdk/preview.mjs my-pack --music ~/Music [--port 8770] [--tier light|full]
```

Open the address it prints, choose a track (a `cover.jpg` beside the track
is sent as its cover), edit, reload. `q` steps the quality level, `n` sends
"next scene", `h` hides the scene shown (as Hide scene does). The manifest's
settings have controls at the bottom, which send `settings` as they change,
with values checked as Silo checks them. The line at the bottom shows frames a second, or why the pack
failed; the browser's console (in the frame's context) shows errors. It
refuses a page the server would refuse for its scripts, stylesheets, file
kinds and `<head>`; it does **not** check the manifest's fields or the limits:
check those against section 3. It sends no lyrics, does not watch the frame
rate, and has a simpler beat detector than Silo's.

**Zip.** The contents of the folder, `manifest.json` at the top (not inside a
folder), without hidden files:

```sh
cd my-pack && zip -r -X ../my-pack.zip . -x '.*' -x '*/.*'
```

**Upload.** Settings, Playback, Visualizer packs (administrators only). A
refusal names the file or manifest field and what is wrong. The pack then
appears, by its `name`, as a style of the television's Style button. A pack
is readable by anyone who can reach the server: put no secrets in it.

### Checklist

- [ ] `manifest.json` at the zip's root; only the fields of section 3;
      `format` `"silo-vis/1"`; `id`, `version`, texts as the rules say;
      `needs` matches what the code uses.
- [ ] Every file's extension is allowed; no hidden files; under 200 files,
      8 MiB zipped.
- [ ] The page has `<head>`, `<script src="silo-vis.js"></script>` first, and
      every script as `<script src="file.js"></script>` with quotes and
      nothing between the tags.
- [ ] No `import`/`export`, no `fetch`/XHR/WebSocket, no CDN, no
      `localStorage`/cookies/IndexedDB, no `<img src="file">` or CSS
      `url(file)`: other files through `SiloVis.text/json/bytes/url`.
- [ ] Drawing happens in `SiloVis.onFrame`, moved by `music.dt`;
      `SiloVis.ready()` is called once setup is done.
- [ ] Canvases are sized from `size` (`init` and `size` events) and never
      0 by 0.
- [ ] Works before the first `track`, with `cover` null, and with two grey
      colours; old covers are `close()`d.
- [ ] WebGL: `finish: () => gl.finish()`; a lost context is made again once,
      then `SiloVis.fail`. With `quality_levels` > 1, each level is cheaper
      and `SiloVis.state.quality` is read every frame.
- [ ] `init.reducedMotion` gives a still or slow picture.
- [ ] Every setting takes effect while the pack runs (read from
      `SiloVis.state.settings` each frame, or on the `settings` event), and
      each value between `min` and `max` looks right.
- [ ] No flashes: no brightness change of a tenth or more of the whole
      picture or a quarter of it that goes and comes back faster than three
      times a second; beats move things rather than flash them.
- [ ] With `covers_view: false`, the page is transparent.
- [ ] Tried in `preview.mjs` with a quiet and a loud track: it draws, it
      follows the music, the console shows no errors.
