# A music track's cover as video

The native apps (Android, Android TV, iPhone, iPad, Apple TV, Mac) have no
music player. They list a track as an episode of its album and play it in
their video player, which shows a black screen for a file without a picture.
For those apps the server answers a track's playback start with a stream that
has one: the album's cover, still, with the track's audio, and the track's
synced lyrics as a subtitle. The web client and Silo Music keep playing the
file in their audio player.

Nothing in the apps changes, and nothing is asked of them that they do not do
for a film: they read an HLS stream and a WebVTT sidecar the plan names.

## Who gets it

All of these hold for a start, and for every replan of its session:

- The server setting `playback.music_cover_video` is on (it is by default;
  Admin, Playback, Transcoding).
- The file is a music track (`MediaFile.IsMusicTrack`). Audiobooks and podcasts
  are untouched.
- The request names a client in `X-Silo-Client` that is not `Silo Web`. The
  apps send `Silo Android TV`, `Silo Android`, `Silo iPhone`, `Silo iPad`,
  `Silo Apple TV` or `Silo Mac`.
- The request's `hls` delivery is enabled and lists `h264` among its
  `video_codecs`. A client that sends an audio player's capabilities, as the
  Apple apps' audiobook player does, lists no video codec and keeps audio.
- Video transcoding is allowed for the server and the viewer, an H.264
  encoder is available, the track's length is known, and no bitrate cap
  binds.

Otherwise the track plans as any audio-only file does.

## The plan

`musicCoverCandidate` (`internal/playback/music_cover.go`) is tried before the
audio-only routes. Its plan is an encoded transcode like any other:

| Field | Value |
| --- | --- |
| `delivery` | `server_transcode_hls` |
| `decision_reason` | `music_cover_video` |
| `effective_recipe` | `h264`, 1280x720, 1 frame a second, SDR; the audio below |
| `transformations` | `video_to_h264`, and `audio_to_aac` when the audio is converted |
| `timeline` | complete from zero, `can_seek_anywhere` |
| `source` | the track's file, which has no video |

The audio is copied when it is AAC or MP3 and the client's `hls` delivery
decodes it; any other codec (FLAC, ALAC, Opus, Vorbis) is encoded to AAC at
256 kbit/s, since the stream's MPEG-TS segments do not carry it. The iPhone's
HLS player takes no MP3, so there an MP3 is converted too.

A cover video that cannot start, because the viewer's transcode limit is
reached or FFmpeg fails, falls back to the audio route in the same start, as
a refused surround conversion does (`replanWithoutSurroundConversionV3`). A
client that reports the stream failed gets the audio route from its
`failure_recovery` replan, because the cover plan's attempt key is then among
the attempted ones.

## The stream

The run is a transcode session (`PlayTranscode`) with its own FFmpeg command,
`buildMusicCoverHLSArgs`, chosen by `TranscodeOpts.MusicCover` the way
`AudiobookFiles` chooses the audiobook one. Its segments, playlist, timestamp
policy, seek restarts, pruning and cleanup are the transcoder's own.
Its recipe card is a transcode's with `audio_only` set, which is what a
reconstructed run reads the cover video from.

```
ffmpeg -itsoffset <seek> -t <rest>
       -f image2 -pattern_type none -protocol_whitelist file
       -loop 1 -framerate 1 -i <output dir>/cover.<jpg|png|webp>
       -ss <seek> -i <track>
       -map 0:v:0 -map 1:a:0 -copyts
       -vf scale=-2:560,pad=1280:720:(ow-iw)/2:40:color=0x181818,format=yuv420p
       -c:v libx264 -preset veryfast -tune stillimage -crf 28 -bf 0 -r 1
       -force_key_frames expr:gte(t,n_forced*2)
       -c:a copy | -c:a aac -b:a 256k
       -f hls -hls_time 2 -hls_segment_type mpegts ...
```

- The picture is a 16:9 frame with the cover in its upper part, 560 pixels
  high, so that subtitles drawn at the foot of the frame stand under the
  cover.
- One frame a second, with a keyframe at each two-second segment. Android's
  player restarts a stream whose picture has not moved for five seconds after
  a pause, so the rate is not lower.
- No B-frames. At this rate their reordering puts each picture two seconds
  ahead of its sound in the segments.
- The image input is bounded with `-t` to the rest of the track and shifted
  to the seek position. `-shortest` alone never ends a stream whose audio is
  copied.
- Software encoding, whatever the server's hardware setting. A track costs a
  few seconds of one core in all (see below), less than opening a hardware
  encoder would, and it takes no hardware encode slot from a film.

The handler (`musicCoverOptsV3`, `internal/api/handlers/playback_music_cover.go`)
reads the album's poster from the assets store and writes it into the run's
output directory, where seek restarts find it and the session's cleanup
removes it. An album without a cover the server keeps gets a plain dark frame
from FFmpeg's `color` source.

The cover is written as `cover.jpg`, `cover.png` or `cover.webp`, by the type
its bytes show (`WriteMusicCoverImage`, `internal/playback/music_cover.go`),
and a cover of any other type is not written: the track gets the plain frame.
FFmpeg is told to read it with the image2 reader, which picks the decoder by
the extension, not to treat its path as a pattern (a `%` in the output
directory's path), and to open files only. An image is never probed for
another format.

The image is on this server's disk, so a pooled transcode node is never given
the run; with no local execution allowed, the start falls back to audio.

## Lyrics

The apps show subtitles from the plan's inventory, and require each row to be
a sidecar with a URL. So a track's synced lyrics become what the server
already serves that way: a stored subtitle of the track's file
(`downloaded_subtitles`, provider `lyrics`, format `vtt`, labelled "Lyrics").
`MusicCoverStore.SyncLyricsSubtitle` writes it at a start that may play as
cover video, from `music_track_lyrics`, and replaces it when the lyrics
changed. `catalog.MusicLyricsWebVTT` makes the cues: one per line, until the
next line starts, ten seconds at most, none for a pause. The language is
detected from the text, for the apps' own subtitle preferences.

Plain lyrics, which have no times, make no subtitle. They stay in
`getMusicTrackLyrics` for the clients that show lyrics as text.

When a start names no subtitle, the server selects the lyrics, and the plan
carries them as its selected subtitle (`mode: render`, a WebVTT `artifact`).
A start cannot say "off" other than by naming nothing, so the server cannot
tell a viewer who wants no lyrics from an app that asked for none; the apps
settle it themselves after the plan arrives, from the profile's subtitle
mode and language, and the viewer turns lyrics off or on in the player's
subtitle menu, which is a `track_change` replan.

The stored subtitle is an ordinary one: it is listed with the file's
subtitles, can be retimed, and goes when the file does.

## Sessions

The session is the client's own, started and reported as for any stream.
Progress, stop, the one history row per play, and no resume position are
decided by the file being a music track, not by the route, so they are as for
audio. The session counts as a transcode: it shows as one in the admin's
activity, and counts against a viewer's transcode limit.

## Cost

Measured in the dev stack on eight cores, software x264, a 600 pixel cover:

| Track | CPU time | Wall time |
| --- | --- | --- |
| MP3, 4 min 9 s, audio copied | 4.6 s | 2.5 s |
| FLAC, 2 min 25 s, audio to AAC | 7.3 s | 3.4 s |

FFmpeg runs ahead of the player as fast as it can, so the cost is a short
burst at the start of a track, not a load for its length. The picture adds
about 430 kbit/s to the stream.

## Not verified

No native app was run against this. The start requests the checks send were
written from the apps' public source. Whether a given app shows the lyrics
without being asked depends on that app's subtitle preferences.
