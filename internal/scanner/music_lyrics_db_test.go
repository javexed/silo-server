package scanner

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/jackc/pgx/v5"
)

// A scan stores a track's lyrics from its tag, and from an .lrc file beside
// it before the tag. A folder whose tracks are unchanged is read again when
// such a file is added, replaced or removed; a file with nothing to show is
// recorded as seen. Set SILO_TEST_DATABASE_URL to a migrated
// disposable database.
func TestMusicScanStoresLyrics(t *testing.T) {
	f := newTrackLibraryFixture(t, "music")
	folder := filepath.Join(f.root, "Artist", "Album")
	tagged := addMusicTrack(t, f, "Artist/Album/01 Tagged.mp3", map[string]string{
		"album": "Album", "artist": "Artist", "title": "Tagged", "track": "1",
		"lyrics-eng": "[00:01.00]From the tag\r\n[00:05.00]Second line  \r\n"})
	plain := addMusicTrack(t, f, "Artist/Album/02 Plain.mp3", map[string]string{
		"album": "Album", "artist": "Artist", "title": "Plain", "track": "2", "LYRICS": "Verse one\n\nVerse two"})
	silent := addMusicTrack(t, f, "Artist/Album/03 Silent.mp3", map[string]string{
		"album": "Album", "artist": "Artist", "title": "Silent", "track": "3"})
	requireCounts(t, "first scan", f.scanFolder(t), 3, 0, 0, 0)

	type row struct {
		text, source, sidecar string
		synced                bool
	}
	lyricsOf := func(path string) (row, bool) {
		t.Helper()
		var r row
		err := f.pool.QueryRow(context.Background(),
			`SELECT lyrics, synced, source, sidecar_version FROM music_track_lyrics WHERE episode_id = $1`,
			f.fileRow(t, path).episodeID).Scan(&r.text, &r.synced, &r.source, &r.sidecar)
		if errors.Is(err, pgx.ErrNoRows) {
			return r, false
		}
		if err != nil {
			t.Fatalf("load lyrics: %v", err)
		}
		return r, true
	}
	require := func(step, path, text string, synced bool, source string) {
		t.Helper()
		got, ok := lyricsOf(path)
		if !ok || got.text != text || got.synced != synced || got.source != source || (got.sidecar != "") != (source == "sidecar") {
			t.Fatalf("%s: lyrics of %s = %+v (stored: %v), want %q, synced %v, from the %s", step, filepath.Base(path), got, ok, text, synced, source)
		}
	}
	require("first scan", tagged, "[00:01.00]From the tag\n[00:05.00]Second line", true, "tag")
	require("first scan", plain, "Verse one\n\nVerse two", false, "tag")
	if got, ok := lyricsOf(silent); ok {
		t.Fatalf("a track without lyrics has a row: %+v", got)
	}

	// Nothing changed.
	requireCounts(t, "second scan", f.scanFolder(t), 0, 0, 3, 0)

	// An .lrc file beside a track comes before its tag, and gives a track
	// without a tag its lyrics. The audio files are as they were.
	writeLRC := func(name, text string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(folder, name), []byte(text), 0o644); err != nil {
			t.Fatalf("write %s: %v", name, err)
		}
	}
	writeLRC("01 Tagged.lrc", "\ufeff[ti:Tagged]\r\n[00:02.50]From the file\r\n")
	writeLRC("03 Silent.LRC", "Words after all")
	f.scanFolder(t)
	require("lyrics files added", tagged, "[ti:Tagged]\n[00:02.50]From the file", true, "sidecar")
	require("lyrics files added", silent, "Words after all", false, "sidecar")
	require("lyrics files added", plain, "Verse one\n\nVerse two", false, "tag")
	requireCounts(t, "lyrics files unchanged", f.scanFolder(t), 0, 0, 3, 0)

	// A replaced file is read; a removed one gives the tag back, or nothing.
	writeLRC("01 Tagged.lrc", "[00:03.00]From the file, again, and longer")
	f.scanFolder(t)
	require("lyrics file replaced", tagged, "[00:03.00]From the file, again, and longer", true, "sidecar")
	for _, name := range []string{"01 Tagged.lrc", "03 Silent.LRC"} {
		if err := os.Remove(filepath.Join(folder, name)); err != nil {
			t.Fatalf("remove %s: %v", name, err)
		}
	}
	f.scanFolder(t)
	require("lyrics files removed", tagged, "[00:01.00]From the tag\n[00:05.00]Second line", true, "tag")
	if got, ok := lyricsOf(silent); ok {
		t.Fatalf("lyrics files removed: a track without lyrics has a row: %+v", got)
	}

	// A file with nothing to show is recorded as seen, so that the folder is
	// not read again for it on every scan: the track keeps its tag's lyrics.
	writeLRC("02 Plain.lrc", "\n  \n")
	f.scanFolder(t)
	got, ok := lyricsOf(plain)
	if !ok || got.text != "Verse one\n\nVerse two" || got.source != "tag" || got.sidecar == "" {
		t.Fatalf("blank lyrics file: %+v (stored: %v), want the tag's lyrics and the file's version", got, ok)
	}
	requireCounts(t, "blank lyrics file seen", f.scanFolder(t), 0, 0, 3, 0)
}
