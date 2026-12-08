package catalog

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Silo-Server/silo-server/internal/collectionutil"
	"github.com/Silo-Server/silo-server/internal/userstore"
)

// musicTracksFixture is a music library the viewer may see and one it may
// not, with albums and tracks in each. Every inserted row is removed on
// completion.
type musicTracksFixture struct {
	pool   *pgxpool.Pool
	prefix string
	userID int
	// library is the library the limited viewer may see.
	library int
	// viewer is profile p1 limited to library.
	viewer AccessFilter
}

func (f musicTracksFixture) id(name string) string { return f.prefix + "-" + name }

// titles lists one page of q under filter as track titles.
func (f musicTracksFixture) titles(t *testing.T, q MusicTracksQuery, filter AccessFilter) ([]string, MusicTracksResult) {
	t.Helper()
	result, err := ListMusicTracks(t.Context(), f.pool, q, filter)
	if err != nil {
		t.Fatal(err)
	}
	out := make([]string, 0, len(result.Tracks))
	for _, track := range result.Tracks {
		out = append(out, track.Title)
	}
	return out, result
}

func expectTitles(t *testing.T, what string, got, want []string) {
	t.Helper()
	if len(got) == 0 && len(want) == 0 {
		return
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("%s: got %v, want %v", what, got, want)
	}
}

func newMusicTracksFixture(t *testing.T) musicTracksFixture {
	t.Helper()
	pool := newBatchEquivTestPool(t)
	ctx := t.Context()
	prefix := fmt.Sprintf("mtracks-%d", time.Now().UnixNano())
	var library, hidden, userID int
	for _, row := range []struct {
		name string
		id   *int
	}{{prefix, &library}, {prefix + "-hidden", &hidden}} {
		if err := pool.QueryRow(ctx, `INSERT INTO media_folders (type, name, enabled) VALUES ('music', $1, true) RETURNING id`, row.name).Scan(row.id); err != nil {
			t.Fatal(err)
		}
	}
	if err := pool.QueryRow(ctx, `INSERT INTO users (username, role) VALUES ($1, 'user') RETURNING id`, prefix).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	personID := time.Now().UnixNano()
	t.Cleanup(func() {
		ctx := context.Background()
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, userID)
		_, _ = pool.Exec(ctx, `DELETE FROM media_files WHERE media_folder_id = ANY($1)`, []int{library, hidden})
		_, _ = pool.Exec(ctx, `DELETE FROM media_items WHERE content_id LIKE $1`, prefix+"-%")
		_, _ = pool.Exec(ctx, `DELETE FROM people WHERE id = $1`, personID)
		_, _ = pool.Exec(ctx, `DELETE FROM media_folders WHERE id = ANY($1)`, []int{library, hidden})
	})
	batchEquivExec(t, pool, `INSERT INTO people (id, name) VALUES ($1, 'Tom Waits')`, personID)
	id := func(name string) string { return prefix + "-" + name }
	addAlbum := func(name, title string, folder int) {
		t.Helper()
		batchEquivExec(t, pool, `INSERT INTO media_items (content_id, type, title, sort_title, poster_path) VALUES ($1, 'music_album', $2, $2, $3)`, id(name), title, name+".jpg")
		batchEquivExec(t, pool, `INSERT INTO media_item_libraries (content_id, media_folder_id) VALUES ($1, $2)`, id(name), folder)
		batchEquivExec(t, pool, `INSERT INTO item_people (id, content_id, person_id, kind) VALUES ($1, $2, $3, 10)`, time.Now().UnixNano(), id(name), personID)
	}
	addTrack := func(album, name, title, artist string, number, folder, seconds int) {
		t.Helper()
		batchEquivExec(t, pool, `INSERT INTO episodes (content_id, series_id, season_number, episode_number, title, artist) VALUES ($1, $2, 1, $3, $4, $5)`,
			id(name), id(album), number, title, artist)
		batchEquivExec(t, pool, `INSERT INTO episode_libraries (episode_id, media_folder_id) VALUES ($1, $2)`, id(name), folder)
		if seconds > 0 {
			batchEquivExec(t, pool, `INSERT INTO media_files (content_id, episode_id, media_folder_id, file_path, duration) VALUES ($1, $2, $3, $4, $5)`,
				id(album), id(name), folder, "/"+id(name)+".flac", seconds)
		}
	}
	addAlbum("rain", "Rain Dogs", library)
	addAlbum("lilith", "Lilith Fair", library)
	addAlbum("secret", "Secret", hidden)
	addTrack("rain", "clap", "Clap Hands", "", 2, library, 227)
	addTrack("rain", "rain", "Rain Dogs", "", 9, library, 176)
	addTrack("rain", "time", "Time", "", 11, library, 0)
	addTrack("lilith", "rainy", "Rain Dogs Reprise", "Paula Cole", 1, library, 200)
	addTrack("secret", "hidden", "Rain Dogs Live", "", 1, hidden, 100)

	return musicTracksFixture{
		pool: pool, prefix: prefix, userID: userID, library: library,
		viewer: AccessFilter{UserID: userID, ProfileID: "p1", AllowedLibraryIDs: []int{library}},
	}
}

// TestMusicTracksDB checks the music tracks listing against real rows: a
// title search's matches and order, the artist and file a track carries,
// cursor pages, a profile's favorite tracks newest first, and tracks of a
// library the viewer may not see left out. Set SILO_TEST_DATABASE_URL to a
// migrated disposable database.
func TestMusicTracksDB(t *testing.T) {
	f := newMusicTracksFixture(t)
	pool, userID, library, viewer := f.pool, f.userID, f.library, f.viewer
	const profile = "p1"
	titles := func(q MusicTracksQuery, filter AccessFilter) ([]string, MusicTracksResult) {
		t.Helper()
		return f.titles(t, q, filter)
	}

	// A search matches every word, the last as a prefix, and lists the
	// shortest title first; the hidden library's track is not found.
	got, result := titles(MusicTracksQuery{Search: "rain do"}, viewer)
	expectTitles(t, "search rain do", got, []string{"Rain Dogs", "Rain Dogs Reprise"})
	if first := result.Tracks[0]; first.Artist != "Tom Waits" || first.AlbumTitle != "Rain Dogs" || first.FileID == 0 ||
		first.DurationSeconds != 176 || first.LibraryID != library || first.TrackNumber != 9 || first.PosterPath != "rain.jpg" {
		t.Fatalf("search hit: got %+v, want Tom Waits's Rain Dogs track 9 with its file", first)
	}
	if second := result.Tracks[1]; second.Artist != "Paula Cole" {
		t.Fatalf("a track that names its artist: got %q, want Paula Cole", second.Artist)
	}
	got, _ = titles(MusicTracksQuery{Search: "rain do"}, AccessFilter{})
	expectTitles(t, "search without library limits", got, []string{"Rain Dogs", "Rain Dogs Live", "Rain Dogs Reprise"})
	got, _ = titles(MusicTracksQuery{Search: "!!"}, viewer)
	expectTitles(t, "search with no words", got, nil)

	// Every track by title, one a page; a track without a file is listed
	// with none.
	var paged []string
	var after *MusicTrackCursor
	for range 5 {
		got, result := titles(MusicTracksQuery{Limit: 1, After: after}, viewer)
		paged = append(paged, got...)
		if len(got) == 1 && got[0] == "Time" && result.Tracks[0].FileID != 0 {
			t.Fatalf("a track with no file: got file %d, want none", result.Tracks[0].FileID)
		}
		if after = result.Next; after == nil {
			break
		}
	}
	expectTitles(t, "by title, one a page", paged, []string{"Clap Hands", "Rain Dogs", "Rain Dogs Reprise", "Time"})

	// Favorites are the profile's own, newest first.
	for i, favorite := range []struct{ profile, track string }{{profile, "clap"}, {profile, "time"}, {profile, "hidden"}, {"p2", "rain"}} {
		batchEquivExec(t, pool, `INSERT INTO user_favorites (user_id, profile_id, media_item_id, added_at) VALUES ($1, $2, $3, now() + $4 * interval '1 second')`,
			userID, favorite.profile, f.id(favorite.track), i)
	}
	got, _ = titles(MusicTracksQuery{Source: MusicTracksFavorites}, viewer)
	expectTitles(t, "favorites", got, []string{"Time", "Clap Hands"})

}

// TestPlaylistTracksDB checks a playlist's track writes against real rows:
// appends keep their order and skip a track already there, a viewer orders
// the tracks it sees and the rest follow, a removal, the count a limited
// viewer gets, and that none of it touches the playlist's whole-title
// members, a manual collection or an Audiobookshelf playlist. Set
// SILO_TEST_DATABASE_URL to a migrated disposable database.
func TestPlaylistTracksDB(t *testing.T) {
	f := newMusicTracksFixture(t)
	pool, userID, viewer, prefix, id := f.pool, f.userID, f.viewer, f.prefix, f.id
	ctx := t.Context()
	const profile = "p1"
	// A playlist: appended in order, a repeat adds nothing, the album's
	// whole-title membership is left alone.
	const playlist, manual, absPlaylist = "pl", "manual", "abs"
	for _, c := range []struct {
		id, kind string
		native   bool
	}{{playlist, PlaylistCollectionType, true}, {manual, "manual", true}, {absPlaylist, PlaylistCollectionType, false}} {
		batchEquivExec(t, pool, `INSERT INTO user_personal_collections (id, user_id, profile_id, creator_profile_id, name, collection_type, native) VALUES ($1, $2, $3, $3, $1, $4, $5)`,
			prefix+c.id, userID, profile, c.kind, c.native)
	}
	batchEquivExec(t, pool, `INSERT INTO user_personal_collection_items (user_id, collection_id, media_item_id) VALUES ($1, $2, $3)`, userID, prefix+playlist, id("rain"))
	ref := func(album, track string) PlaylistTrackRef {
		return PlaylistTrackRef{TrackID: id(track), AlbumID: id(album)}
	}
	add := func(want int, refs ...PlaylistTrackRef) {
		t.Helper()
		added, err := AddPlaylistTracks(ctx, pool, userID, prefix+playlist, refs)
		if err != nil || added != want {
			t.Fatalf("add %v: added %d, err %v; want %d", refs, added, err, want)
		}
	}
	listed := func(filter AccessFilter) []string {
		t.Helper()
		got, _ := f.titles(t, MusicTracksQuery{Source: MusicTracksPlaylist, CollectionID: prefix + playlist}, filter)
		return got
	}
	add(2, ref("rain", "time"), ref("lilith", "rainy"))
	add(2, ref("lilith", "rainy"), ref("rain", "clap"), ref("secret", "hidden"))
	expectTitles(t, "playlist after two adds", listed(AccessFilter{UserID: userID}), []string{"Time", "Rain Dogs Reprise", "Clap Hands", "Rain Dogs Live"})
	expectTitles(t, "playlist as the limited viewer", listed(viewer), []string{"Time", "Rain Dogs Reprise", "Clap Hands"})
	counts, err := CountPlaylistTracks(ctx, pool, userID, []string{prefix + playlist}, viewer)
	if err != nil || counts[prefix+playlist] != 3 {
		t.Fatalf("playlist count for the limited viewer: got %v, err %v; want 3", counts, err)
	}

	// The limited viewer orders the tracks it sees; the one it cannot see
	// follows. An order naming a stranger or a track twice changes nothing.
	reorder := func(tracks ...string) error {
		ids := make([]string, 0, len(tracks))
		for _, track := range tracks {
			ids = append(ids, id(track))
		}
		return ReorderPlaylistTracks(ctx, pool, userID, prefix+playlist, ids)
	}
	if err := reorder("clap", "time", "rainy"); err != nil {
		t.Fatal(err)
	}
	expectTitles(t, "playlist reordered", listed(AccessFilter{UserID: userID}), []string{"Clap Hands", "Time", "Rain Dogs Reprise", "Rain Dogs Live"})
	for _, bad := range [][]string{{"clap", "rain"}, {"clap", "clap"}} {
		if err := reorder(bad...); !errors.Is(err, collectionutil.ErrOrderedIDsMismatch) {
			t.Fatalf("reorder %v: got %v, want ErrOrderedIDsMismatch", bad, err)
		}
	}
	if err := RemovePlaylistTrack(ctx, pool, userID, prefix+playlist, id("time")); err != nil {
		t.Fatal(err)
	}
	expectTitles(t, "playlist after a removal", listed(AccessFilter{UserID: userID}), []string{"Clap Hands", "Rain Dogs Reprise", "Rain Dogs Live"})
	var wholeTitles int
	if err := pool.QueryRow(ctx, `SELECT COUNT(*) FROM user_personal_collection_items WHERE user_id = $1 AND collection_id = $2 AND sub_item_id = ''`, userID, prefix+playlist).Scan(&wholeTitles); err != nil || wholeTitles != 1 {
		t.Fatalf("whole-title members after track writes: got %d, err %v; want the 1 seeded", wholeTitles, err)
	}

	// Tracks go on a native playlist only.
	for _, other := range []string{manual, absPlaylist, "missing"} {
		if _, err := AddPlaylistTracks(ctx, pool, userID, prefix+other, []PlaylistTrackRef{ref("rain", "clap")}); !errors.Is(err, userstore.ErrCollectionNotFound) {
			t.Fatalf("add to %s: got %v, want ErrCollectionNotFound", other, err)
		}
	}

	// A full playlist takes no more tracks, and the add that would take it
	// past the limit leaves nothing behind; a track already on it still adds
	// nothing without an error.
	count := func() int {
		t.Helper()
		var held int
		if err := pool.QueryRow(ctx, `SELECT COUNT(*) FROM user_personal_collection_items WHERE user_id = $1 AND collection_id = $2 AND sub_item_id <> ''`, userID, prefix+playlist).Scan(&held); err != nil {
			t.Fatal(err)
		}
		return held
	}
	batchEquivExec(t, pool, `
		INSERT INTO user_personal_collection_items (user_id, collection_id, media_item_id, sub_item_id, position, added_at)
		SELECT $1, $2, $3, $4 || n, 1000 + n, now() FROM generate_series(1, $5::int) AS n`,
		userID, prefix+playlist, id("rain"), prefix+"filler-", MaxPlaylistTracks-count())
	if _, err := AddPlaylistTracks(ctx, pool, userID, prefix+playlist, []PlaylistTrackRef{ref("rain", "time"), ref("lilith", "rainy")}); !errors.Is(err, ErrPlaylistFull) {
		t.Fatalf("add to a full playlist: got %v, want ErrPlaylistFull", err)
	}
	if held := count(); held != MaxPlaylistTracks {
		t.Fatalf("tracks after a refused add: %d, want %d", held, MaxPlaylistTracks)
	}
	add(0, ref("lilith", "rainy"))
}

// TestMusicMissingTracksDB checks that a track whose files are all missing,
// and so has no library membership, leaves its album's track count, the
// album's track list, a search, a genre count and an artist's appears-on
// albums, while a profile's favorites keep it in place without a file.
func TestMusicMissingTracksDB(t *testing.T) {
	f := newMusicTracksFixture(t)
	pool, userID, viewer, id := f.pool, f.userID, f.viewer, f.id
	ctx := t.Context()
	const profile = "p1"
	// "Rain Dogs Encore" was on Rain Dogs; its file is missing, so the scan
	// took it out of the library.
	batchEquivExec(t, pool, `INSERT INTO episodes (content_id, series_id, season_number, episode_number, title, artist, genres) VALUES ($1, $2, 1, 12, 'Rain Dogs Encore', 'Paula Cole', '{Gone}')`,
		id("encore"), id("rain"))
	batchEquivExec(t, pool, `INSERT INTO media_files (content_id, episode_id, media_folder_id, file_path, duration, missing_since) VALUES ($1, $2, $3, $4, 200, now())`,
		id("rain"), id("encore"), f.library, "/"+id("encore")+".flac")
	batchEquivExec(t, pool, `INSERT INTO user_favorites (user_id, profile_id, media_item_id) VALUES ($1, $2, $3)`, userID, profile, id("encore"))

	albums, err := ListMusicAlbums(ctx, pool, MusicAlbumsQuery{LibraryID: f.library}, viewer)
	if err != nil {
		t.Fatal(err)
	}
	counts := map[string]int{}
	for _, album := range albums.Albums {
		counts[album.Title] = album.TrackCount
	}
	if counts["Rain Dogs"] != 3 {
		t.Fatalf("album track counts: got %v, want Rain Dogs with its 3 listed tracks", counts)
	}

	got, _ := f.titles(t, MusicTracksQuery{Source: MusicTracksAlbum, AlbumID: id("rain")}, viewer)
	expectTitles(t, "album tracks", got, []string{"Clap Hands", "Rain Dogs", "Time"})
	got, _ = f.titles(t, MusicTracksQuery{Search: "encore"}, viewer)
	expectTitles(t, "search for the missing track", got, nil)
	got, _ = f.titles(t, MusicTracksQuery{TrackIDs: []string{id("encore")}}, viewer)
	expectTitles(t, "the missing track by ID", got, nil)
	got, result := f.titles(t, MusicTracksQuery{Source: MusicTracksFavorites}, viewer)
	expectTitles(t, "favorites", got, []string{"Rain Dogs Encore"})
	if result.Tracks[0].FileID != 0 {
		t.Fatalf("a favorite track without a present file has file %d, want 0", result.Tracks[0].FileID)
	}

	genres, err := ListMusicGenres(ctx, pool, f.library, 0, viewer)
	if err != nil {
		t.Fatal(err)
	}
	for _, genre := range genres {
		if genre.Genre == "Gone" {
			t.Fatalf("genres count the missing track's genre: %v", genres)
		}
	}

	// Paula Cole's track on Rain Dogs is missing, so only Lilith Fair has her.
	cole := time.Now().UnixNano()
	batchEquivExec(t, pool, `INSERT INTO people (id, name) VALUES ($1, 'Paula Cole')`, cole)
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM people WHERE id = $1`, cole) })
	albums, err = ListMusicAlbums(ctx, pool, MusicAlbumsQuery{ArtistID: cole}, viewer)
	if err != nil {
		t.Fatal(err)
	}
	var appears []string
	for _, album := range albums.Albums {
		appears = append(appears, album.Title)
	}
	expectTitles(t, "albums Paula Cole appears on", appears, []string{"Lilith Fair"})
}
