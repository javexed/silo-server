package scanner

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// addMusicTrack writes a track file whose content is the ffprobe output for
// its tags, and returns its path.
func addMusicTrack(t *testing.T, f *podcastSubtreeFixture, rel string, tags map[string]string) string {
	t.Helper()
	probe, err := json.Marshal(map[string]any{
		"format": map[string]any{
			"format_name": "mp3", "duration": "61", "bit_rate": "128000", "tags": tags,
		},
		"streams": []map[string]any{{"index": 0, "codec_type": "audio", "codec_name": "mp3", "channels": 2}},
	})
	if err != nil {
		t.Fatalf("marshal probe output: %v", err)
	}
	path := filepath.Join(f.root, rel)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("mkdir album folder: %v", err)
	}
	if err := os.WriteFile(path, probe, 0o644); err != nil {
		t.Fatalf("write track: %v", err)
	}
	return path
}

// musicAlbumCount returns how many music albums the library holds.
func musicAlbumCount(t *testing.T, f *podcastSubtreeFixture) int {
	t.Helper()
	var albums int
	if err := f.pool.QueryRow(context.Background(), `
		SELECT count(*) FROM media_items mi
		JOIN media_item_libraries mil ON mil.content_id = mi.content_id
		WHERE mil.media_folder_id = $1 AND mi.type = 'music_album'`, f.folder.ID).Scan(&albums); err != nil {
		t.Fatalf("count albums: %v", err)
	}
	return albums
}

// An album and its tracks keep their content IDs, which favorites, history
// and playlists hang on, through a rescan, through a retag that swaps track
// numbers, and through another album joining and leaving the album's folder.
// A track's artist is stored, and a removed track is marked missing.
func TestMusicScanKeepsAlbumAndTrackIDs(t *testing.T) {
	f := newTrackLibraryFixture(t, "music")
	folder := "Artist/Album"
	one := addMusicTrack(t, f, folder+"/01 One.mp3", map[string]string{
		"album": "Album", "artist": "Artist", "title": "One", "track": "1/2", "disc": "2/2"})
	two := addMusicTrack(t, f, folder+"/02 Two.mp3", map[string]string{
		"album": "Album", "artist": "Artist", "title": "Two", "track": "2/2", "disc": "2/2"})

	requireCounts(t, "first scan", f.scanFolder(t), 2, 0, 0, 0)
	first := f.fileRow(t, one)
	second := f.fileRow(t, two)
	if first.itemType != "music_album" || first.itemTitle != "Album" || first.baseType != "music" {
		t.Fatalf("track one: item type=%q title=%q base_type=%q, want music_album Album music",
			first.itemType, first.itemTitle, first.baseType)
	}
	if first.contentID != second.contentID || first.episodeID == "" || first.episodeID == second.episodeID {
		t.Fatalf("tracks: album %q/%q, track %q/%q; want one album and two tracks",
			first.contentID, second.contentID, first.episodeID, second.episodeID)
	}
	var disc, track int
	var artist string
	if err := f.pool.QueryRow(context.Background(),
		`SELECT season_number, episode_number, artist FROM episodes WHERE content_id = $1`, second.episodeID,
	).Scan(&disc, &track, &artist); err != nil {
		t.Fatalf("load track two: %v", err)
	}
	if disc != 2 || track != 2 || artist != "Artist" {
		t.Fatalf("track two is disc %d track %d by %q, want disc 2 track 2 by Artist", disc, track, artist)
	}

	requireSame := func(step string) {
		t.Helper()
		if got := f.fileRow(t, one); got.contentID != first.contentID || got.episodeID != first.episodeID || got.missing {
			t.Fatalf("%s: track one is album %q track %q missing=%v, want %q %q present",
				step, got.contentID, got.episodeID, got.missing, first.contentID, first.episodeID)
		}
		f.requireListed(t, first.contentID)
	}

	requireCounts(t, "rescan", f.scanFolder(t), 0, 0, 2, 0)
	requireSame("rescan")
	if got := musicAlbumCount(t, f); got != 1 {
		t.Fatalf("rescan: library holds %d albums, want 1", got)
	}

	// The tracks are retagged to swap numbers: each keeps its row, and no row
	// is left behind under the old numbers.
	addMusicTrack(t, f, folder+"/01 One.mp3", map[string]string{
		"album": "Album", "artist": "Artist", "title": "One", "track": "2/2", "disc": "2/2"})
	addMusicTrack(t, f, folder+"/02 Two.mp3", map[string]string{
		"album": "Album", "artist": "Guest Singer", "title": "Two", "track": "1/2", "disc": "2/2"})
	f.scanFolder(t)
	requireSame("tracks retagged")
	var rows int
	if err := f.pool.QueryRow(context.Background(), `
		SELECT (SELECT count(*) FROM episodes WHERE series_id = e.series_id), e.episode_number, e.artist
		FROM episodes e WHERE e.content_id = $1`, second.episodeID,
	).Scan(&rows, &track, &artist); err != nil {
		t.Fatalf("load retagged track two: %v", err)
	}
	if got := f.fileRow(t, two).episodeID; got != second.episodeID || rows != 2 || track != 1 || artist != "Guest Singer" {
		t.Fatalf("retagged track two: row %q (was %q) track %d artist %q in an album of %d rows; want the same row, track 1, Guest Singer, 2 rows",
			got, second.episodeID, track, artist, rows)
	}

	// A track of another album lands in the folder: the first album is now
	// identified by a path below the folder, and must still be found.
	other := addMusicTrack(t, f, folder+"/Stray.mp3", map[string]string{"album": "Other", "artist": "Else", "title": "Stray"})
	f.scanSubtree(t, other)
	requireSame("second album joined")
	stray := f.fileRow(t, other)
	if stray.contentID == first.contentID || stray.itemTitle != "Other" {
		t.Fatalf("stray track: album %q title %q, want an album of its own titled Other", stray.contentID, stray.itemTitle)
	}
	if got := f.fileRow(t, one).canonicalRootPath; got == stray.canonicalRootPath || got == filepath.Join(f.root, folder) {
		t.Fatalf("albums sharing a folder need root paths of their own, track one has %q", got)
	}

	// It leaves again, and one track of the first album with it. A removed
	// track is reported by its path.
	for _, path := range []string{other, two} {
		if err := os.Remove(path); err != nil {
			t.Fatalf("remove %s: %v", path, err)
		}
	}
	if err := f.scanner.ScanFile(context.Background(), two, f.folder); err != nil {
		t.Fatalf("ScanFile(%s): %v", two, err)
	}
	requireSame("second album left")
	if !f.fileRow(t, two).missing || !f.fileRow(t, other).missing {
		t.Fatal("removed tracks are not marked missing")
	}
	if got := f.fileRow(t, one).canonicalRootPath; got != filepath.Join(f.root, folder) {
		t.Fatalf("a folder's only album is identified by the folder, track one has %q", got)
	}
}
