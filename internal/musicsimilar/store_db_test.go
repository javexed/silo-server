package musicsimilar

import (
	"context"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// TestPostgresStoreDB checks the similar-artists copy against real rows: the
// artists that tracks name are due until asked about and again once the
// answer is old; a save replaces an artist's similar artists; a failed fetch
// records the attempt and keeps what was there. Set SILO_TEST_DATABASE_URL to
// a migrated disposable database.
func TestPostgresStoreDB(t *testing.T) {
	url := os.Getenv("SILO_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("SILO_TEST_DATABASE_URL is not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)

	stamp := time.Now().UnixNano()
	mbid := func(n int) string { return fmt.Sprintf("%08x-0000-4000-8000-%012x", n, stamp&0xffffffffffff) }
	series := fmt.Sprintf("msimilar-%d", stamp)
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM media_items WHERE content_id = $1`, series)
		_, _ = pool.Exec(ctx, `DELETE FROM music_similar_artist_fetches WHERE artist_mbid = ANY($1)`, []string{mbid(1), mbid(2)})
	})
	if _, err := pool.Exec(ctx, `INSERT INTO media_items (content_id, type, title) VALUES ($1, 'music_album', 'Album')`, series); err != nil {
		t.Fatal(err)
	}
	for n := 1; n <= 3; n++ {
		artist := mbid(min(n, 2)) // two tracks by the second artist
		if _, err := pool.Exec(ctx, `INSERT INTO episodes (content_id, series_id, season_number, episode_number, title, artist_mbid) VALUES ($1, $2, 1, $3, 'Track', $4)`,
			fmt.Sprintf("%s-%d", series, n), series, n, artist); err != nil {
			t.Fatal(err)
		}
	}
	store := NewPostgresStore(pool)
	due := func(before time.Time) map[string]bool {
		t.Helper()
		ids, err := store.DueArtists(ctx, before, 100000)
		if err != nil {
			t.Fatal(err)
		}
		mine := map[string]bool{}
		for _, id := range ids {
			if id == mbid(1) || id == mbid(2) {
				if mine[id] {
					t.Fatalf("artist %s is due twice", id)
				}
				mine[id] = true
			}
		}
		return mine
	}
	old := time.Now().Add(-time.Hour)
	if got := due(old); len(got) != 2 {
		t.Fatalf("before any fetch %d of the two artists are due", len(got))
	}

	if err := store.Save(ctx, mbid(1), []SimilarArtist{{MBID: mbid(8), Score: 1}, {MBID: mbid(9), Score: 0.5}}, true); err != nil {
		t.Fatal(err)
	}
	if err := store.Save(ctx, mbid(1), []SimilarArtist{{MBID: mbid(9), Score: 1}}, true); err != nil {
		t.Fatal(err)
	}
	kept := func() (n int) {
		t.Helper()
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM music_similar_artists WHERE artist_mbid = $1`, mbid(1)).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if kept() != 1 {
		t.Fatalf("a second save kept %d similar artists, want the 1 it named", kept())
	}
	if err := store.Save(ctx, mbid(1), nil, false); err != nil {
		t.Fatal(err)
	}
	if kept() != 1 {
		t.Fatalf("a failed fetch left %d similar artists, want the 1 kept", kept())
	}
	if got := due(old); got[mbid(1)] || !got[mbid(2)] {
		t.Fatalf("after a fetch of the first artist, due = %v; want only the second", got)
	}
	if got := due(time.Now().Add(time.Hour)); !got[mbid(1)] {
		t.Fatal("an artist whose answer is older than the cutoff is not due again")
	}
}
