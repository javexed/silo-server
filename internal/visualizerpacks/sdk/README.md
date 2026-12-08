# Visualizer packs: the author's kit

A visualizer pack is a small web page that draws to the music on Silo's music
television (`/listen/tv`). This folder has what is needed to write one:

- `template/`: a pack to start from.
- `silo-vis.js`: the helper a pack talks to the television with, and
  `silo-vis.d.ts`, the shapes of everything it hands over.
- `preview.mjs`: shows a pack with music, without a Silo server.
- `assemble.mjs`: builds a pack's one document as the server does.

The design, the protocol in full and the security model are in
`docs/architecture/music-visualizer-packs.md`.
`AUTHORING.md` is the whole of it in one document, to hand to an AI assistant.

## Start

```sh
cp -r template my-pack            # then change the id and name in manifest.json
node preview.mjs my-pack --music ~/Music
```

Open the address it prints, choose a track, edit, reload. `q` steps the
quality level, `n` asks for the next scene. Node 20 or later; nothing to
install.

To install the pack, zip the folder's contents, `manifest.json` at the top,
and upload it under Settings, Playback, Visualizer packs (administrators):

```sh
cd my-pack && zip -r ../my-pack.zip .
```

## The manifest

```json
{
  "format": "silo-vis/1",
  "id": "my-pack",
  "name": "My pack",
  "version": "0.1.0",
  "author": "Your name",
  "license": "MIT",
  "description": "One line.",
  "entry": "index.html",
  "needs": ["2d"],
  "tier": "light",
  "covers_view": true,
  "frame_rate": 60,
  "quality_levels": 1,
  "audio": { "stereo": false },
  "settings": []
}
```

| Field | |
|---|---|
| `id` | Lower-case letters, digits and hyphens, 2 to 40. Uploading the same id again replaces the pack. |
| `needs` | What the pack draws with: `2d`, `webgl2`, `webgpu`. A screen without one of them is not offered the pack. |
| `tier` | `light` runs everywhere; `full` only where the screen's graphics card was measured to manage the app's own heavy styles. |
| `covers_view` | `true` when the pack paints the whole view; `false` leaves the television's collage of covers showing through a transparent page. |
| `frame_rate` | 60 or 30: how often frames are sent. |
| `quality_levels` | 1 to 4. With more than one, a pack whose frames come late is told to draw at the next level before it is given up. |
| `audio.stereo` | Each channel's fine spectrum in every frame. |
| `settings` | Values with defaults, handed to the pack and set on each screen by the viewer: `{ "key", "type": "number" \| "boolean" \| "select", "label", "default", ... }`. |

Unknown fields are refused, so that a pack written for a later format is not
half understood.

## The page

```html
<script src="silo-vis.js"></script>
<script src="main.js"></script>
```

```js
SiloVis.on("track", (track) => { /* title, artist, album, colors, cover */ });
SiloVis.onFrame((music) => { /* spectrum, waveform, bass, mid, high, beat */ });
SiloVis.ready();
```

## Limits

A pack is served as one document in a sandboxed frame with no network and no
storage, and that shapes what it can be made of:

- At most 8 MiB zipped, 16 MiB unpacked, 200 files: `.html .js .css .json
  .txt .md .glsl .vert .frag .wgsl .milk .png .jpg .jpeg .webp .gif .woff2`.
  The document the pack is served as may be 24 MiB at most; a file that is
  neither a script nor a stylesheet is carried in it as base64, or as JSON
  text in which each `<`, `>` and `&` takes six bytes. The preview refuses a
  larger one as the server does, with the same message.
- Scripts are classic scripts named by the entry page with
  `<script src="file.js"></script>`; they are set into the document in that
  order. There are no ES module imports between a pack's files: bundle, or
  use several scripts. Stylesheets likewise, with `<link rel="stylesheet">`.
- Every other file is reached through the helper: `SiloVis.text("a.frag")`,
  `SiloVis.json(...)`, `SiloVis.bytes(...)`, `SiloVis.url("a.png")`. An
  `<img src="a.png">` in the page loads nothing.
- No `fetch`, WebSocket, cookies, `localStorage`; nothing from other sites.
  `eval`, `new Function` and WebAssembly compiled from the pack's own bytes
  work.
- The entry page needs a `<head>`. In a script, the text `</script` and
  `<!--` is written with a backslash when the document is built, which
  changes nothing in a string or a regular expression but does in a
  `String.raw` template.
- No frames come while the music is paused or the screen is hidden. A pack
  that throws, never calls `ready()` within twelve seconds, or stops
  answering frames for six, is given up for that visit.
