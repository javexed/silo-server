# Music visualizer packs

Design for the visualizer of the music television
([music-tv.md](music-tv.md)) as a set of plugins. A **pack** is a small web
page that draws to the music. The server ships two (Bars and Ferrofluid),
an administrator uploads more, and the television draws every one of them
the same way: in a sandboxed frame that is told of the music in messages.

The styles that are still part of the app (Ring, Waveform, Pulse, Particles,
Aurora, Fluid, Particles HD, Flythrough, Lyric video, the Milkdrop styles)
are drawn as before. They move to packs one by one; nothing else of the
television changes when one does.

This is not Silo's native plugin system (`docs/architecture/plugins.md`),
which runs server-side processes. A pack runs only in a browser.

| Part | Where |
|---|---|
| Format, checks, document, library | `internal/visualizerpacks/` |
| The two packs that ship | `internal/visualizerpacks/builtin/{bars,ferrofluid}/` |
| Routes | `internal/apiv2/music_visualizer_packs.go` |
| Table | `music_visualizer_packs` (migration `20261206160000`) |
| The television's host | `web/src/pages/musicApp/tv/TvPack.tsx`, `packHost.ts` |
| What the app knows of packs | `web/src/lib/music/visualizerPacks.ts` |
| Administration | Settings, Playback (`VisualizerPacksGroup.tsx`) |
| Author's kit | `internal/visualizerpacks/sdk/` |

## The pack

A zip with `manifest.json` at its top and the files of a web page:

```json
{
  "format": "silo-vis/1",
  "id": "ferrofluid",
  "name": "Ferrofluid",
  "version": "1.0.0",
  "author": "Silo",
  "license": "AGPL-3.0-only",
  "description": "A dish of magnetic liquid under the cover.",
  "entry": "index.html",
  "needs": ["webgl2"],
  "tier": "full",
  "covers_view": true,
  "frame_rate": 60,
  "quality_levels": 3,
  "audio": { "stereo": true },
  "settings": []
}
```

| Field | Rule |
|---|---|
| `format` | `silo-vis/1`. Another value is refused: a later format is not half understood. |
| `id` | `^[a-z0-9]+(-[a-z0-9]+)*$`, 2 to 40 characters. The pack's identity: uploading the same id replaces it. The ids of the packs that ship are reserved. |
| `name`, `version`, `author`, `license` | Required text. `name` is shown as it is, in the pack's own language. |
| `description` | Optional. |
| `entry` | An `.html` file at the top of the pack; `index.html` when left out. |
| `needs` | One or more of `2d`, `webgl2`, `webgpu`: what the pack draws with. A screen without one is not offered the pack. |
| `tier` | `light` (everywhere) or `full` (only where the graphics card was measured to manage the heavy styles, [music-tv.md](music-tv.md)). |
| `covers_view` | Whether the pack paints the whole view. Where not, its page is transparent and the collage of covers shows under it. |
| `frame_rate` | 60 or 30. |
| `quality_levels` | 1 to 4: how many levels of quality the pack can draw at, best first. |
| `audio.stereo` | Asks for each channel's fine spectrum in every frame. |
| `settings` | Up to 16 values with defaults (`number`, `boolean`, `select`). Version 1 hands the pack the defaults; there is no place to change them yet. |

Unknown fields are refused.

Limits: 8 MiB zipped, 16 MiB unpacked, 200 files, paths of 120 characters.
Files: `.html .js .css .json .txt .md .glsl .vert .frag .wgsl .milk .png .jpg
.jpeg .webp .gif .woff2`, and `LICENSE`, `NOTICE`, `README`. Text files must
be UTF-8. Refused: a path that leaves the pack (`..`, absolute, a backslash,
a colon), hidden files, symbolic links, two names that differ only in case,
any other kind of file (so no `.svg` and no `.wasm` file in version 1; a pack
may still compile WebAssembly from bytes it carries as base64 or builds),
and a zip that unpacks to more than it says.

## Security

A pack is code written by somebody else that runs in the browser of everyone
who watches the television page. Three things must hold:

1. A pack cannot act as the user: no token, no cookie, no API call.
2. A pack cannot be turned against the main app by something else that is
   already inside it.
3. A pack cannot send what it is told (what plays, the cover) anywhere.

### The app it must not weaken

The web app keeps its bearer token in `localStorage` and is served with
`script-src 'self' 'wasm-unsafe-eval'` (`frontendContentSecurityPolicy`,
`internal/server/frontend.go`). The comment there is the threat model this
design starts from: the EPUB reader renders a book's markup in the app's own
origin, so a hostile book can place `<script src="…">` with any address **of
this origin**. That is harmless only because no route of this origin answers
with bytes a user supplied *as a script*: API responses carry
`X-Content-Type-Options: nosniff` (`internal/httpstream/nosniff.go`) and
none has a script type.

A pack is exactly "bytes a user supplied that are a script". Served the
plain way, at `/…/packs/{id}/main.js` as `text/javascript`, it would be the
missing piece: upload a pack, open a book that names its address, and the
pack's code runs in the app's origin with the reader's token. The same holds
for a stylesheet (`style-src 'self'`), a worker, or a page of this origin
that is not sandboxed.

### One document, one route

So a pack's files are never served one by one. There is **one** route that
answers with a pack:

```
GET /api/v2/catalog/music-visualizer-packs/{pack_id}/frame
```

and it answers with one HTML document (`(*Pack).Document`, `document.go`):
the entry page with every script and stylesheet it names set into it inline,
and the pack's remaining files carried in a
`<script type="application/json" id="silo-vis-files">` data element. The
response is always

```
Content-Type: text/html; charset=utf-8
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Content-Security-Policy: sandbox allow-scripts; default-src 'none';
    script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:;
    style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:;
    font-src data:; connect-src 'none'; worker-src blob:; child-src blob:;
    frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';
    frame-ancestors 'self'
```

What that gives:

- **Named as a script, a stylesheet or a worker by the main origin, it does
  not load.** It is `text/html` with `nosniff`. This is the case the app's
  own policy leaves to routes, and the reason for the single document.
- **Opened as a document, it is never this origin.** The `sandbox` directive
  in the *response* puts the document in an opaque origin wherever it is
  loaded: in the television's frame, in a frame a hostile book makes, or in
  a tab opened on its address. It has no `localStorage`, no cookies, no
  IndexedDB, no service worker, and cannot read the page that frames it. The
  frame element's own `sandbox="allow-scripts"` attribute says the same; the
  header is what holds when the element is not ours.
- **It has no network.** `default-src 'none'` and `connect-src 'none'`:
  no fetch, XHR, WebSocket, EventSource or beacon, no images, scripts,
  styles, fonts or media by address. Everything a pack is made of is in the
  document. Without `allow-top-navigation`, `allow-popups` and `allow-forms`
  it cannot take the page elsewhere, open a window or submit a form.
- **Only this server's pages frame it** (`frame-ancestors 'self'`).

Problem responses of the route (404, 503) carry `default-src 'none'; sandbox`
as well. The route is public (`ClassPublic`): a frame's request carries no
bearer token, and a pack is code for browsers, as the web client's files
are. What an administrator uploads is therefore readable by anyone who can
reach the server; a pack must not contain secrets.

The main app's policy is unchanged. Its `frame-src 'self'` already allowed
the frame.

### Compiling code at run time

`'unsafe-eval'` and `'wasm-unsafe-eval'` are allowed **in the pack's
document only**. Packs worth having need it: Milkdrop presets are compiled
from text to JavaScript, shader languages are translated, WebAssembly is
instantiated from bytes. Inside the sandbox, `eval` reaches nothing the
pack's own inline scripts do not already reach; the dangerous property of
`eval`, turning data into code in a privileged origin, has no privileged
origin here. The main app does not gain it.

### The messages

The television and a pack talk with `postMessage` only.

- The host listens to `message` events and takes one only when
  `event.source` is its own frame's window and the data has the protocol's
  name and a known shape (`readPackMessage`, `packHost.ts`). Numbers are
  checked and clamped, text is cut to a length. Nothing a pack sends is
  evaluated, set as markup, or used as an address; a scene's name is
  rendered as text.
- The host posts with target origin `*`, because an opaque origin cannot be
  named. What it posts is what the user of this browser already sees: the
  spectrum, the track's title, artist and album, the cover as a bitmap and
  its colours, lyrics, sizes. No token, no ids beyond the track's, no
  addresses. If the frame's document were replaced, the replacement would be
  another sandboxed pack document or nothing (see below).
- The frame is `inert` and takes no focus: keys and the remote stay with the
  television.

### What is left

- **WebRTC.** `connect-src` does not govern a peer connection's ICE
  traffic, and no browser ships the CSP `webrtc` directive (Chromium logs it
  as unknown, which is why the policy does not carry it). The stage's check
  measures this: a pack that makes an `RTCPeerConnection` naming its own
  STUN server gets packets out. A hostile pack can therefore leak what it is
  told (what plays) to a server it names, and learn the browser's address.
  It still cannot touch the account. This is why uploading is an
  administrator's act, and why a pack should be read before it is installed,
  like any software. Closing it needs the browser: a `webrtc 'block'`
  directive when one ships, to be added then.
- **Navigating itself.** A sandboxed frame may navigate itself. The main
  app's `frame-src 'self' blob: https://www.youtube-nocookie.com` bounds
  where: a pack can make its frame request an address of this server (a GET
  without credentials of the user, since the opaque origin has no token) or
  the embed host. It cannot reach a server of its choosing this way.
- **Time.** A pack that loops forever can hang the page where the browser
  runs the frame in the page's process. The host gives a pack up when it
  stays silent, but cannot interrupt a busy script.
- **Side channels** a browser leaves open to any script (timing, DNS
  prefetch hints) are open to a pack.

### Upload

`ReadArchive` (`archive.go`) checks a zip whole before anything is stored:
the limits and file kinds above, every path, the manifest field by field,
and that the document builds. The zip is stored as uploaded, and checked
again each time a document is built from it, so what is served is only ever
what the current rules let through. Text is escaped where it is set into the
document: `</script` and `<!--` in a script, `</style` in a stylesheet, and
`<`, `>`, `&` in the data element, so no file can end its element and start
another.

## The protocol: `silo-vis/1`

Every message is an object with `silo: "silo-vis/1"` and a `type`. The
shapes are in `sdk/silo-vis.d.ts`; `sdk/silo-vis.js` is a helper that speaks
it (a pack that names `silo-vis.js` in a script element without carrying the
file gets the server's copy).

Pack to television:

| `type` | When | Fields |
|---|---|---|
| `hello` | the helper has loaded | none |
| `ready` | the pack can draw | none |
| `drawn` | after each frame it drew | `frame`, `cost` (ms), `measured` |
| `error` | it cannot go on | `message` |
| `scene` | it shows a scene of its own | `name` or null, `canNext` |

Television to pack:

| `type` | When | Fields |
|---|---|---|
| `init` | in answer to `hello` | `protocol`, `pack {id, revision}`, `tier`, `quality`, `size {width, height, dpr}`, `reducedMotion`, `settings`, `audio {sampleRate, spectrumBins, waveformSamples, stereoBins}` |
| `track` | after `init`, and when the track or its cover changes | `id`, `title`, `artist`, `album`, `duration`, `colors` (`[r, g, b]` each), `cover` (an `ImageBitmap` of at most 1024 pixels a side, transferred, or null) |
| `lyrics` | after each `track` | `synced`, `lines [{startMs, text}]`; no lines for a track without lyrics |
| `frame` | every frame while music plays and the page shows, 60 or 30 a second | `frame`, `time`, `dt`, `position`, `playing`, `spectrum` (`Uint8Array`, 512), `db` (`Float32Array`, 512, unsmoothed), `waveform` (`Float32Array`, 1024), `left`, `right` (`Float32Array`, 2048 each, or null), `bass`, `mid`, `high` (0 to 1), `beat` |
| `size` | the view changed size | as in `init` |
| `quality` | the watch stepped the pack down | `level` |
| `settings` | reserved for when settings can be changed | `values` |
| `scene` | the viewer asked for the next scene | `action: "next"` |
| `measure` | the watch wants the next frame's real cost | none |

A frame's arrays are made for that frame and transferred, not copied. The
television does the listening (`visualizerTap.ts`, one tap for every style)
and the pack does the looking: `bass`, `mid`, `high` and `beat` are the
app's own, for packs that want no analysis of their own, and the spectra are
there for packs that do. Ferrofluid tells kicks, snares and hats apart from
the two channels' fine spectra, as its prototype did from analysers of its
own; that is what `audio.stereo` is for.

Additions that an older side can ignore (a new field, a new message type)
stay within `silo-vis/1`. Anything else is `silo-vis/2`, and a manifest
names the format it was written for.

## The television

`TvPack.tsx` is the one host for every pack. `TvVisualizer` hands it any
style that is a pack's.

- **Styles.** A pack that was never part of the app is the style
  `pack:<id>`, listed after the app's own in the Style button's round. Bars,
  which was part of the app, keeps the style name `bars`, so kept settings
  and older remotes mean the same thing; the app knows that much of it
  before the server's list has come, and a television that opens on Bars
  draws at once. A kept `pack:` style waits for the list (asked for when the
  television page opens, then every fifteen minutes).
- **Offered** where the screen has what the manifest's `needs` and `tier`
  ask (`packOffered`).
- **Named** by the pack's `name`. A screen reports it to remotes
  (`visualizer_style_name`), which need not know the pack.
- **Scenes.** A pack that says it has scenes gets the television's Next
  scene button and the remote's (`pack_scene` in the report, the command
  `pack_scene_next`), and its scene's name is shown for a few seconds.
- **The collage** of covers is drawn under a pack unless it `covers_view`.

### When a pack does not keep up, or fails

The same watch as for the app's full styles (`frameWatchdog`,
`graphicsTier.ts`), on the frames the pack says it drew. A frame drawn in
another document cannot be timed from here, so when frames have come late
for a few seconds the host sends `measure`: the helper times the next frame
with the pack's `finish` (a WebGL pack passes `gl.finish`), and that answer
decides. A frame that did cost too much steps the pack to its next quality
level; past the last, a full-tier pack is given up the way a full style is
(`giveUpFullGraphics`: the browser's record is lowered to light), and a
light one is given up for the page.

A pack is also given up for the page when it posts `error` (the helper does
for any uncaught error or rejection, and Ferrofluid for a lost context),
when it has not said `ready` twelve seconds after its frame was made, and
when it answers no frame for six seconds while frames are sent. Given up,
its style leaves the Style button's round and the view draws what it draws
for any style that cannot be had: Aurora for a full-tier pack, else the
first style. The kept choice stays, so the next visit tries again.

## The server

| Route | Who | |
|---|---|---|
| `GET /api/v2/catalog/music-visualizer-packs` | a profile | The packs a television may draw. |
| `GET`, `HEAD …/music-visualizer-packs/{pack_id}/frame` | public | The pack's document; `ETag`, `no-cache`. |
| `GET /api/v2/admin/music-visualizer-packs` | admin | Every pack, with `uploads_available` and `max_upload_bytes`. |
| `POST /api/v2/admin/music-visualizer-packs` | admin | Upload (multipart, field `file`). `201`. Replaces the pack of the same id, which stays enabled or disabled as it was. |
| `PATCH …/admin/music-visualizer-packs/{pack_id}` | admin | `{ "enabled": bool }`. |
| `DELETE …/admin/music-visualizer-packs/{pack_id}` | admin | `204`. |

Refusals: `422 validation_failed` at `body.file` naming the file and what is
wrong with it; `413` over 8 MiB; `409` for a built-in pack or a full library
(64 uploaded packs), and `409 capability_not_configured` without asset storage.

An uploaded pack is a row of `music_visualizer_packs` (id, the zip's
SHA-256, the checked manifest, size, enabled) and its zip in the assets
store at `visualizer-packs/<sha256>.zip`
([blob-storage.md](blob-storage.md)); backups carry both
([backups.md](backups.md)). A restore keeps a pack turned off since the
backup off, and brings one removed since back off (`stricterFlags`), as it
does for plugins. Documents are built on first use and kept in
memory. The packs that ship are embedded in the binary (`builtin/`) and have
no row; they cannot be disabled or removed, and they are served by the same
route, in the same sandbox, as any other.

## For authors

`internal/visualizerpacks/sdk/`: `README.md`, a template pack, the helper
and its types, and `preview.mjs`, which plays music to a pack in the same
sandbox without a server. The preview builds the document with
`assemble.mjs`; a Go test and a web test hold it and the server to the same
bytes (`sdk/testdata/*.frame.html`).

## Where this departs from the first sketch, and why

- **No per-file serving route.** The sketch had a route serving the pack's
  files to its frame under a strict policy. Any such route serves an
  uploaded `.js` as a script at an address of the main origin, which is the
  one thing the main policy's threat model forbids. One inlined document
  keeps the sandbox and removes that address. The cost: no ES module
  imports between a pack's files (scripts are classic and inline; bundle
  for more), and assets come through the helper instead of by address.
- **Zips in the assets blob store, not a directory.** It is where the server
  keeps uploaded bytes, on disk or S3, and what backups already carry.
- **The raw spectra are in the frame**, each channel's when asked. Without
  them Ferrofluid could not have kept the look of its prototype, which
  analysed the sound itself.
- **Frame cost is measured on request**, not reported with every frame: a
  `gl.finish()` every frame would cost every pack frames to prove it has
  them.

## Not in version 1

- Changing a pack's settings (the manifest declares them; defaults are sent).
- Packs for anything but the television's ambient view.
- A pack catalogue, signatures, or automatic updates.
- Moving the remaining styles to packs.
