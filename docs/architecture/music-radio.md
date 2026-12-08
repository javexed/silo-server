# Music radio

A radio answers one question: which tracks of the library should play after
these? It serves "Start radio" on a track, an album or an artist, and what
plays on when a queue ends. Commands assume the repository root is the cwd.

## The request

`queryMusicRadio` (`POST /api/v2/catalog/music-radio`) is a read. The server
keeps no radio and no session: each call names its seeds, what the client has
queued (`exclude_track_ids`), the last tracks of the queue (`after_track_ids`)
and the tracks the listener skipped early (`skipped_track_ids`), and gets the
next tracks back in the shape `listMusicTracks` answers. Calls spend the
`music_radio` rate limit, per client IP (60 a minute, bursts of 20), and get
`429` with `Retry-After` beyond it. A client that wants a
radio that never ends calls again as its queue runs low. Repeating a call
answers another selection: every score has a random part.

## Scoring

`internal/catalog/music_radio.go` reads the seeds, then up to 3,000 candidate
tracks that resemble them in some way, scores each, and orders the answer. A
candidate's score is the sum of the parts below; the weights are constants at
the top of that file.

| Part | Weight | From |
|---|---|---|
| Similar artist, times how similar | 4.0 | `music_similar_artists`, by the track's `artist_mbid` |
| Shared genres | 3.0 | `episodes.genres`, normalized at scan time |
| Same artist as a seed | 2.5 | artist name or `artist_mbid` |
| Played close to a seed by this profile | 2.0 | `user_watch_history`, within 30 minutes, saturating at 3 |
| Close in year | 1.0 | album year, fading to 0 at 20 years apart |
| Liked track; track by a liked artist | 1.0; 0.5 | favorites |
| Played before by this profile | 0.5 | saturating at 5 plays |
| By an artist skipped early this session | −4.0 | `skipped_track_ids` |
| In a genre skipped early this session | −1.5 | `skipped_track_ids` |
| Random | 0 to 1.0 | so the same seeds vary |

A seed is tracks, an album, an artist or a genre. For an artist or a genre the
seeds are up to 200 of its tracks, picked at random.

Never answered: seed tracks and the tracks of a seed album (they were just
heard), `exclude_track_ids`, a track without a file the viewer can play, and a track this profile played in the last three
hours. The answer is ordered by score, except that no artist has more than two
tracks in a row, counting `after_track_ids`, or more than a fifth of one
answer. An artist's radio and a genre's play their own tracks under the same
limits, so the artist a radio is named after is heard in it without filling
it. Access is the viewer's: libraries, maturity limits and playback
quality apply as in `listMusicTracks`. Loose tracks take part like any other.

A profile's plays and likes are watch state. An API key whose scopes lack
`watch:read` gets a radio without them (`WithoutHistory`): the parts from
plays and likes score nothing, and no track is held back as just played, as
`listMusicAlbums` answers such a key albums without play counts.

When fewer tracks resemble the seeds than were asked for (untagged files in a
library nobody has played yet), or they are by so few artists that one would
get more than its share of the answer, the radio fills up from the whole
library, so it always plays and stays mixed.

## Genres

The scanner normalizes a file's genre tag when it stores it
(`internal/scanner/music_tags.go`): split on `/`, `;`, `,` and `|`,
lower-cased, a leading "general" dropped, placeholder values ("unknown",
"other") and bare numbers dropped, and a short built-in list of synonyms
folded ("prog" is "progressive rock"). A genre the list does not know is kept
as tagged.

## Similar artists

Genres and plays are the library's own. Which artists are similar is not
something a library knows, so it comes from outside, and that is optional:

- `internal/musicsimilar` holds a `Source` interface (one call: the artists
  similar to one MusicBrainz artist ID), the ListenBrainz implementation, and
  the store.
- The `refresh_music_similar_artists` task asks the source about each
  `artist_mbid` that tracks name, one request a second, and keeps up to 60
  similar artists per artist in `music_similar_artists`. An answer is kept for
  30 days; an artist the source failed for is asked again after the same
  interval. The task runs daily and stops for the day when the source answers
  429 or 503.
- A radio reads the stored rows only. No request on the playback path leaves
  the server, and a radio without stored rows scores on the other parts.

The source is off by default. Two environment variables configure it:

| Variable | Meaning |
|---|---|
| `SILO_MUSIC_SIMILAR_ARTISTS` | `listenbrainz` turns the fetch on. Unset, the server asks no one. |
| `SILO_MUSIC_SIMILAR_ARTISTS_PROXY` | An HTTP proxy (`http://host:port`) for these requests alone. The client has its own transport and ignores the process's proxy environment, so no other outbound request is affected. |

A request to ListenBrainz carries one MusicBrainz artist ID and a
`User-Agent` naming the software. It carries no account, no listening data,
and nothing about the library or the server. Both similar-artists tables are
server state in a backup: a restored server fetches again as answers age.

ListenBrainz is in core behind `Source` for now. The core/plugin rule puts
services with many possible implementations behind plugins, and similar
artists are such a service (Last.fm, a local model); a metadata plugin
capability is the place for it, and `Source` is the seam it would fill.
