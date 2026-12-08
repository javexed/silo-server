# Silo Music on a television

Silo Music has a third frame, for a screen across the room: `/listen/tv`. It
shows what plays, large; it is driven with a remote's arrow keys; and while it
is open, the profile's other devices can play on it and control it. This
document covers that frame, the remote, and where lyrics come from.

## The frame

`/listen/tv/*` is a route of the app (`pages/musicApp/MusicApp.tsx`), beside
the app's own frame, so it is inside the same sign-in and profile gates and
the same manifest scope. `pages/musicApp/tv/MusicTv.tsx` is the frame:

| Path | Screen |
|---|---|
| `/listen/tv` | Now playing: cover, title, progress, transport, what is up next. Without a queue, how to get music onto the screen |
| `/listen/tv/lyrics` | The lyrics, the line being sung set off |
| `/listen/tv/ambient` | A slow collage of covers, the sound drawn in one of nine or ten styles, the line being sung over it when asked, the track small in a corner |
| `/listen/tv/browse` | Tabs: Home, Albums, Artists, Playlists, Radio (`tab`) |
| `/listen/tv/albums/:id`, `artists/:id`, `playlists/:id`, `liked` | One thing to play: Play, Shuffle, Radio, its rows |

Screens are routes, so a remote's Back button, which a television's browser
turns into history back, leaves a screen the way it was entered.

The player is not part of any page: it is mounted above the pages, so that it
plays on from page to page. In the television frame it draws no bar and no
overlay. The frame leaves a slot (`tvSlots.ts`), and the player draws its
view into it through a portal (`MusicTvStage.tsx`): now playing, lyrics or
the ambient view over the whole screen, or one line under a browse screen.
The views get the same `playback` and queue objects as the bar and the
now-playing view of the other frames.

### Keys

`useTvNavigation.ts` handles a remote:

- The arrow keys move the focus to the nearest control in that direction, by
  where the controls are on the screen (`tvFocus.ts`). Left and Right stay in
  their row; Up and Down may land aside. The control is scrolled into view.
- OK is Enter on a button, which the browser does itself.
- Back is `Escape`, `BrowserBack`, `GoBack` or `Backspace`, whichever the
  browser sends: one step back in history, or to now playing when the page
  was opened on an inner screen.
- The progress bar is a slider: Left and Right on it seek ten seconds.
- A remote's own transport keys (`MediaPlayPause`, `MediaTrackNext`,
  `MediaTrackPrevious`, `MediaFastForward`, `MediaRewind`) work wherever the
  focus is, in every frame; Media Session covers the browsers that do not
  send them as keys.

While music plays, the frame holds a screen wake lock where the browser has
one, so the television does not dim over a record that is playing.

Every screen marks the control it starts on; the focus is put there when the
screen has arrived, and put back on the screen when the control that had it
goes away (a row of Up next that was played). Focus is always drawn, with a
ring, on every control: nothing depends on hover. Sizes are in `em` from a
font size that follows the window's width, so the layout fills a television
whether its browser reports 960 or 3840 pixels across.

### The ambient view and the visualizer

The collage is album covers from the queue and the library; one tile changes
every nine seconds and the whole drifts slowly, both off under
`prefers-reduced-motion`. Now playing goes to the ambient view by itself
after two minutes without a key while music plays; a toggle there turns that
off.

The visualizer draws the playing audio in one of nine styles, and where the
graphics card is good for them in three more, only while the ambient view is
open. A
toggle turns it off, and a Style button beside it goes through the styles in
the order of the table, and then through the visualizer packs the server
has ([music-visualizer-packs.md](music-visualizer-packs.md)), and a pack's
settings are under the Visualizer settings button in the corner; all of
these are kept in the browser (`silo-music-tv-settings`; settings kept before there were styles
draw bars, and `milkdrop`, kept when there was one Milkdrop, is Milkdrop
Wild).

| Style | What is drawn | How |
|---|---|---|
| Bars | 48 white bars along the bottom | 2D canvas of 960×270 |
| Ring | The spectrum as bars in a circle round the cover, which is round in the middle | 2D canvas, 540×540, over a square in the middle of the view |
| Waveform | One glowing line that follows the sound, as on an oscilloscope | 2D canvas, 960×540 |
| Pulse and glow | The cover in the middle swells a little, and a glow behind it brightens with the low end | No canvas: two CSS variables on the cover's box |
| Particles | Dots that drift, and scatter from the middle on each beat | 2D canvas, 960×540 |
| Aurora | A few large, soft blobs in the cover's colours that wander over the whole view and swell a little with the low end | A fragment shader on a canvas of 256×144, or radial gradients on one of 160×90 |
| Fluid | Ink in the cover's colours, let into slow water by the music. Only on the full graphics tier | WebGL 2, at the screen's own size up to 2160 lines |
| Particles HD | Up to a million dots in the cover's colours that gather in shapes, are stirred by the sound and puff apart on a beat. Only on the full graphics tier, in a browser with WebGPU on the card | WebGPU: a compute shader moves the dots; at the screen's own size up to 2160 lines |
| Flythrough | A slow flight down a winding tunnel in the cover's colours, whose wall the spectrum raises into ribs; a beat sends a ring of light ahead. Only on the full graphics tier | WebGL 2: one fragment shader that walks a ray for each pixel; 1080 lines at most, stretched |
| Spectral Range | The last seventeen seconds of the music as a mountain range rising out of a dark lake at night: left channel on the left, right on the right, bass in the middle; the newest sound swells out of the water at a soft shore and the past recedes to the horizon. Fresh peaks glow in the cover's colours, kicks flare the shore, and an aurora in the sky is the spectrum now. Only on the full graphics tier | WebGL 2: one fragment shader marches each pixel's ray over a height field of 1024 rows of history (up to 170 steps), with soft shadows, the lake's reflection and fog; HDR bloom |
| Pool | The cover on the floor of a pool seen from above: 24 bands a channel drive the water from the rim, kicks plunge the middle, snares and hats are drops, and sunlight through the moving surface draws caustics over the cover. Only on the full graphics tier | WebGL 2: a wave simulation of 1024×576 cells, eight steps a frame, and a third of a million rays a colour refracted onto the floor |
| Physarum | A slime-mould colony: three species (bass, mids, highs) lay glowing trails and follow their own; the spectrum is a ring of food, kicks send a ring through the colony, a drop collapses it to the middle, and the cover is food too. Only on the full graphics tier, in a browser with WebGPU on the card | WebGPU: a compute shader moves three million agents over a trail of the screen's size (2560 wide at most) |
| Lyric video | Aurora, held back, and over it the line being sung, large, its words lighting up as they are sung | Aurora's canvas, and the app's text over it |
| Milkdrop Calm | Butterchurn's Milkdrop with presets that move slowly: clouds, liquids, shapes that turn | WebGL 2, 540 lines at most; the screen's own size on the full graphics tier |
| Milkdrop Wild | The same with the livelier presets | The same picture, 720 lines at most; the screen's own size on the full graphics tier |

Every style is a visualizer pack
([music-visualizer-packs.md](music-visualizer-packs.md)): a document of its
own in a sandboxed frame that the television tells of the music frame by
frame (`TvPack.tsx`). The packs are built from `web/src/visualizerPacks/` and
ship with the server; the styles keep their names. The lyric video is the
Aurora pack held back, and the two Milkdrop styles are one pack with two
sets of presets. The server ships one more pack, Ferrofluid, on the full
graphics tier, and an administrator can upload more; those are the styles
`pack:<id>`.

All of them listen through one tap in the app (`visualizerTap.ts`):
`HTMLMediaElement.captureStream()` into a gain node that the analysers are
fed from, and that is connected to nothing else. A pack is sent what they
heard, never the sound. Chromium adds a track to the captured stream for
each track of the queue skipped to, beside the one before, which stays live
but silent, and a source of the whole stream takes the track whose id sorts
first: the tap's source is made of the newest track alone. The audio element keeps playing through its own output, so a browser
without `captureStream` (Safari, Firefox), or a stream from another origin
that may not be captured, loses the picture and nothing else; such a browser
shows neither the toggle nor the Style button.

`visualizerLoop.ts` sends frames only while the page shows and the audio
plays, or stopped a second ago, so that a style comes to rest: a paused or
hidden television draws nothing at all. The canvas styles and the pulse draw
about thirty frames a second on canvases of a quarter of a 1080p screen's
pixels or less, which the browser stretches; their glow is wider, fainter
strokes, not blur. Aurora draws thirty too (it drew twenty when it was part
of the app; its motion is worked out by the time, so it moves as it did).
Milkdrop draws every frame the browser offers and stands still at once when
paused; Fluid, Particles HD and Flythrough draw every frame too, and go on
for the second before they stand.

Ring, Waveform, Particles, Aurora and the glow are drawn in the cover's colours
(`coverColors.ts`): the cover is drawn onto a 24-pixel canvas and its pixels
gathered by colour; up to four colours that fill the most of it, strong ones
first, apart from each other and raised to be seen on black. Covers are
served by the server itself, so the canvas may be read; a cover from another
origin is asked for with CORS, and when its pixels cannot be had the colours
come from the cover's thumbhash, and failing that are white and a grey.
Aurora fills the screen with them, so it takes them darker (`auroraColors`):
a strong colour at two thirds of full brightness, a grey at a third, and a
cover of greys alone, or none, gets deep blues and violet instead of white.

Particles scatter on beats, which are told from a second analyser on the same
sound, unsmoothed (`beatDetector` in `visualizerTap.ts`): the smoothing that
steadies the pictures flattens a kick. A beat is the power below 240 Hz at
2.5 times its mean over the last second, rising, and 300 ms after the last.

Under `prefers-reduced-motion` every style is the still cover with its glow,
whose strength follows the music slowly (the Pulse pack, told
`reducedMotion`), and there is no Style button. Ring's and Pulse's cover is
the pack's own copy of the cover; a track without one has the placeholder
the app draws, in the system's font where the app has its own.

#### The graphics tier

A television's processor and a desktop's graphics card are far apart, and the
page runs on both. `graphicsTier.ts` puts a browser in one of two tiers:
**light**, which is everything above as it is drawn on a Shield, and **full**,
which adds Fluid, Flythrough, Spectral Range, Pool and, with WebGPU,
Particles HD and Physarum, and draws
Milkdrop at the screen's own size. The tier is decided once for a graphics
card on a screen, in three steps.

1. What the browser says of itself rules most devices out without drawing
   anything. Light, and not measured, are: a user agent of Android (the
   Shield's), of another television's browser or of a phone; no WebGL 2; a
   pointer that is coarse and cannot hover; `navigator.deviceMemory` of 4 GB
   or less (the browser only says so on a secure origin); a WebGL 2 context
   that is refused with `failIfMajorPerformanceCaveat`; and a WebGL renderer
   that names a software rasterizer (SwiftShader, llvmpipe and the like).
2. A browser left over is asked for a WebGPU adapter
   (`requestAdapter({ powerPreference: "high-performance" })`). The answer
   does not decide the tier: it is kept with the record, as `none`,
   `software` (the adapter's `info` names a software rasterizer; the words
   are read for nothing else) or `adapter`, and Particles HD is offered on
   the full tier only with `adapter`. A card that is full already, as kept
   or by hand, is asked again each time the page first opens the ambient
   view, and that answer stands over the kept one: a browser may have
   learned WebGPU, or lost it, since. A card made full by hand has no
   record, and no Particles HD for the moment the asking takes.
3. The fluid is drawn at its best quality for the screen, on a canvas that is
   not on the page: twenty frames to build the shaders, then a second and a
   half of frames, one in each of the page's own, each timed from asking to
   drawn (a pixel is read back, which waits for the card). When all but one
   frame in twenty take less than 8 ms, half of a frame at sixty a second,
   the tier is full. Six early frames of 60 ms or more end the measuring at
   once. A desktop graphics card is full, at 1080 lines and at 2160;
   integrated graphics are light, though they may draw the full pictures at
   sixty frames a second at 1080 lines.

The record (`silo-music-tv-graphics` in the browser: the tier, the time
measured, the WebGPU answer) is kept by the renderer's name and the screen's
size in its own pixels, so another card or another screen is measured anew.
Firefox names a family of cards and not the card, which is as good a key.
The measuring is started by the ambient view when it first draws, not by the
page: until then, and for the two seconds it takes, the tier is light. The
fluid's code is fetched for it, the same `fluidSim.ts` the Fluid pack is
built from.

While a pack draws on the full tier, the host watches its frames
(`packWatch`, `packHost.ts`; the pack times a frame when asked,
[music-visualizer-packs.md](music-visualizer-packs.md)). When four fifths
of the frames of four seconds came more than 20 ms after the one before, the
frame just drawn is waited for and timed; if it took 12 ms or more the style
is given less to do: Fluid a coarser fluid (256, 192, then 128 lines of water,
and less dye), Milkdrop fewer lines (2160, 1440, then 1080 at most), Particles
HD half its dots, twice, Flythrough fewer lines (1080, 720, then 540),
Spectral Range and Pool three quarters and then half the screen's pixels,
and Physarum half its agents, twice (a card measured slower than 4 ms a
fluid frame starts at a million and a half).
WebGPU has no way to wait for a frame, and takes frames faster than a slow
card draws them, so Particles HD (and Physarum, the same way) asks the card to say when each is done and
sends no frame on top of one that is not: the picture does not fall behind
the music, a slow card's frames come late, and the watch goes by the least
of the last five answers. After the
last step the record is rewritten as light, given up by the watch, and the
screen draws the light styles from then on, also after a reload: a full
style is drawn as Aurora, and Milkdrop at the light sizes. On the light tier
nothing is watched. Frames that
come late but cost little are a screen that asks for thirty of them a second,
and are left alone.

The Graphics button, in the corner of the ambient view over its rows, opens
three choices: Auto, Light, Full. Light and Full come before everything
measured and before the weak signs of step 1, and the watch does not take a
Full chosen by hand away: it stops at the lowest quality. Choosing Auto
forgets the record and measures again. A browser with a television's or a
phone's user agent, or without WebGL 2, has no such button, and a Full kept
in its settings counts for nothing: a Shield is light whatever is in its
storage. The button is not shown under reduced motion or with the visualizer
off, where there is nothing to choose for.

A full style (Fluid, Particles HD, Flythrough, Spectral Range, Pool,
Physarum) kept as the style where it cannot be drawn (a light device, the
same browser after its card was given up, or for Particles HD and Physarum
a browser without WebGPU on a card) is drawn as Aurora, which
is drawn everywhere and fetches nothing; the kept choice stays. The Style
button, the remote's reports and its "next style" command all go by the
styles there are: fifteen on the full tier with WebGPU, thirteen without it,
nine on the light tier. Each pack is given up by itself, for as long
as the page lives, when it fails (both styles of a pack together).

`window.__siloTvGraphics`, which nothing in the app sets, is for the browser
checks (a pack's frame reads it too, where the checks set it in every frame), which run where WebGL is drawn in software: `ignoreExclusions` has
such a browser measured like a desktop (a television's user agent stays
ruled out), `frameMs` has the watch take each frame for that long,
`softwareWebGpu` takes a WebGPU adapter that draws on the processor for a
card's, `timed` has the three full styles wait for each frame and say in
`data-cost` what it took, and `device` is handed Particles HD's WebGPU
device, to take it away.

#### Fluid

`fluidSim.ts` is the simulation of
[WebGL-Fluid-Simulation](https://github.com/PavelDoGreat/WebGL-Fluid-Simulation)
by Pavel Dobryakov (MIT): its shaders and the order of its passes, on WebGL 2
with half-float textures, without the pointer, the settings panel, bloom, sun
rays and WebGL 1. It is the Fluid pack (`web/src/visualizerPacks/fluid`),
and a chunk of the app's own for the measure of the card. Nothing in it is
compiled from strings but the shaders, by the card.

The music drives it (`fluidSplats.ts`), and what it does is meant to stand
out against water that is slow by itself. Three brushes wander over the
picture on slow sines of their own, a turn taking about a minute, one each
for the low end, the middle (250 Hz to 2 kHz) and the top (2 to 8 kHz) of
the sound. A brush lets in a little ink as loud as its part is and pulls the
water gently along its way; when its part rises above what it was over the
last second or so, it lets in several times the ink, further out, and pulls
no harder: a rise thickens the ink and does not hurry the water. All of it
is by the second and not by the frame, so a screen of 144 Hz gets the ink of
one of 60. A beat (`beatDetector`) is an event: a wide bloom of ink at a
place of its own and two smaller drops of the next colour beside it, the
three pushed apart, the harder the louder the low end is, at up to one and
a half of the picture's heights a second; and for a third of a second the
ink that is on the screen glows, up to a third brighter (`fluidGlow`),
which is ink brightening and no flash: where there is no ink nothing
lights up, and the brightest is still a colour. The water slows by itself
within a second (the simulation's velocity fades at 1.0 a second, where it
was 0.25), so a beat's push is spent before the next, and between beats
the picture drifts; the dye fades at 0.5 a second, where it was 0.15, so
that new ink shows against old and the screen does not fill. Without sound
nothing is put in; paused, the water flows on for a second and stands.

The inks are the cover's colours as Aurora takes them, without the near
greys, which in water are white smoke, and with the pale ones made strong in
their own hue; a cover without colour gets the night colours. The dye is
summed light, and would burn out to white where much has run together, so
the shader that draws it keeps the dye's colour and bounds its light: it
grows towards 0.72 of full, and where inks have mixed to no colour at all to
half of that. The colours go over to a new cover's in a few seconds; the ink
already in the water stays what it was.

The canvas has the screen's own pixels, up to 2160 lines, and the dye up to
1440. A lost WebGL context gets a new canvas and a new fluid once; lost
again, or not to be had (no half-float render targets), the pack fails, Fluid
is given up for as long as the page lives, as Milkdrop is, and Aurora is
drawn.

#### Particles HD

It is the Particles HD pack (`web/src/visualizerPacks/particles-hd`); WebGPU
comes up in its sandboxed frame as at the top level. The shaders are WGSL written for it; nothing
is compiled from strings but them, by the card. The technique is the usual
one in WebGPU: one buffer of dots, 32 bytes each, that a compute pass
writes and a render pass reads as instances.

A frame is three passes. The first moves every dot: it is pulled to a place
of its own on a shape, carried by a flow whose three parts never change
along their own direction (the flow of Arnold, Beltrami and Childress), so
that the dots neither bunch up nor thin out in it, and pushed outwards by a
beat. A dot's place on the shape comes from its number alone, well mixed, so
nothing is kept for it but where it is and how fast it goes, and the first
so many dots of the buffer are spread like all of them. The second pass lets
the light of the frames before fade (a tail of about a tenth of a second)
and adds each dot's light as a small soft square, light on light, into a
texture of half floats. The third brings that sum to the screen as Fluid's
dye is brought: its hue kept, its brightness bounded at 0.8 of full and at
less where colours have mixed to grey, so that a place where a hundred dots
lie on each other is deep in colour and not white.

The music drives it (`particleField.ts`). There are five shapes, a shell, a
ring, a knot of three loops, a disc of three winding arms and a sheet with
waves in it; one stands for about two thirds of its time and goes over into
the next in the rest, a shape taking from fifteen seconds in loud music to
forty-five in quiet. The low end swells the shape, the middle of the sound stirs
the wide flow and turns the view faster, the top stirs the fine flow, and a
beat (`beatDetector`) is an event. A wave runs out from the middle through
the dots, at ten of the shape's radii a second: where it is, the dots are
lifted outwards and up to five times as bright, the less the further out
it has come. It is worked out where the dots are drawn, from how long ago
the beat fell, and not in how they move, so it leaves nothing behind it and
has passed within a third of a second. With it all the dots glow, up to
four times as bright, for a quarter of a second, and are puffed outwards a
little, each by its own measure, from where the pull brings them back. All
of that light is under the same bound as the rest: where there are no dots
nothing lights up, and the brightest is still a colour. The levels go up fast and
down slowly, by the second and not by the frame. Without sound the dots hold
their shape and drift.

A card whose frame of fluid was measured at 4 ms or less starts with a
million dots, another, or one made full by hand, with half a million; the
watch halves them twice (`particleCount`), which needs no new buffer: fewer
are moved and drawn, each brighter. The colours are Fluid's inks. The canvas
has the screen's own pixels up to 2160 lines. A lost device is asked for
once more, on a new canvas; lost again, or not to be had (no adapter, a
shader the card will not take, no memory), Particles HD is given up for as
long as the page lives and Aurora is drawn. There is no WebGL 2 version of
it for a browser without WebGPU: that would be a second picture to keep, of
a few ten thousand dots, where Fluid and Flythrough already serve.

A headless Chromium shows a WebGPU canvas neither on the page nor in a
screenshot of it; the browser checks take the picture from the canvas right
after a frame.

#### Flythrough

It is the Flythrough pack (`web/src/visualizerPacks/flythrough`), one
fragment shader, written for it, over one triangle: for each pixel a ray is
walked down a tunnel in at most 56 steps, and the light it comes by is
summed. Nothing is lit by a lamp: the wall glows, a little everywhere, more
on its ribs and where the sound is, and less from far off. The summed light
is brought to the screen as the dots' is.

The tunnel winds on four slow waves, its bore has three lobes that turn
along it, and the spectrum raises the wall into ribs: `spectrumBins` makes
64 bins of the analyser's bytes, even in pitch from 40 Hz to 12 kHz, each
the loudest of its part, which go to the shader as a texture of one row; the
low notes shape one side of the tunnel and the high the other, the same
above as below. The colours, Fluid's inks, go over into each other along the
tunnel and around it. `flythroughFlight` sets the pace: about half the
tunnel's radius a second without sound and little more than twice that in the loudest
music, a slow roll that the middle of the sound hurries, and on a beat a
ring of light that runs ahead of the eye as the beat dies away. Every wave
in the tunnel goes a whole number of times into 2000π, and the way flown is
kept below that, so the picture stays exact however long the music plays.

It is worked out at 1080 lines at most, also for a screen of 2160, and
stretched by the browser: the picture is soft everywhere. The watch takes it
to 720 and to 540 lines. A lost WebGL context gets a new canvas once, at the
quality it had; lost again, Flythrough is given up for as long as the page
lives, and Aurora is drawn.

#### Spectral Range, Pool and Physarum

Three styles written by hand as packs in
`internal/visualizerpacks/builtin/` as Ferrofluid is: each has shaders and
constants of its own, and reads the music with Ferrofluid's analysis (`analysis.js`: kicks, snares,
hats, punch per band, tension and drop) from the two channels' fine spectra
(`audio.stereo`). A lost WebGL context or WebGPU device is made again once,
on a new canvas, as for Fluid and Flythrough (Spectral Range's history and
Physarum's colony start again); lost a second time, the pack is given up for
the page, and Aurora is drawn.

#### Aurora

`auroraPainters.ts` places five blobs, each on two slow sines of its own, a
turn of which takes minutes, and gives them the cover's colours in turn. The
shader weighs each blob's colour in as a bell around its middle: where blobs
meet the colour is their mix, not their sum, so nothing burns out to white,
and the light grows with their weight. A grain of noise one step of colour
deep hides the bands of a slow gradient. Without WebGL, or when its context
is lost, the same blobs are radial gradients laid over each other on a 2D
canvas. Both canvases are small, 256×144 and 160×90, and are stretched: there
are no edges in the picture to show it. The cover's colours, which are raised
to draw lines with, are made stronger and darker for a screen full of them.
The blobs swell, and the picture brightens, with the low end, slowly; when
the track changes the colours go over to the new cover's in a few seconds.

#### Milkdrop

Milkdrop is [Butterchurn](https://github.com/jberg/butterchurn) with presets
of `butterchurn-presets` (both MIT, pinned in `web/package.json`), bundled
into the Milkdrop pack (`web/src/visualizerPacks/milkdrop`), whose setting
`set` is the style: `calm` or `wild`.

The presets package ships a preset's equations as strings of JavaScript,
which Butterchurn compiles with `new Function`. The pack's sandboxed
document allows that; the app's own Content-Security-Policy has no
`'unsafe-eval'`, and it stays that way, which the app no longer needs to
work around: it does not carry Butterchurn. The pack is given the sound
frame by frame, each channel's samples among it, and hands them to
Butterchurn in place of analysers of its own.

`presets.ts` has the presets, in two sets, each a style: eight calm
ones and ten wild ones. A preset stays: the first track to start after it has
been up five minutes brings the next of its set, blended in over eight
seconds, and a preset that has been up twelve minutes gives way without a
track change. Each set is gone through in an order shuffled when the picture
starts, so every preset has its turn before one comes again. Going from one
of the two styles to the other keeps the picture and blends to a preset of
the other set. The calm presets are the costlier ones to draw (shaders that
march through clouds and water), and soft: they are drawn at 540 lines at
most, the wild ones at 720. On the full graphics tier both are drawn at the
screen's own size, up to 2160 lines, with the equations of a preset's
vertices worked out on a grid of 64 by 48 where Butterchurn's own is 48 by
36 (`meshWidth`, `meshHeight`); the texture ratio and pixel ratio stay 1,
since the canvas already has the screen's pixels. Frames were never held
back: Milkdrop draws each one the browser offers on either tier. When the
watch gives the screen its light styles, Milkdrop draws on at the light
sizes.

A preset is a scene to the listener. While one of the two styles is drawn the
ambient view has a second row over its own, held at the same end (the view's
row has no room for more buttons beside a track's name): Next scene, Hide
scene to its left, and Show hidden scenes (N) left of that while any are
hidden. Next scene blends to the next of the set over three seconds and
starts its five minutes anew. Hide scene keeps the scene as hidden in the
browser (`hiddenScenes` of `silo-music-tv-settings`, each as
`<set>:<preset name>`) and goes on to the next; hidden scenes are passed over
in the order, by itself or asked for. A set never shows fewer than two: with
two left Hide scene is not offered and keeps its place unseen, so that Next
scene does not move, and a kept list that would leave fewer (presets taken
out of a set later) hides none of that set. Show hidden scenes empties the
list, of both sets. A scene that was asked for, by Next scene or by hiding
the one before, has its name in a corner for four seconds; one that comes by
itself has none. The name is the preset's `title` in `presets.ts`,
written by hand without the authors and remarks of the preset's own name,
which stays what the scene is kept by. `scenes.ts` has the rules, in the
pack: the pack says which scene it shows, its key and whether it can be
hidden, and takes "next" and "hide"; the television keeps the hidden keys
and tells the pack of them, so neither the view nor the remote loads the
presets. Show hidden scenes empties the list of Milkdrop's scenes. Under
reduced motion there is no Milkdrop and none of this.

The wild set was chosen from the package's base pack by running each preset
against music and measuring the picture's brightness frame by frame: none
flashes (an opposing pair of changes of a tenth of full brightness or more,
in the whole picture or a quarter of it) more than once a second, where three
a second is the limit accessibility guidelines give.

The calm set was chosen from the base and extra packs (455 presets, 395 of
them different) for how little it moves as well, against a rock track and an
electronic one. There are two measures, both of the picture taken down to 64
by 36, as a share of full scale:

| | Calm, eight presets | Wild, ten presets |
|---|---|---|
| How far the average pixel is from where it was a quarter of a second before | 0.02 to 0.06, 0.04 on average | 0.03 to 0.19, 0.09 on average |
| How much the average pixel changes in a second, frame by frame | 0.1 to 0.5, 0.25 on average | 0.3 to 3.5, 1.0 on average |

The first does not depend on how many frames a second were drawn; the second
counts a flicker in full, and falls with the frame rate. So the calm set
moves about half as far as the wild one and flickers much less, and the two
stillest wild presets are as still as the calm ones. None of the calm eight
swings in brightness more than once in any second, in either run, and they
were looked at as pictures. How far the brightness wanders over ten seconds
is no smaller than in the wild set: the calm ones were chosen for motion.
These are measurements of these presets with two pieces of music, in a
browser that draws in software, not a certification.

Milkdrop needs WebGL 2. A browser without it is not offered its styles, and a
kept choice of one draws bars. A Milkdrop that fails later (no context after
all, a lost context, an error while drawing, a pack that does not come up)
is given up for as long as the page lives, the same way and without a message.

### Lyrics on the picture

For a track whose lyrics have times, the ambient view can show the words in
two ways. Both are `TvLyricLines.tsx`, placed by `lyricMoments.ts`.

- **Lyrics on screen**, a toggle of the ambient view's row, kept with the
  television's other settings and off until asked for: the line being sung,
  large, and the next one faint under it, above the bottom row, over
  whichever style is drawn. The lines have a shade of their own, which is a
  gradient, and a shadow; nothing is blurred. A cover in the middle of the
  view moves up to make room.
- **Lyric video**, a style: the same lines as the picture, larger, in the
  middle of the screen, over Aurora. Until the first line and after the last,
  and for a track without synced lyrics, the track's title and artist stand
  there. The toggle is not shown with this style.

A line's words light up as they are sung. Synced lyrics give a line its time
and no more, so the words' times are guessed: spread over the line's time,
which ends when the next line starts or when its letters could have been sung
at the slowest (260 ms a letter, between 1.2 and 12 seconds), a longer word
taking longer. The server drops the word times of "enhanced" LRC when it
parses lyrics, so they are not used. A line comes in and goes out with a
short fade and rise. A pause written into the lyrics (a time without words),
and a line that has been over for some seconds when the next is not near,
show three dots and the line to come.

The line follows the audio element's own time, looked at twenty times a
second while the music plays and not at all while it is paused or the page is
hidden; the screen changes only when a word or a line does. Under
`prefers-reduced-motion` a line is there, whole, and then the next one is:
no words lighting up, no movement, and the lyric video's lines stand under
the still cover.

## The remote

A television showing `/listen/tv` is a *screen*. Any other Silo Music page of
the same account and profile is offered "Play on a screen" once a screen is
there, lists it by name, and after choosing it is its remote: what is played
on the phone plays on the television, and the phone's player bar and
now-playing view show and control the television.

### Pairing

There is no pairing code. A screen is visible to the pages signed in to the
same account that have the same profile selected, and to nobody else. The
television's browser is signed in once, as any browser is, and the profile
picked; a pairing code on top of that would add a step for the same
guarantee. What is not built is a way to sign a television's browser in
without typing a password with its remote, such as a code shown on the
television and approved on a phone.

### Transport

The server relays and keeps nothing. A client sends a message with
`sendMusicRemoteMessage`; the server publishes it as `music_remote.message`
on the `music_remote` events channel to that account's connections bound to
that profile, on every API server through the event bus. See the
[realtime document](../realtime-api.md#music-remote-messages). There is no
list of screens and no queue on the server: screens announce themselves, and
the queue lives in the television's page.

In demo mode the relay is closed to a caller that is not an administrator
(`sendMusicRemoteMessage` is demo-restricted, and `music_remote` of
`getCatalogSearchCapabilities` is false): demo visitors share one account and
profile, so they would see what the others play and play on their screens.
A client that reads the capability as false does not connect to the channel,
offers no screens, and does not become one; the television's idle page then
leaves out its line about phones.

Playback sessions are untouched: the television starts and reports its own
sessions as it does when played locally, so history, limits and the
administrator's session list see the television playing.

### Messages

`data` of each `kind`, as the web client writes it (`lib/music/remote.ts`,
protocol 1):

| Kind | From | `data` |
|---|---|---|
| `discover` | a remote | none. Screens answer `hello` |
| `hello` | a screen | `protocol`, `name`, `ready`, and everything `state` has, with `queue` |
| `state` | a screen | `playing`, `position`, `duration`, `volume`, `muted`, `autoplay`, `track_id`, `queue_rev`, `lyrics_overlay`, `visualizer_style`, `visualizer_style_name` for a pack's style, `pack_scene` while a pack shows a scene it can go on from, `visualizer` and `milkdrop_hidden` where the screen has styles to choose from, `milkdrop_scene` and `milkdrop_can_hide` while its ambient view shows Milkdrop, `pack_scene_can_next`, `pack_scene_can_hide`, `pack_scenes_hidden` and `pack_settings` for another pack, and `queue` when it changed |
| `command` | a remote | `name` and its arguments |
| `bye` | a screen | none |

`queue` is `ids` (track ids in play order, at most 500 around the one
playing), `offset` (where in the screen's whole play order `ids` starts),
`position`, `shuffle`, `repeat`, `source`, `radio` and `autoplay_ids`. A remote reads the tracks it does not know with
`listMusicTracks` and `track_ids`. `ready` is false until a key was pressed
on the screen's page: a browser lets a page make sound only after that, and
the remote says so beside the screen's name.

A screen sends `hello` when it opens and when asked, `state` every ten
seconds and at once when the track, playing, the queue or the volume
changes, and `bye` when its page goes away. A remote forgets a screen after
three missed reports, and moves the position on by its own clock between
reports.

Commands: `play` (`track_ids`, `start_index`, `shuffle`, `source`, and
`position` when a queue is handed over), `add`, `radio` (`seed`, `title`,
`href`, `track_id`, `library_id`), `toggle`, `resume`, `pause`, `next`,
`previous`, `seek`, `volume`, `jump` and `remove` (`position`, `track_id`),
`shuffle`, `repeat`,
`autoplay`, `stop`, `visualizer_style`, `lyrics_overlay` (`on`),
`milkdrop_next`, `milkdrop_hide`, `milkdrop_unhide_all`, `pack_scene_next`,
`pack_scene_hide`, `pack_scene_unhide_all`, `pack_setting` (`pack`, `key`,
`value`), `pack_settings_reset` (`pack`). A screen
carries a command out with the same controls its own buttons use.

A screen reads every command with suspicion (`readScreenCommand`,
`lib/music/screenCommand.ts`) before it does anything with it: a command of
another shape is dropped, a list of tracks has at most 500 ids, an index is a
whole number in its list, a seek or a volume a finite number brought into its
range, a source's `kind` one of the five, and an address (`href` of a source
or a radio) a path of this app, from `/` but not `//`. A source that fails is
dropped and the queue played without it. A remote reads the source and the
radio of a reported queue the same way, and so does the app when it brings
back a queue kept in the browser, since the source is shown as a link.

A `play` or an `add` names at most 500 tracks (`REMOTE_QUEUE_LIMIT`), and a
screen drops one that names more. A remote that plays a longer list on a
screen, or hands over a longer queue, sends the 500 around the track that
starts, 50 before it (`cutMusicRemoteQueue`). A screen's queue grows past
500 only on the screen: by `add`, by autoplay and by a radio. Its reports
then carry 500 of it around the track playing, with their `offset`.

`start_index` of `play` is a place in `track_ids`; the screen leaves out the
tracks it cannot play and starts at the track named, or the next one that
stays, so a track that is in the queue twice starts at the copy named.
`position` of `jump` and `remove` is a place in the screen's whole play
order, `offset` plus the place in the reported `ids`, not in the remote's
picture of the queue, which leaves out the tracks the remote could not read.
`track_id` is the track the remote saw there: when the queue changed in the
meantime, the screen takes the nearest place that holds that track, and does
nothing when none does.

`visualizer_style` in a report is the style the screen's ambient view draws
in (`bars`, `ring`, `waveform`, `pulse`, `particles`, `aurora`, `fluid`,
`lyric_video`, `milkdrop_calm`, `milkdrop`, or `pack:<id>` for a visualizer
pack, whose own name is then in `visualizer_style_name` for the remote to
show), and
`visualizer` whether it draws. The command of that name goes to the screen's
next style, or turns a visualizer that is off on as it is. A remote shows the
button for it, with the style's name, in its now-playing view while it
controls a screen that reports a style; a screen that cannot draw the sound,
or is under reduced motion, reports none. `lyrics_overlay` in a report is
whether the screen sets the line being sung over its picture, and the command
of that name turns that on or off; the remote shows a button for it beside
the other, except while the screen shows the lyric video.
`milkdrop_scene` is the name shown for the scene on the screen, there only
while the screen's ambient view shows Milkdrop; `milkdrop_can_hide` whether
that scene can be hidden, and `milkdrop_hidden` how many are. The commands
`milkdrop_next` and `milkdrop_hide` do what the screen's Next scene and Hide
scene do, and nothing without a scene on the screen; `milkdrop_unhide_all`
shows the hidden ones again. `pack_scene` is the scene of a visualizer pack
that has scenes, and `pack_scene_next` asks the pack for its next.
`pack_scene` is reported for a scene that has a next one or can be hidden,
with `pack_scene_can_next` and `pack_scene_can_hide`; `pack_scenes_hidden`
is how many of the drawn uploaded pack's scenes are hidden (Milkdrop's stay
`milkdrop_hidden`; a pack that ships keeps its keys bare beside them). `pack_scene_hide` and `pack_scene_unhide_all` do what
the screen's Hide scene and Show hidden scenes do for that pack, under the
keys the screen keeps (`pack:<id>:<key>` for an uploaded pack). A remote has
Next scene while a scene with a next one is reported, Hide scene while it
can be hidden, and Show hidden scenes (N) while N of the drawn uploaded pack's
(or Milkdrop's, for its styles) are hidden. `pack_settings` is the drawn pack's
settings a viewer may change, as `pack`, `revision` and `values`; a remote
shows Visualizer settings for them and sends `pack_setting` and
`pack_settings_reset`, which the screen checks against the pack's manifest
([music-visualizer-packs.md](music-visualizer-packs.md#settings)). All of these are
additions to protocol 1: a screen that does not know a command ignores it,
and a remote that does not know a field does too.

Choosing a screen while music plays on the phone hands the queue over: the
television starts the same track at the same place and the phone stops.
Closing the phone's bar stops controlling; the television plays on. The
choice lasts while the phone's page does.

## Casting

A laptop or phone that mirrors a tab or its screen to a television, or feeds
it over HDMI, needs nothing special: open `/listen/tv` there. The idle screen
offers "Full screen" where the browser allows it, and the pointer is hidden
after three seconds without moving. Tab casting sends the tab's audio with
the picture. The television is then no screen of its own: the casting
device's page is.

## Lyrics

A scan reads a track's lyrics from its file (`internal/scanner/music_lyrics.go`):
an `.lrc` file beside it with the same name, else the file's lyrics tag.
ffprobe reports an ID3 `USLT` frame as `lyrics-<language>`, a FLAC `LYRICS`
comment and the MP4 lyrics atom as `lyrics` in the format tags, and an Ogg or
Opus file's comment in the audio stream's tags, which the scanner already
folds into the format tags. `UNSYNCEDLYRICS` is read too. The text is stored
as written in `music_track_lyrics`, up to 256 KB, with whether it has LRC
timestamps.

The row also keeps `sidecar_version`, the size and modification time of the
`.lrc` file seen. An ordinary scan skips a folder whose audio files are
unchanged; it compares these versions against the folder's listing, which it
has anyway, and reads the folder again when an `.lrc` file was added,
replaced or removed. A file with nothing in it is recorded as seen, so it
does not cause a read on every scan.

`getMusicTrackLyrics` parses the text when it is read
(`internal/catalog/music_lyrics.go`) and answers lines, with times for synced
lyrics. The player asks for the lyrics of the track it plays; the Lyrics tab
and the television's Lyrics button are there when the answer has lines.
