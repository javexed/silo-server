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

The visualizer draws the playing audio in one of nine styles, or ten where
the graphics card is good for Fluid, only while the ambient view is open. A
toggle turns it off, and a Style button beside it goes through the styles in
the order of the table; both choices are kept in the browser (`silo-music-tv-settings`; settings kept before there were styles
draw bars, and `milkdrop`, kept when there was one Milkdrop, is Milkdrop
Wild).

| Style | What is drawn | How |
|---|---|---|
| Bars | 48 white bars along the bottom | 2D canvas, 960×270 |
| Ring | The spectrum as bars in a circle round the cover, which is round in the middle | 2D canvas, 540×540, over a square in the middle of the view |
| Waveform | One glowing line that follows the sound, as on an oscilloscope | 2D canvas, 960×540 |
| Pulse and glow | The cover in the middle swells a little, and a glow behind it brightens with the low end | No canvas: two CSS variables on the cover's box |
| Particles | Dots that drift, and scatter from the middle on each beat | 2D canvas, 960×540 |
| Aurora | A few large, soft blobs in the cover's colours that wander over the whole view and swell a little with the low end | A fragment shader on a canvas of 256×144, or radial gradients on one of 160×90 |
| Fluid | Ink in the cover's colours, let into slow water by the music. Only on the full graphics tier | WebGL 2, at the screen's own size up to 2160 lines |
| Lyric video | Aurora, held back, and over it the line being sung, large, its words lighting up as they are sung | Aurora's canvas, and text |
| Milkdrop Calm | Butterchurn's Milkdrop with presets that move slowly: clouds, liquids, shapes that turn | WebGL 2, 540 lines at most; the screen's own size on the full graphics tier |
| Milkdrop Wild | The same with the livelier presets | The same picture, 720 lines at most; the screen's own size on the full graphics tier |

All of them listen through one tap (`visualizerTap.ts`):
`HTMLMediaElement.captureStream()` into a gain node that an `AnalyserNode`,
and Milkdrop's own analysers, are fed from, and that is connected to nothing
else. The audio element keeps playing through its own output, so a browser
without `captureStream` (Safari, Firefox), or a stream from another origin
that may not be captured, loses the picture and nothing else; such a browser
shows neither the toggle nor the Style button.

`visualizerLoop.ts` asks for frames only while the page shows and the audio
plays, or stopped a second ago, so that a style comes to rest: a paused or
hidden television draws nothing at all. The canvas styles and the pulse draw
about thirty frames a second on canvases of a quarter of a 1080p screen's
pixels or less, which the browser stretches; their glow is wider, fainter
strokes, not blur. Aurora draws twenty. Milkdrop draws every frame the
browser offers and stands still at once when paused; Fluid draws every frame
too, and flows on for the second before it stands.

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
whose strength follows the music slowly, and there is no Style button.

#### The graphics tier

A television's processor and a desktop's graphics card are far apart, and the
page runs on both. `graphicsTier.ts` puts a browser in one of two tiers:
**light**, which is everything above as it is drawn on a Shield, and **full**,
which adds Fluid and draws Milkdrop at the screen's own size. The tier is
decided once for a graphics card on a screen, in three steps.

1. What the browser says of itself rules most devices out without drawing
   anything. Light, and not measured, are: a user agent of Android (the
   Shield's), of another television's browser or of a phone; no WebGL 2; a
   pointer that is coarse and cannot hover; `navigator.deviceMemory` of 4 GB
   or less (the browser only says so on a secure origin); a WebGL 2 context
   that is refused with `failIfMajorPerformanceCaveat`; and a WebGL renderer
   that names a software rasterizer (SwiftShader, llvmpipe and the like).
2. A browser left over is asked for a WebGPU adapter
   (`requestAdapter({ powerPreference: "high-performance" })`). The answer
   decides nothing yet: it is kept with the record for the styles that will
   need WebGPU, as `none`, `software` (the adapter's `info` names a software
   rasterizer; the words are read for nothing else) or `adapter`.
3. The fluid is drawn at its best quality for the screen, on a canvas that is
   not on the page: twenty frames to build the shaders, then a second and a
   half of frames, one in each of the page's own, each timed from asking to
   drawn (a pixel is read back, which waits for the card). When all but one
   frame in twenty take less than 8 ms, half of a frame at sixty a second,
   the tier is full. Six early frames of 60 ms or more end the measuring at
   once. On a desktop graphics card it measured 4 ms
   for a screen of 1080 lines and 5 ms for one of 2160, and the processor's
   own integrated graphics 9.5 ms and 15 ms: the card is full, the integrated
   graphics light, though at 1080 lines they drew all three full pictures at
   sixty frames a second.

The record (`silo-music-tv-graphics` in the browser: the tier, the time
measured, the WebGPU answer) is kept by the renderer's name and the screen's
size in its own pixels, so another card or another screen is measured anew.
Firefox names a family of cards and not the card, which is as good a key.
The measuring is started by the ambient view when it first draws, not by the
page: until then, and for the two seconds it takes, the tier is light. The
fluid's code is fetched for it.

While a full style draws, `qualityGuard` watches its frames. When four fifths
of the frames of four seconds came more than 20 ms after the one before, the
frame just drawn is waited for and timed; if it took 12 ms or more the style
is given less to do: Fluid a coarser fluid (256, 192, then 128 lines of water,
and less dye), Milkdrop fewer lines (2160, 1440, then 1080 at most). After the
last step the record is rewritten as light, given up by the watch, and the
screen draws the light styles from then on, also after a reload. Frames that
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

A Fluid kept as the style where it cannot be drawn (a light device, or the
same browser after its card was given up) is drawn as Aurora; the kept choice
stays. The Style button, the remote's reports and its "next style" command
all go by the styles of the tier.

`window.__siloTvGraphics`, which nothing in the app sets, is for the browser
checks, which run where WebGL is drawn in software: `ignoreExclusions` has
such a browser measured like a desktop (a television's user agent stays
ruled out), and `frameMs` has the watch take each frame for that long.

#### Fluid

`fluidSim.ts` is the simulation of
[WebGL-Fluid-Simulation](https://github.com/PavelDoGreat/WebGL-Fluid-Simulation)
by Pavel Dobryakov (MIT): its shaders and the order of its passes, on WebGL 2
with half-float textures, without the pointer, the settings panel, bloom, sun
rays and WebGL 1. `TvFluid.tsx` and the simulation are chunks of their own,
fetched when the style is first chosen or the card is measured. Nothing in it
is compiled from strings but the shaders, by the card.

The music drives it (`fluidSplats.ts`). Three brushes wander over the picture
on slow sines of their own, one each for the low end, the middle (250 Hz to
2 kHz) and the top (2 to 8 kHz) of the sound: a brush lets ink in as loud as
its part is and pulls the water along its way, both by the second and not by
the frame, so a screen of 144 Hz gets the ink of one of 60. A beat
(`beatDetector`) drops more ink at a place of its own and pushes it off, the
harder the louder the low end is, and never as fast as the picture's height
in a second. Without sound nothing is put in; paused, the water flows on for
a second and stands.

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
again, or not to be had (no half-float render targets), Fluid is given up for
as long as the page lives, as Milkdrop is, and Aurora is drawn.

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
of `butterchurn-presets` (both MIT, pinned in `web/package.json`).
`TvMilkdrop.tsx` and what it imports are a chunk of their own, fetched when
one of its two styles is first chosen.

The presets package ships a preset's equations as strings of JavaScript,
which Butterchurn compiles with `new Function`. The server's
Content-Security-Policy has no `'unsafe-eval'`, and it stays that way: a
plugin in `vite.config.ts` turns each preset the app imports
(`milkdrop-preset:<name>`) into a module whose equations are functions,
written out at build time exactly as Butterchurn would compile them.
Butterchurn takes such a preset as it is.

`milkdropPresets.ts` has the presets, in two sets, each a style: eight calm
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
back: Milkdrop draws each one the browser offers on either tier.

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
itself has none. The name is the preset's `title` in `milkdropPresets.ts`,
written by hand without the authors and remarks of the preset's own name,
which stays what the scene is kept by. `milkdropScenes.ts` has the rules and
is what the picture, the view's buttons and the remote meet through: the
picture says which scene it shows and takes "next" and "hide", so neither
the view nor the remote loads the presets. Under reduced motion there is no
Milkdrop and none of this.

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
all, a lost context, an error while drawing, a chunk that does not load) is
given up for as long as the page lives, the same way and without a message.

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
| `state` | a screen | `playing`, `position`, `duration`, `volume`, `muted`, `autoplay`, `track_id`, `queue_rev`, `lyrics_overlay`, `visualizer_style`, `visualizer` and `milkdrop_hidden` where the screen has styles to choose from, `milkdrop_scene` and `milkdrop_can_hide` while its ambient view shows Milkdrop, and `queue` when it changed |
| `command` | a remote | `name` and its arguments |
| `bye` | a screen | none |

`queue` is `ids` (track ids in play order, at most 500 around the one
playing), `position`, `shuffle`, `repeat`, `source`, `radio` and
`autoplay_ids`. A remote reads the tracks it does not know with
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
`previous`, `seek`, `volume`, `jump`, `remove`, `shuffle`, `repeat`,
`autoplay`, `stop`, `visualizer_style`, `lyrics_overlay` (`on`),
`milkdrop_next`, `milkdrop_hide`, `milkdrop_unhide_all`. A screen
carries a command out with the same controls its own buttons use.

`visualizer_style` in a report is the style the screen's ambient view draws
in (`bars`, `ring`, `waveform`, `pulse`, `particles`, `aurora`, `fluid`,
`lyric_video`, `milkdrop_calm`, `milkdrop`), and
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
shows the hidden ones again. A remote has Next scene while a scene is
reported, Hide scene while it can be hidden, and Show hidden scenes (N)
while the screen's style is a Milkdrop one and N is not zero. All of these are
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
