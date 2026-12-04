package catalog

import (
	"errors"
	"testing"
)

// TestMusicTrackLyricsDB checks a track's lyrics against real rows: synced
// lyrics come as timed lines, a track without a row and one whose row is
// blank answer no lines, and a hidden library's track and an unknown one are
// not found. Set SILO_TEST_DATABASE_URL to a migrated disposable database.
func TestMusicTrackLyricsDB(t *testing.T) {
	f := newMusicTracksFixture(t)
	pool, viewer := f.pool, f.viewer
	ctx := t.Context()
	store := func(track, lyrics string, synced bool, sidecar string) {
		t.Helper()
		batchEquivExec(t, pool, `INSERT INTO music_track_lyrics (episode_id, lyrics, synced, source, sidecar_version) VALUES ($1, $2, $3, 'tag', $4)`,
			f.id(track), lyrics, synced, sidecar)
	}
	store("clap", "[ti:Clap Hands]\n[00:05.20]Sane, sane, they're all insane\n[00:09.00]\n[00:12.75]Fireman's blind", true, "")
	store("rain", "", false, "12-34")
	store("hidden", "Not for this viewer", false, "")

	got, err := GetMusicTrackLyrics(ctx, pool, f.id("clap"), viewer)
	if err != nil {
		t.Fatal(err)
	}
	want := []MusicLyricLine{{5200, "Sane, sane, they're all insane"}, {9000, ""}, {12750, "Fireman's blind"}}
	if !got.Synced || len(got.Lines) != len(want) {
		t.Fatalf("synced lyrics: %+v, want %+v", got, want)
	}
	for i, line := range want {
		if got.Lines[i] != line {
			t.Fatalf("line %d: %+v, want %+v", i, got.Lines[i], line)
		}
	}
	for _, track := range []string{"rain", "rainy"} {
		got, err := GetMusicTrackLyrics(ctx, pool, f.id(track), viewer)
		if err != nil || got.Synced || got.Lines == nil || len(got.Lines) != 0 {
			t.Fatalf("%s, a track without lyrics: %+v, %v; want no lines", track, got, err)
		}
	}
	for _, track := range []string{"hidden", "nowhere"} {
		if _, err := GetMusicTrackLyrics(ctx, pool, f.id(track), viewer); !errors.Is(err, ErrMusicTrackNotFound) {
			t.Fatalf("%s: err = %v, want ErrMusicTrackNotFound", track, err)
		}
	}
}
