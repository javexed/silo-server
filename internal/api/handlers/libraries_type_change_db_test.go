package handlers

import (
	"context"
	"errors"
	"net/http"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Silo-Server/silo-server/internal/catalog"
)

// A library cannot become a music library or stop being one: a music scan
// would take the files of the library's audiobooks or shows into albums and
// leave those items without files, and the other way round.
func TestLibraryTypeChangeToOrFromMusicIsRefusedDB(t *testing.T) {
	dsn := os.Getenv("SILO_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("SILO_TEST_DATABASE_URL is not set")
	}
	pool, err := pgxpool.New(t.Context(), dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	h := NewLibraryHandler(catalog.NewFolderRepository(pool), nil, nil, pool, nil)

	for _, tc := range []struct{ from, to string }{
		{"audiobooks", "music"},
		{"music", "podcasts"},
	} {
		var folder int
		if err := pool.QueryRow(t.Context(),
			`INSERT INTO media_folders(name,type) VALUES($1,$2) RETURNING id`,
			"type change guard "+tc.from, tc.from).Scan(&folder); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			_, _ = pool.Exec(context.WithoutCancel(t.Context()), `DELETE FROM media_folders WHERE id=$1`, folder)
		})

		_, err := h.UpdateLibrary(t.Context(), folder, 0, LibraryUpdateRequest{Type: new(tc.to)})
		var apiErr *APIError
		if !errors.As(err, &apiErr) || apiErr.Status != http.StatusBadRequest || apiErr.Field != "type" {
			t.Fatalf("%s to %s: got %v, want a validation error on type", tc.from, tc.to, err)
		}
		var stored string
		if err := pool.QueryRow(t.Context(), `SELECT type FROM media_folders WHERE id=$1`, folder).Scan(&stored); err != nil {
			t.Fatal(err)
		}
		if stored != tc.from {
			t.Fatalf("%s to %s: the library is now %q", tc.from, tc.to, stored)
		}
		// Sending the type a library already has is not a change.
		if _, err := h.UpdateLibrary(t.Context(), folder, 0, LibraryUpdateRequest{Type: new(tc.from), Name: new("type change guard renamed " + tc.from)}); err != nil {
			t.Fatalf("%s kept: %v", tc.from, err)
		}
	}
}
