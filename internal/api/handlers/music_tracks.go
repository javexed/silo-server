package handlers

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	"github.com/Silo-Server/silo-server/internal/artworkkey"
	"github.com/Silo-Server/silo-server/internal/catalog"
	"github.com/Silo-Server/silo-server/internal/imagesize"
)

// MusicTrackView is one track of a music album with its album's presigned
// cover.
type MusicTrackView struct {
	catalog.MusicTrack
	PosterURL string
}

// MusicTracksView is one page of music tracks.
type MusicTracksView struct {
	Tracks []MusicTrackView
	Next   *catalog.MusicTrackCursor
}

// MusicTracks answers one page of music tracks under the viewer's access,
// each with its album cover presigned. The query is already validated by the
// caller; a playlist's query comes with the access its tracks are read under.
func (h *CatalogHandler) MusicTracks(ctx context.Context, v ItemViewer, query catalog.MusicTracksQuery) (MusicTracksView, error) {
	if h == nil || h.itemsH == nil || h.itemsH.browseRepo == nil {
		return MusicTracksView{}, apiError(http.StatusInternalServerError, "internal_error", "Catalog is not configured")
	}
	result, err := catalog.ListMusicTracks(ctx, h.itemsH.browseRepo.Pool(), query, v.Access)
	if err != nil {
		if errors.Is(err, context.Canceled) {
			return MusicTracksView{}, err
		}
		slog.ErrorContext(ctx, "catalog: listing music tracks failed", "component", "api", "error", err)
		return MusicTracksView{}, apiError(http.StatusInternalServerError, "internal_error", "Failed to list music tracks")
	}
	return h.musicTracksView(ctx, v, result), nil
}

// musicTracksView presigns the album cover of each track of a listing.
func (h *CatalogHandler) musicTracksView(ctx context.Context, v ItemViewer, result catalog.MusicTracksResult) MusicTracksView {
	size := v.Access.ImageSizeFor(imagesize.SlotPoster)
	covers := make([][]string, 0, len(result.Tracks))
	for _, track := range result.Tracks {
		covers = append(covers, []string{track.PosterPath})
	}
	resolved := h.resolveCoverStackURLs(ctx, covers, size)
	view := MusicTracksView{Tracks: make([]MusicTrackView, 0, len(result.Tracks)), Next: result.Next}
	for _, track := range result.Tracks {
		view.Tracks = append(view.Tracks, MusicTrackView{
			MusicTrack: track,
			PosterURL:  resolved[sizedCardPath(track.PosterPath, artworkkey.ImagePoster, size)].URL,
		})
	}
	return view
}

// MusicRadio answers the tracks to play after the query's seeds under the
// viewer's access, each with its album cover presigned. The query is already
// validated by the caller.
func (h *CatalogHandler) MusicRadio(ctx context.Context, v ItemViewer, query catalog.MusicRadioQuery) (MusicTracksView, error) {
	if h == nil || h.itemsH == nil || h.itemsH.browseRepo == nil {
		return MusicTracksView{}, apiError(http.StatusInternalServerError, "internal_error", "Catalog is not configured")
	}
	result, err := catalog.MusicRadio(ctx, h.itemsH.browseRepo.Pool(), query, v.Access)
	if err != nil {
		if errors.Is(err, context.Canceled) {
			return MusicTracksView{}, err
		}
		slog.ErrorContext(ctx, "catalog: music radio failed", "component", "api", "error", err)
		return MusicTracksView{}, apiError(http.StatusInternalServerError, "internal_error", "Failed to build the radio")
	}
	return h.musicTracksView(ctx, v, result), nil
}
