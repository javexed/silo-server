package apiv2

import (
	"context"
	"errors"
	"net/http"

	catalogpkg "github.com/Silo-Server/silo-server/internal/catalog"
	"github.com/Silo-Server/silo-server/internal/imagesize"
)

// A music track's lyrics, as a scan read them from the track's file: its
// lyrics tag, or an .lrc file beside it. The server parses LRC, so that every
// client shows the same lines at the same times.

// MusicTrackLyricsInput is the getMusicTrackLyrics request.
type MusicTrackLyricsInput struct {
	TrackID ID `path:"track_id" doc:"The track's content id, as listMusicTracks answers it" example:"episode:kind-of-blue-1-1"`
}

// MusicLyricLine is one line of a track's lyrics.
type MusicLyricLine struct {
	StartMS *int   `json:"start_ms,omitempty" doc:"With synced lyrics: when the line is sung, in milliseconds from the start of the track. A line is current until the next one starts" example:"12500"`
	Text    string `json:"text" doc:"The line; empty for a pause between verses" example:"So what"`
}

// MusicTrackLyrics is a track's lyrics.
type MusicTrackLyrics struct {
	TrackID ID               `json:"track_id" example:"episode:kind-of-blue-1-1"`
	Synced  bool             `json:"synced" doc:"true when the lyrics came with LRC timestamps: every line then has start_ms, and the lines are in order of time"`
	Lines   []MusicLyricLine `json:"lines" nullable:"false" doc:"The lyrics line by line; empty, never null, for a track without lyrics"`
}

// MusicTrackLyricsOutput is the getMusicTrackLyrics response.
type MusicTrackLyricsOutput struct {
	Body MusicTrackLyrics
}

const opGetMusicTrackLyrics = "getMusicTrackLyrics"

func registerMusicLyrics(reg *Registry) {
	Register(reg, viewerOperation(humaOp(http.MethodGet, Prefix+"/catalog/music-tracks/{track_id}/lyrics", opGetMusicTrackLyrics, "catalog",
		"Read a music track's lyrics line by line, with each line's time when they are synced. A track without lyrics answers no lines.")),
		reg.getMusicTrackLyrics)
}

func (reg *Registry) getMusicTrackLyrics(ctx context.Context, in *MusicTrackLyricsInput) (*MusicTrackLyricsOutput, error) {
	svc, p := reg.catalogBrowse()
	if p != nil {
		return nil, p
	}
	viewer, p := reg.itemViewer(ctx, imagesize.Request{}, "", "")
	if p != nil {
		return nil, p
	}
	lyrics, err := svc.MusicTrackLyrics(ctx, viewer, string(in.TrackID))
	if err != nil {
		if errors.Is(err, catalogpkg.ErrMusicTrackNotFound) {
			return nil, NewProblem(TypeNotFound, "The track does not exist or is not visible to this profile.")
		}
		return nil, catalogProblem(err, "path.track_id")
	}
	body := MusicTrackLyrics{TrackID: in.TrackID, Synced: lyrics.Synced, Lines: make([]MusicLyricLine, 0, len(lyrics.Lines))}
	for _, line := range lyrics.Lines {
		out := MusicLyricLine{Text: line.Text}
		if lyrics.Synced {
			start := line.StartMS
			out.StartMS = &start
		}
		body.Lines = append(body.Lines, out)
	}
	return &MusicTrackLyricsOutput{Body: body}, nil
}
