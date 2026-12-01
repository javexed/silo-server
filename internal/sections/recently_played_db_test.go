package sections

import (
	"context"
	"os"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Silo-Server/silo-server/internal/catalog"
)

// A Recently Played row lists the albums whose tracks the profile itself
// played, the last played first and each once. Another profile's plays, and a
// library the row is not scoped to, stay out.
func TestRecentlyPlayedRollsTrackPlaysUpToTheProfilesAlbumsPostgres(t *testing.T) {
	dsn := os.Getenv("SILO_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("SILO_TEST_DATABASE_URL is not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("connect test database: %v", err)
	}
	t.Cleanup(pool.Close)

	prefix := "recent-played-" + uuid.NewString()[:8] + "-"
	var music, other, userID int
	for name, id := range map[string]*int{"music": &music, "other": &other} {
		if err := pool.QueryRow(ctx, `INSERT INTO media_folders (type, name, enabled) VALUES ('music', $1, true) RETURNING id`, prefix+name).Scan(id); err != nil {
			t.Fatalf("seed library: %v", err)
		}
	}
	if err := pool.QueryRow(ctx, `INSERT INTO users (username, email, password_hash, role) VALUES ($1, $2, '', 'user') RETURNING id`, prefix+"user", prefix+"user@example.test").Scan(&userID); err != nil {
		t.Fatalf("seed user: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE id = $1`, userID)
		_, _ = pool.Exec(context.Background(), `DELETE FROM media_items WHERE content_id LIKE $1`, prefix+"%")
		_, _ = pool.Exec(context.Background(), `DELETE FROM media_folders WHERE id = ANY($1)`, []int{music, other})
	})

	// Three albums in the row's library and one in another, each with one
	// track; "unplayed" has no play at all.
	older, newer, theirs, unplayed, elsewhere := prefix+"older", prefix+"newer", prefix+"theirs", prefix+"unplayed", prefix+"elsewhere"
	for album, library := range map[string]int{older: music, newer: music, theirs: music, unplayed: music, elsewhere: other} {
		if _, err := pool.Exec(ctx, `INSERT INTO media_items (content_id, type, title, status, genres) VALUES ($1, 'music_album', $1, 'matched', '{}'::text[])`, album); err != nil {
			t.Fatalf("seed album: %v", err)
		}
		if _, err := pool.Exec(ctx, `INSERT INTO media_item_libraries (content_id, media_folder_id, first_seen_at) VALUES ($1, $2, NOW())`, album, library); err != nil {
			t.Fatalf("seed membership: %v", err)
		}
		if _, err := pool.Exec(ctx, `INSERT INTO episodes (content_id, series_id, season_number, episode_number, title) VALUES ($1, $2, 1, 1, 'Track')`, album+"-t1", album); err != nil {
			t.Fatalf("seed track: %v", err)
		}
	}
	now := time.Now()
	plays := []struct {
		profile, album string
		at             time.Time
	}{
		{"p1", older, now.Add(-3 * time.Hour)},
		{"p1", newer, now.Add(-time.Hour)},
		{"p1", older, now.Add(-4 * time.Hour)}, // a second play of an album lists it once
		{"p1", elsewhere, now.Add(-time.Minute)},
		{"p2", theirs, now.Add(-time.Minute)},
	}
	for _, play := range plays {
		if _, err := pool.Exec(ctx, `INSERT INTO user_watch_history (id, user_id, profile_id, media_item_id, watched_at, completed, source)
			VALUES ($1, $2, $3, $4, $5, true, 'playback')`, uuid.NewString(), userID, play.profile, play.album+"-t1", play.at); err != nil {
			t.Fatalf("seed play: %v", err)
		}
	}

	row := ResolvedSection{ID: "recent", SectionType: SectionRecentlyPlayed, Title: "Row", ItemLimit: 20, Config: GeneratedHomeLibraryRecentConfig(music)}
	got, err := NewFetcher(pool).FetchOne(ctx, row, nil, nil, userID, "p1", catalog.AccessFilter{})
	if err != nil {
		t.Fatalf("FetchOne: %v", err)
	}
	if ids := contentIDs(got.Items); !slices.Equal(ids, []string{newer, older}) {
		t.Fatalf("Recently Played = %v, want [%s %s]", ids, newer, older)
	}
}
