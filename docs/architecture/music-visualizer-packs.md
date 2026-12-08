# Music visualizer packs

Design for the visualizer of the music television
([music-tv.md](music-tv.md)) as a set of plugins. A **pack** is a small web
page that draws to the music. The server ships fourteen, one for each of the
television's own styles and Ferrofluid; an administrator uploads more, and
the television draws every one of them the same way: in a sandboxed frame
that is told of the music in messages. No style is drawn by the app itself.

This is not Silo's native plugin system (`docs/architecture/plugins.md`),
which runs server-side processes. A pack runs only in a browser.

| Part | Where |
|---|---|
| Format, checks, document, library | `internal/visualizerpacks/` |
| The packs that ship | `internal/visualizerpacks/builtin/` (built: see [The packs that ship](#the-packs-that-ship)) |
| Their sources | `web/src/visualizerPacks/` |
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
| `settings` | Up to 16 values with defaults (`number`, `boolean`, `select`), which a viewer sets on each screen ([Settings](#settings)). |

Unknown fields are refused.

Limits: 8 MiB zipped, 16 MiB unpacked, 200 files, paths of 120 characters,
and a document of 24 MiB (`MaxDocumentBytes`). The document carries a file's
text in a JSON string, where each `<`, `>` and `&` takes six bytes, so a pack
within the other limits can still build to more; it is refused at upload.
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
| `scene` | it shows a scene of its own | `name` or null, `canNext`; `key`, `canHide` for one that can be hidden; `announce: false` to leave its name off the screen |

Television to pack:

| `type` | When | Fields |
|---|---|---|
| `init` | in answer to `hello` | `protocol`, `pack {id, revision}`, `tier`, `quality`, `size {width, height, dpr}`, `reducedMotion`, `settings`, `measuredFrameMs`, `hiddenScenes`, `view {lyrics}`, `audio {sampleRate, spectrumBins, waveformSamples, stereoBins}` |
| `track` | after `init`, and when the track or its cover changes | `id`, `title`, `artist`, `album`, `duration`, `colors` (`[r, g, b]` each), `cover` (an `ImageBitmap` of at most 1024 pixels a side, transferred, or null) |
| `lyrics` | after each `track` | `synced`, `lines [{startMs, text}]`; no lines for a track without lyrics |
| `frame` | every frame while music plays and the page shows, 60 or 30 a second | `frame`, `time`, `dt`, `position`, `playing`, `spectrum` (`Uint8Array`, 512), `db` (`Float32Array`, 512, unsmoothed), `waveform` (`Float32Array`, 1024), `left`, `right` (`Float32Array`, 2048 each, or null), `leftWave`, `rightWave` (`Float32Array`, 1024 each, or null), `bass`, `mid`, `high` (0 to 1), `beat` |
| `size` | the view changed size | as in `init` |
| `quality` | the watch stepped the pack down | `level` |
| `settings` | a setting was changed on the screen or from a remote, or the style changed to another of the same pack | `values` (every key, as in `init`) |
| `tier` | the screen's graphics tier changed | `tier` |
| `hidden` | the pack's hidden scenes changed | `keys` |
| `view` | the sung line was set over the view or taken off | `lyrics` |
| `scene` | the viewer asked for the next scene, or hid this one | `action: "next"` or `"hide"` |
| `measure` | the watch wants the next frame's real cost | none |

A frame's arrays are made for that frame and transferred, not copied. The
television does the listening (`visualizerTap.ts`, one tap for every style)
and the pack does the looking: `bass`, `mid`, `high` and `beat` are the
app's own, for packs that want no analysis of their own, and the spectra are
there for packs that do. Ferrofluid tells kicks, snares and hats apart from
the two channels' fine spectra, as its prototype did from analysers of its
own; that is what `audio.stereo` is for.

The protocol grew when the app's own styles became packs; each addition is
one an older pack ignores:

| Addition | For |
|---|---|
| `init.measuredFrameMs` | The television's measure of the card (the p95 of its off-screen fluid, ms) or null: Particles HD starts with half a million dots or a million by it. |
| `init.hiddenScenes`, message `hidden {keys}` | The keys of the pack's scenes hidden on this screen. |
| `init.view`, message `view {lyrics}` | Whether the sung line is set over the view's lower middle: Ring and Pulse move the cover up for it. |
| message `tier {tier}` | The screen's graphics tier changed; quality starts again at 0. Milkdrop draws at other sizes on each. |
| `frame.leftWave`, `frame.rightWave` | Each channel's newest 1024 samples, with `audio.stereo`: what Milkdrop's stereo waves are drawn from. |
| `scene.key`, `scene.canHide`, `scene.announce` | A scene that can be hidden on the screen, and whether its name is shown when it changes. |
| `scene {action: "hide"}` | The viewer hid the scene; the television has kept its key and sent `hidden` first. |
| helper: `onFrame` returning `false`, option `cost` | A frame in which nothing was drawn posts nothing; a WebGPU pack that cannot wait for its card in the frame reports its own recent cost. |
| message `settings` when a viewer changes one; helper: an `on("settings")` added after `init` is called at once | Settings set by hand ([Settings](#settings)). |

Additions that an older side can ignore (a new field, a new message type)
stay within `silo-vis/1`. Anything else is `silo-vis/2`, and a manifest
names the format it was written for.

## The television

`TvPack.tsx` is the one host, and every style is a pack. `TvVisualizer`
hands it the style chosen, or under reduced motion Pulse and glow with
`reducedMotion` set (the still cover whose glow follows slowly, as before).

- **Styles.** The television's own styles keep their names, so kept
  settings and remotes mean the same thing. Each is a pack and, for some,
  values of its settings (`STYLE_PACKS`, `visualizerPacks.ts`):

  | Style | Pack | Settings |
  |---|---|---|
  | `bars`, `ring`, `waveform`, `pulse`, `particles`, `aurora`, `fluid`, `flythrough`, `pool`, `physarum` | the same id | |
  | `particles_hd` | `particles-hd` | |
  | `spectral_range` | `spectral-range` | |
  | `lyric_video` | `aurora` | `held: true` (the picture at 62 %) |
  | `milkdrop_calm`, `milkdrop` | `milkdrop` | `set: "calm"`, `"wild"` |

  Two styles of one pack are one frame: going from one to the other sends
  `settings`, and Milkdrop blends to the other set as it did. The app knows
  the manifests of the packs that ship before the server's list has come,
  so a television that opens on one draws at once. A pack that was never
  part of the app is the style `pack:<id>`, listed after the app's own in
  the Style button's round; a kept `pack:` style waits for the list (asked
  for when the television page opens, then every fifteen minutes).
- **Offered** where the screen has what the manifest's `needs` and `tier`
  ask (`packOffered`): Milkdrop with WebGL 2, Fluid, Flythrough, Spectral
  Range and Pool on the full tier, Particles HD and Physarum there with
  WebGPU.
- **Named** by the pack's `name` for an uploaded pack. A screen reports it
  to remotes (`visualizer_style_name`), which need not know the pack.
- **Scenes.** A pack that says it has scenes gets the television's Next
  scene button. One that gives its scenes keys gets Hide scene, which keeps
  its place while `canHide` is false, and a button to show the hidden ones
  again. The keys are kept in the television's settings (`hiddenScenes`):
  a pack that ships keeps them bare, so Milkdrop's `milkdrop_calm:<preset>`
  and `milkdrop:<preset>` are the keys kept before it was a pack; an
  uploaded pack's are kept as `pack:<id>:<key>`. On Hide the television
  keeps the key, sends `hidden`, then `scene {action: "hide"}`, and the pack
  goes on to its next scene. A scene's name is shown for four seconds when
  it changes, unless the pack says `announce: false` (Milkdrop names only
  the scenes asked for). Remotes keep their Milkdrop commands
  (`milkdrop_next`, `milkdrop_hide`, `milkdrop_unhide_all`) and report
  fields (`milkdrop_scene`, `milkdrop_can_hide`, `milkdrop_hidden`) for the
  Milkdrop pack; another pack's scene is `pack_scene` (with
  `pack_scene_can_next`, `pack_scene_can_hide`, and the drawn uploaded
  pack's `pack_scenes_hidden`), with the commands `pack_scene_next`,
  `pack_scene_hide` and `pack_scene_unhide_all`, so a phone hides any
  pack's scenes as the television's buttons do, under the same keys.
- **Settings.** See [Settings](#settings) below.
- **Lyrics.** The words of the lyric video and of the overlay are the app's
  (`TvLyricLines`), over whatever pack draws: they are set in the app's
  fonts, Noto for scripts beyond Latin among them, which are far over a
  pack's limits and cannot be loaded by address in the sandbox, and they
  are timed by the player's clock, not a pack's frames. The pack is told
  only that they are there (`view.lyrics`).
- **The collage** of covers is drawn under a pack unless it `covers_view`.

### Settings

A pack's settings are set **on each screen**, kept in the browser with the
television's other settings (`packSettings` of `silo-music-tv-settings`,
`tvSettings.ts`: by pack id, then by setting key). That is where everything
else about how a television draws is kept (its style, hidden scenes,
graphics): a television is a place, not a profile, and two screens of one
profile may well want Bars drawn differently. Nothing is stored on the
server, so there is no table, route or migration; settings kept before
there were these read as none.

- **Checked against the manifest where they are used**
  (`keptPackSettings`, `packSettingValue`, `visualizerPacks.ts`): a number
  is brought within `min` and `max` and onto its `step`s counted from `min`,
  a boolean must be one, a select one of its options' values; anything else
  is passed over and the default stands. What is kept is not rewritten when
  a pack changes, so a new version of a pack takes the values of the keys
  it still has, of the same type (a number within its new bounds), and its
  defaults for the rest. Setting a value (`setMusicTvPackSetting`) refuses
  one the manifest does not allow and lets go of values of keys the pack no
  longer has. A kept record with no shape (not an object, an id or key of
  another shape, a value that is no boolean, number or short text) is
  dropped when read; 96 packs and 16 keys a pack at most.
- **Not the viewer's** where a style of the app's own sets them: Milkdrop's
  `set` is its two styles and Aurora's `held` the lyric video, so neither
  is offered (`adjustablePackSettings`), and a style's values stand over
  kept ones.
- **Delivered** in `init`, and live in `settings` whenever the values the
  pack draws with change (a setting here or from a remote, another style of
  the same pack), with every key; the same values are not sent twice. A
  pack replaced while it shows is loaded anew and gets its values in `init`.
- **On the television**, the ambient view has a round Visualizer settings
  button in the corner over its rows, beside Graphics, while the drawn pack
  has settings a viewer may change. It opens a column under it: a boolean
  is a button pressed or not, a select a button that goes through its
  options, a number a slider that Left and Right step (by `step`, or a
  twentieth of the range). Labels are the pack's, as written. Defaults
  takes them all back, shown while any is set.
- **On a phone** that controls the screen, the screen reports
  `pack_settings` (`pack`, `revision`, and the values of the settings a
  viewer may change); the phone reads what the settings are from the list
  of packs (`useListedVisualizerPack`), asked again when the screen names a
  revision it does not have, and shows Visualizer settings with a switch, a
  list or a slider each. It sends `pack_setting` (`pack`, `key`, `value`;
  a slider at most every 150 ms while it moves) and `pack_settings_reset`;
  the screen checks them as its own controls are checked.

Bars declares two settings since: `bars` (16 to 96 in eights, 48) and
`cover_colors` (false), whose defaults draw it as before.

### When a pack does not keep up, or fails

The same watch as the app's full styles had (`frameWatchdog`,
`graphicsTier.ts`), on the frames the pack says it drew, and only while the
screen's tier is full: on the light tier there is nothing lower to go to. A
frame drawn in another document cannot be timed from here, so when frames
have come late for a few seconds the host sends `measure`: the helper times
the next frame with the pack's `finish` (a WebGL pack passes `gl.finish`;
Particles HD reports with `cost` what its last frames took), and that answer
decides. A frame that did cost too much steps the pack to its next quality
level. Past the last, with graphics on Auto, the screen is given its light
styles (`giveUpFullGraphics`: the browser's record is lowered to light): a
full-tier pack is then not offered and Aurora is drawn instead, and a light
pack such as Milkdrop draws on at the light tier's sizes, told by `tier`.
With the full styles chosen by hand, the pack draws on at its last level.
Before the styles were packs, a light pack past its last level was given up
for the page; it is not any more, as Milkdrop never was.

A pack is also given up for the page when it posts `error` (the helper does
for any uncaught error or rejection; the packs do for a context or device
lost twice, Milkdrop for one lost once, as the styles did), when it has not
said `ready` twelve seconds after its frame was made, and when it answers no
frame for six seconds while frames are sent. Given up, its styles leave the
Style button's round (both of Milkdrop's, or Aurora and the lyric video,
together) and the view draws what it draws for any style that cannot be
had: Aurora for a full-tier pack, else the first style. The kept choice
stays, so the next visit tries again.

### The packs that ship

Bars, Ferrofluid, Spectral Range, Pool and Physarum are written by hand in
`builtin/`; the last four from the GPU showcase's prototypes, each with its
own copy of the same analysis (`analysis.js`), cover helper (`cover.js`)
and, for WebGL, `glkit.js`, so that each document stands alone. The copies
are the same bytes in every pack (`TestBuiltinSharedFilesAlike`). The other nine are
built from `web/src/visualizerPacks/<id>/` by
`web/scripts/build-visualizer-packs.mjs` (`make visualizer-packs`): a folder
with a `manifest.json` is a pack; its `main.ts`, and everything that
imports, is bundled by Vite into one classic script, `<id>.js`, which its
`index.html` names; its other files are copied. The shared code (`kit/`:
the helper's types, colours, the 2D painters, the cover in the middle, the
full styles' parts) is bundled into each pack that uses it, so every
document stands alone. The built files are committed, because the Go binary
embeds them, and `make verify-visualizer-packs` (run in CI) builds them
again and fails when the bytes differ. The bundler and the packages it
bundles are pinned by the lockfile.

The largest is Milkdrop: Butterchurn and the presets of both sets, about
340 KB of script, well within a pack's limits. Butterchurn compiles a
preset's equations with `new Function` when it loads the preset, which the
pack's document allows (`'unsafe-eval'`, above) and the app does not; so
the app no longer carries Butterchurn, nor the build step that compiled the
presets ahead of time for its policy. Butterchurn is given the sound frame
by frame (`render({audioLevels})`) rather than analysers of its own, with
an `OfflineAudioContext` that is never started for its sample rate.

Fluid's off-screen measure of the card (`graphicsTier.ts`) still runs in the
app, from the same `fluidSim.ts` the Fluid pack is built from.

The full-view packs size their canvases by the pixel ratio the television
sends with the view's size (`size.dpr`), not by the frame's own
`devicePixelRatio`, which a browser may give a frame of another origin
differently (an emulated 4K screen gives it 1). Fluid and Flythrough, which
make their canvas as their script starts, size it again on `init`: a frame
may have no size yet when its script runs.

**WebGPU in the sandbox.** Particles HD needs WebGPU in an opaque-origin
frame. That works: the frame inherits a secure context from the page, no
permissions policy holds WebGPU back from a frame of the same page, and in
Chromium on a desktop card the adapter, the device and a canvas context
come up in it as at the top level. The first request in a browser just
started may find no adapter while the GPU process starts, at the top level
too; the pack then fails, and the next visit tries again.

## The server

| Route | Who | |
|---|---|---|
| `GET /api/v2/catalog/music-visualizer-packs` | a profile | The packs a television may draw. |
| `GET`, `HEAD …/music-visualizer-packs/{pack_id}/frame` | public | The pack's document; `ETag`, `no-cache`. Its own per-address budget (`music_visualizer_pack_frame`, 120 a minute, bursts of 60), `429` past it. |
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
does for plugins. A document is built when the pack is uploaded, which
checks it, and again on first use after a restart; the requests that miss
while it is built wait for that one build. Built documents are kept in
memory up to 128 MiB, the one used longest ago going first. An upload that
replaces a pack locks its row and reads the zip it replaces in the same
statement, so two uploads of one pack that race each delete the zip they
replaced and leave only the one the row names. The packs that ship are embedded in the binary (`builtin/`) and have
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

- Packs for anything but the television's ambient view.
- A pack catalogue, signatures, or automatic updates.
- Settings kept for a profile or set by an administrator for every screen:
  they are a screen's, as its style is.
