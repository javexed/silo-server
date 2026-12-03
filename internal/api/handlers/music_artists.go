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

// MusicArtistView is one album artist of a music library.
type MusicArtistView struct {
	PersonID   int64
	Name       string
	AlbumCount int
	// PosterURLs are presigned album covers for a stack; empty, never nil.
	PosterURLs []string
	// PlayCount is the profile's plays of the artist's albums, when the
	// query sorted by them.
	PlayCount int
	// Similar are other album artists like this one, when the query read
	// them.
	Similar []catalog.MusicSimilarArtist
}

// MusicArtistsView is one page of a music library's album artists.
type MusicArtistsView struct {
	Artists    []MusicArtistView
	Next       *catalog.MusicArtistCursor
	Total      int
	TotalExact bool
}

// MusicArtists answers one page of the album artists of a music library,
// each with its album count and presigned covers. The query is already
// validated by the caller.
func (h *CatalogHandler) MusicArtists(ctx context.Context, v ItemViewer, query catalog.MusicArtistsQuery) (MusicArtistsView, error) {
	if h == nil || h.itemsH == nil || h.itemsH.browseRepo == nil {
		return MusicArtistsView{}, apiError(http.StatusInternalServerError, "internal_error", "Catalog is not configured")
	}
	result, err := catalog.ListMusicArtists(ctx, h.itemsH.browseRepo.Pool(), query, v.Access)
	if err != nil {
		if errors.Is(err, context.Canceled) {
			return MusicArtistsView{}, err
		}
		slog.ErrorContext(ctx, "catalog: listing music artists failed", "component", "api", "library_id", query.LibraryID, "error", err)
		return MusicArtistsView{}, apiError(http.StatusInternalServerError, "internal_error", "Failed to list music artists")
	}
	size := v.Access.ImageSizeFor(imagesize.SlotPoster)
	stacks := make([][]string, 0, len(result.Artists))
	for _, artist := range result.Artists {
		stacks = append(stacks, artist.PosterPaths)
	}
	resolved := h.resolveCoverStackURLs(ctx, stacks, size)
	view := MusicArtistsView{
		Artists:    make([]MusicArtistView, 0, len(result.Artists)),
		Next:       result.Next,
		Total:      result.Total,
		TotalExact: result.TotalExact,
	}
	for _, artist := range result.Artists {
		urls := make([]string, 0, len(artist.PosterPaths))
		for _, path := range artist.PosterPaths {
			if url := resolved[sizedCardPath(path, artworkkey.ImagePoster, size)].URL; url != "" {
				urls = append(urls, url)
			}
		}
		view.Artists = append(view.Artists, MusicArtistView{
			PersonID: artist.PersonID, Name: artist.Name, AlbumCount: artist.AlbumCount, PosterURLs: urls, PlayCount: artist.PlayCount,
			Similar: artist.Similar,
		})
	}
	return view, nil
}

// MusicGenres lists the genres of the music tracks the viewer may see, the
// one with the most tracks first. libraryID 0 covers every library.
func (h *CatalogHandler) MusicGenres(ctx context.Context, v ItemViewer, libraryID, limit int) ([]catalog.MusicGenre, error) {
	if h == nil || h.itemsH == nil || h.itemsH.browseRepo == nil {
		return nil, apiError(http.StatusInternalServerError, "internal_error", "Catalog is not configured")
	}
	genres, err := catalog.ListMusicGenres(ctx, h.itemsH.browseRepo.Pool(), libraryID, limit, v.Access)
	if err != nil {
		if errors.Is(err, context.Canceled) {
			return nil, err
		}
		slog.ErrorContext(ctx, "catalog: listing music genres failed", "component", "api", "library_id", libraryID, "error", err)
		return nil, apiError(http.StatusInternalServerError, "internal_error", "Failed to list music genres")
	}
	return genres, nil
}
