package catalog

import (
	"context"
	"fmt"
	"reflect"
	"testing"
	"time"
)

// TestMusicArtistsDB checks the album artists listing of a music library
// against real rows: album counts per artist, credits of other kinds and
// albums of other libraries left out, the cover stack's order, cursor pages
// of the count sort across an album-count tie, the name prefix, and library
// access when the viewer may not see the browsed library itself. Set
// SILO_TEST_DATABASE_URL to a migrated disposable database; every inserted
// row is removed on completion.
func TestMusicArtistsDB(t *testing.T) {
	pool := newBatchEquivTestPool(t)
	ctx := t.Context()
	prefix := fmt.Sprintf("martists-%d", time.Now().UnixNano())
	var library, other int
	for _, row := range []struct {
		name string
		id   *int
	}{{prefix, &library}, {prefix + "-other", &other}} {
		if err := pool.QueryRow(ctx, `INSERT INTO media_folders (type, name, enabled) VALUES ('music', $1, true) RETURNING id`, row.name).Scan(row.id); err != nil {
			t.Fatal(err)
		}
	}
	personBase := time.Now().UnixNano()
	t.Cleanup(func() {
		ctx := context.Background()
		_, _ = pool.Exec(ctx, `DELETE FROM media_items WHERE content_id LIKE $1`, prefix+"-%")
		_, _ = pool.Exec(ctx, `DELETE FROM people WHERE id BETWEEN $1 AND $1 + 10`, personBase)
		_, _ = pool.Exec(ctx, `DELETE FROM media_folders WHERE id = ANY($1)`, []int{library, other})
	})
	waits, various, beck, producer := personBase, personBase+1, personBase+2, personBase+3
	for id, name := range map[int64]string{waits: "Tom Waits", various: "Various Artists", beck: "Jeff Beck", producer: "A Producer"} {
		batchEquivExec(t, pool, `INSERT INTO people (id, name) VALUES ($1, $2)`, id, name)
	}
	credit := personBase
	addAlbum := func(name, title, poster string, artist int64, libraries ...int) {
		t.Helper()
		id := prefix + "-" + name
		batchEquivExec(t, pool, `INSERT INTO media_items (content_id, type, title, sort_title, poster_path) VALUES ($1, 'music_album', $2, $2, $3)`, id, title, poster)
		for _, lib := range libraries {
			batchEquivExec(t, pool, `INSERT INTO media_item_libraries (content_id, media_folder_id) VALUES ($1, $2)`, id, lib)
		}
		for person, kind := range map[int64]int{artist: 10, producer: 4} {
			credit++
			batchEquivExec(t, pool, `INSERT INTO item_people (id, content_id, person_id, kind) VALUES ($1, $2, $3, $4)`, credit, id, person, kind)
		}
	}
	addAlbum("rain", "Rain Dogs", "rain.jpg", waits, library)
	addAlbum("mule", "Mule Variations", "", waits, library)
	addAlbum("bone", "Bone Machine", "bone.jpg", waits, library, other)
	addAlbum("alice", "Alice", "alice.jpg", waits, other)
	addAlbum("lilith", "Lilith Fair", "lilith.jpg", various, library)
	addAlbum("mariposa", "Mariposa", "mariposa.jpg", various, library)
	addAlbum("truth", "Truth", "truth.jpg", beck, library)

	type row struct {
		name   string
		albums int
		covers []string
	}
	list := func(q MusicArtistsQuery, filter AccessFilter) ([]row, MusicArtistsResult) {
		t.Helper()
		q.LibraryID = library
		result, err := ListMusicArtists(ctx, pool, q, filter)
		if err != nil {
			t.Fatal(err)
		}
		rows := make([]row, 0, len(result.Artists))
		for _, a := range result.Artists {
			rows = append(rows, row{a.Name, a.AlbumCount, a.PosterPaths})
		}
		return rows, result
	}

	got, result := list(MusicArtistsQuery{IncludeTotal: true}, AccessFilter{})
	want := []row{
		{"Jeff Beck", 1, []string{"truth.jpg"}},
		{"Tom Waits", 3, []string{"bone.jpg", "rain.jpg"}},
		{"Various Artists", 2, []string{"lilith.jpg", "mariposa.jpg"}},
	}
	if !reflect.DeepEqual(got, want) || result.Total != 3 || result.Next != nil {
		t.Fatalf("by name: got %+v total %d next %v, want %+v total 3 and no next page", got, result.Total, result.Next, want)
	}

	// One artist a page, most albums first, to the end of the list.
	var paged []string
	var after *MusicArtistCursor
	for range len(want) + 1 {
		rows, result := list(MusicArtistsQuery{Sort: MusicArtistSortCount, Limit: 1, After: after}, AccessFilter{})
		for _, r := range rows {
			paged = append(paged, r.name)
		}
		if after = result.Next; after == nil {
			break
		}
	}
	if wantOrder := []string{"Tom Waits", "Various Artists", "Jeff Beck"}; !reflect.DeepEqual(paged, wantOrder) {
		t.Fatalf("by count, one a page: got %v, want %v", paged, wantOrder)
	}

	if got, _ := list(MusicArtistsQuery{SearchPrefix: "tom w"}, AccessFilter{}); len(got) != 1 || got[0].name != "Tom Waits" {
		t.Fatalf("prefix tom w: got %+v, want Tom Waits alone", got)
	}

	// A viewer limited to the other library sees only the album that is in
	// both, and a viewer with no library sees nothing.
	got, _ = list(MusicArtistsQuery{}, AccessFilter{AllowedLibraryIDs: []int{other}})
	if want := []row{{"Tom Waits", 1, []string{"bone.jpg"}}}; !reflect.DeepEqual(got, want) {
		t.Fatalf("viewer limited to the other library: got %+v, want %+v", got, want)
	}
	if got, _ := list(MusicArtistsQuery{}, AccessFilter{AllowedLibraryIDs: []int{}}); len(got) != 0 {
		t.Fatalf("viewer with no library: got %+v, want nothing", got)
	}
}
