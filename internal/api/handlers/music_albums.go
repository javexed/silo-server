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

// MusicAlbumView is one music album with its presigned cover.
type MusicAlbumView struct {
	catalog.MusicAlbum
	PosterURL string
}

// MusicAlbumsView is one page of music albums.
type MusicAlbumsView struct {
	Albums []MusicAlbumView
	Next   *catalog.MusicAlbumCursor
}

// MusicAlbums answers one page of music albums under the viewer's access,
// each with its cover presigned. The query is already validated by the caller.
func (h *CatalogHandler) MusicAlbums(ctx context.Context, v ItemViewer, query catalog.MusicAlbumsQuery) (MusicAlbumsView, error) {
	if h == nil || h.itemsH == nil || h.itemsH.browseRepo == nil {
		return MusicAlbumsView{}, apiError(http.StatusInternalServerError, "internal_error", "Catalog is not configured")
	}
	result, err := catalog.ListMusicAlbums(ctx, h.itemsH.browseRepo.Pool(), query, v.Access)
	if err != nil {
		if errors.Is(err, context.Canceled) {
			return MusicAlbumsView{}, err
		}
		slog.ErrorContext(ctx, "catalog: listing music albums failed", "component", "api", "error", err)
		return MusicAlbumsView{}, apiError(http.StatusInternalServerError, "internal_error", "Failed to list music albums")
	}
	size := v.Access.ImageSizeFor(imagesize.SlotPoster)
	covers := make([][]string, 0, len(result.Albums))
	for _, album := range result.Albums {
		covers = append(covers, []string{album.PosterPath})
	}
	resolved := h.resolveCoverStackURLs(ctx, covers, size)
	view := MusicAlbumsView{Albums: make([]MusicAlbumView, 0, len(result.Albums)), Next: result.Next}
	for _, album := range result.Albums {
		view.Albums = append(view.Albums, MusicAlbumView{
			MusicAlbum: album,
			PosterURL:  resolved[sizedCardPath(album.PosterPath, artworkkey.ImagePoster, size)].URL,
		})
	}
	return view, nil
}
