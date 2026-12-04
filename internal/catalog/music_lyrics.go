package catalog

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// MusicLyricLine is one line of a track's lyrics.
type MusicLyricLine struct {
	// StartMS is when the line is sung, in milliseconds from the start of
	// the track; read only when the lyrics are synced.
	StartMS int
	// Text is the line; "" for a pause between verses.
	Text string
}

// MusicTrackLyrics is a track's lyrics as a player shows them.
type MusicTrackLyrics struct {
	// Synced is true when every line has its time.
	Synced bool
	// Lines is empty for a track without lyrics.
	Lines []MusicLyricLine
}

// ErrMusicTrackNotFound is answered for a track the viewer may not see, or
// that is not there.
var ErrMusicTrackNotFound = errors.New("music track not found")

// GetMusicTrackLyrics reads the lyrics a scan stored for a track, parsed into
// lines. A track is visible when its album is, as in ListMusicTracks; one
// that is not answers ErrMusicTrackNotFound, and one without lyrics answers
// no lines.
func GetMusicTrackLyrics(ctx context.Context, pool *pgxpool.Pool, trackID string, filter AccessFilter) (MusicTrackLyrics, error) {
	if pool == nil {
		return MusicTrackLyrics{}, errors.New("music lyrics: no database pool")
	}
	visible, err := ListMusicTracks(ctx, pool, MusicTracksQuery{TrackIDs: []string{trackID}, Limit: 1}, filter)
	if err != nil {
		return MusicTrackLyrics{}, err
	}
	if len(visible.Tracks) == 0 {
		return MusicTrackLyrics{}, ErrMusicTrackNotFound
	}
	var text string
	err = pool.QueryRow(ctx, `SELECT lyrics FROM music_track_lyrics WHERE episode_id = $1`, trackID).Scan(&text)
	if errors.Is(err, pgx.ErrNoRows) {
		return MusicTrackLyrics{Lines: []MusicLyricLine{}}, nil
	}
	if err != nil {
		return MusicTrackLyrics{}, fmt.Errorf("reading music lyrics: %w", err)
	}
	return ParseMusicLyrics(text), nil
}

// LRC, the format of synced lyrics: a line starts with one or more
// timestamps, "[mm:ss.xx]", and a file may open with tags such as
// "[ti:Title]" and "[offset:+250]".
var (
	lrcTimestamp = regexp.MustCompile(`^\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]`)
	lrcTag       = regexp.MustCompile(`^\[([A-Za-z#][A-Za-z_ ]*):(.*)\]$`)
	// lrcWordTime is a word's own timestamp in "enhanced" LRC, "<00:12.34>".
	lrcWordTime = regexp.MustCompile(`<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>`)
)

// ParseMusicLyrics turns stored lyrics into lines. Text with LRC timestamps
// is synced: each timestamp of a line gives the line once at that time, an
// offset tag shifts them all, the other tags and words' own timestamps are
// dropped, and the lines come in order of time. Any other text is given line
// by line as it is written.
func ParseMusicLyrics(text string) MusicTrackLyrics {
	lyrics := MusicTrackLyrics{Lines: []MusicLyricLine{}}
	if strings.TrimSpace(text) == "" {
		return lyrics
	}
	rows := strings.Split(text, "\n")
	var synced []MusicLyricLine
	offset := 0
	for _, row := range rows {
		line := strings.TrimSpace(row)
		var times []int
		for {
			match := lrcTimestamp.FindStringSubmatch(line)
			if match == nil {
				break
			}
			times = append(times, lrcMilliseconds(match[1], match[2], match[3]))
			line = strings.TrimSpace(line[len(match[0]):])
		}
		if len(times) == 0 {
			if tag := lrcTag.FindStringSubmatch(line); tag != nil && strings.EqualFold(strings.TrimSpace(tag[1]), "offset") {
				// A positive offset shows the lyrics sooner.
				if shift, err := strconv.Atoi(strings.TrimSpace(tag[2])); err == nil {
					offset = shift
				}
			}
			continue
		}
		line = strings.TrimSpace(lrcWordTime.ReplaceAllString(line, ""))
		for _, at := range times {
			synced = append(synced, MusicLyricLine{StartMS: at, Text: line})
		}
	}
	if len(synced) == 0 {
		for _, row := range rows {
			lyrics.Lines = append(lyrics.Lines, MusicLyricLine{Text: strings.TrimSpace(row)})
		}
		return lyrics
	}
	for i := range synced {
		synced[i].StartMS = max(0, synced[i].StartMS-offset)
	}
	slices.SortStableFunc(synced, func(a, b MusicLyricLine) int { return a.StartMS - b.StartMS })
	lyrics.Synced, lyrics.Lines = true, synced
	return lyrics
}

// lrcMilliseconds reads a timestamp's minutes, seconds and fraction. The
// fraction is hundredths in most files and thousandths in some.
func lrcMilliseconds(minutes, seconds, fraction string) int {
	m, _ := strconv.Atoi(minutes)
	s, _ := strconv.Atoi(seconds)
	ms := 0
	if fraction != "" {
		f, _ := strconv.Atoi(fraction)
		switch len(fraction) {
		case 1:
			ms = f * 100
		case 2:
			ms = f * 10
		default:
			ms = f
		}
	}
	return (m*60+s)*1000 + ms
}

// musicLyricLineSeconds is how long the last line of synced lyrics stays up,
// and the longest any line does: a line's own end is the next line's start.
const musicLyricLineSeconds = 10

// MusicLyricsWebVTT writes synced lyrics as a WebVTT subtitle: a cue per
// line, from its time until the next line's, at most ten seconds, and none
// for a pause. It answers nil for lyrics that are not synced, which have no
// times to show them at.
func MusicLyricsWebVTT(lyrics MusicTrackLyrics) []byte {
	if !lyrics.Synced {
		return nil
	}
	var b strings.Builder
	b.WriteString("WEBVTT\n")
	for i, line := range lyrics.Lines {
		if line.Text == "" {
			continue
		}
		end := line.StartMS + musicLyricLineSeconds*1000
		if i+1 < len(lyrics.Lines) && lyrics.Lines[i+1].StartMS > line.StartMS {
			end = min(end, lyrics.Lines[i+1].StartMS)
		}
		// "-->" would end the cue's text, and "<" and "&" start markup.
		text := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;").Replace(line.Text)
		fmt.Fprintf(&b, "\n%s --> %s\n%s\n", webVTTTime(line.StartMS), webVTTTime(end), text)
	}
	return []byte(b.String())
}

func webVTTTime(ms int) string {
	return fmt.Sprintf("%02d:%02d:%02d.%03d", ms/3600000, ms/60000%60, ms/1000%60, ms%1000)
}
