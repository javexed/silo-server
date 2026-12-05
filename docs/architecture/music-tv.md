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
| `/listen/tv/ambient` | A slow collage of covers, the sound drawn in one of six styles, the track small in a corner |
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

The visualizer draws the playing audio in one of six styles, only while the
ambient view is open. A toggle turns it off, and a Style button beside it
goes through the styles; both choices are kept in the browser
(`silo-music-tv-settings`; settings kept before there were styles draw bars).

| Style | What is drawn | How |
|---|---|---|
| Bars | 48 white bars along the bottom | 2D canvas, 960×270 |
| Ring | The spectrum as bars in a circle round the cover, which is round in the middle | 2D canvas, 540×540, over a square in the middle of the view |
| Waveform | One glowing line that follows the sound, as on an oscilloscope | 2D canvas, 960×540 |
| Pulse and glow | The cover in the middle swells a little, and a glow behind it brightens with the low end | No canvas: two CSS variables on the cover's box |
| Particles | Dots that drift, and scatter from the middle when the bass hits | 2D canvas, 960×540 |
| Milkdrop | Butterchurn's Milkdrop, another preset with each track | WebGL 2, 720 lines at most |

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
strokes, not blur. Milkdrop draws every frame the browser offers and stands
still at once when paused.

Ring, Waveform, Particles and the glow are drawn in the cover's colours
(`coverColors.ts`): the cover is drawn onto a 24-pixel canvas and its pixels
gathered by colour; up to four colours that fill the most of it, strong ones
first, apart from each other and raised to be seen on black. Covers are
served by the server itself, so the canvas may be read; a cover from another
origin is asked for with CORS, and when its pixels cannot be had the colours
come from the cover's thumbhash, and failing that are white and a grey.

Under `prefers-reduced-motion` every style is the still cover with its glow,
whose strength follows the music slowly, and there is no Style button.

#### Milkdrop

Milkdrop is [Butterchurn](https://github.com/jberg/butterchurn) with presets
of `butterchurn-presets` (both MIT, pinned in `web/package.json`).
`TvMilkdrop.tsx` and what it imports are a chunk of their own, fetched when
the style is first chosen.

The presets package ships a preset's equations as strings of JavaScript,
which Butterchurn compiles with `new Function`. The server's
Content-Security-Policy has no `'unsafe-eval'`, and it stays that way: a
plugin in `vite.config.ts` turns each preset the app imports
(`milkdrop-preset:<name>`) into a module whose equations are functions,
written out at build time exactly as Butterchurn would compile them.
Butterchurn takes such a preset as it is.

`milkdropPresets.ts` is the short list of presets, one of which, another
than the last, is blended in over three seconds with each track. They were
chosen from the package's base pack by running each against music and
measuring the picture's brightness frame by frame: none flashes (an opposing
pair of changes of a tenth of full brightness or more, in the whole picture
or a quarter of it) more than once a second, where three a second is the
limit accessibility guidelines give. That is a measurement of these presets
with one piece of music, not a certification.

Milkdrop needs WebGL 2. A browser without it is not offered the style, and a
kept choice of it draws bars. A Milkdrop that fails later (no context after
all, a lost context, an error while drawing, a chunk that does not load) is
given up for as long as the page lives, the same way and without a message.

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
| `state` | a screen | `playing`, `position`, `duration`, `volume`, `muted`, `autoplay`, `track_id`, `queue_rev`, `visualizer_style` and `visualizer` where the screen has styles to choose from, and `queue` when it changed |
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
`autoplay`, `stop`, `visualizer_style`. A screen carries a command out with
the same controls its own buttons use.

`visualizer_style` in a report is the style the screen's ambient view draws
in (`bars`, `ring`, `waveform`, `pulse`, `particles`, `milkdrop`), and
`visualizer` whether it draws. The command of that name goes to the screen's
next style, or turns a visualizer that is off on as it is. A remote shows the
button for it, with the style's name, in its now-playing view while it
controls a screen that reports a style; a screen that cannot draw the sound,
or is under reduced motion, reports none. Both are additions to protocol 1: a
screen that does not know the command ignores it, and a remote that does not
know the fields does too.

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
