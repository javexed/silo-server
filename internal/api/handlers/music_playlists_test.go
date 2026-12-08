package handlers

import (
	"errors"
	"fmt"
	"testing"

	"github.com/Silo-Server/silo-server/internal/catalog"
)

// A full playlist is the caller's to fix, at the tracks it names, not a
// server failure.
func TestPlaylistWriteErrorNamesAFullPlaylist(t *testing.T) {
	err := playlistWriteError(t.Context(), "pl", fmt.Errorf("adding: %w", catalog.ErrPlaylistFull))
	var apiErr *APIError
	if !errors.As(err, &apiErr) || apiErr.Field != "track_ids" {
		t.Fatalf("playlistWriteError(ErrPlaylistFull) = %#v, want a field error at track_ids", err)
	}
}
