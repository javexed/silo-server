package usercollections

import (
	"context"
	"encoding/json"
	"slices"
	"testing"

	"github.com/Silo-Server/silo-server/internal/backup/userdata"
)

// An imported poster keeps an image URL or a bundled path, and drops any
// other stored key, which a listing would sign.
func TestCopyPosterDropsForeignKeys(t *testing.T) {
	// The backup carries one file, and it is another collection's poster.
	const othersPoster = posterPrefix + "c2/poster.jpg"
	target := userdata.Target{
		HasBlob:   func(key string) bool { return key == othersPoster },
		WriteBlob: func(context.Context, string, string, string) error { return nil },
	}
	for poster, want := range map[string]string{
		"https://image.example/p.jpg":             "https://image.example/p.jpg",
		"/images/collection-templates/marvel.jpg": "/images/collection-templates/marvel.jpg",
		"trickplay/movie-1/sheet-0.jpg":           "",
		"subtitles/movie-1/en.vtt":                "",
		posterPrefix + "c1/poster.jpg":            "", // no file to copy here
		othersPoster:                              "", // a file, but not this collection's
	} {
		missing := 0
		got, err := copyPoster(t.Context(), target, personalCollection{ID: "c1", Poster: poster}, "new", &missing)
		if err != nil || got != want {
			t.Errorf("copyPoster(%q) = %q, %v; want %q", poster, got, err, want)
		}
		if dropped := want == ""; dropped != (missing == 1) {
			t.Errorf("copyPoster(%q) counted %d missing", poster, missing)
		}
	}
}

// A document cannot give tracks to a collection that is not a playlist, or
// list a track twice: either would write rows no playlist read shows.
func TestCollectionsDocumentRefusesTracksOutsideAPlaylist(t *testing.T) {
	collection := func(kind string, tracks ...collectionTrack) json.RawMessage {
		data, _ := json.Marshal(collectionsDocument{Collections: []personalCollection{{ID: "c1", Name: "Road", Type: kind,
			WatchFilter: "all", MediaFilter: "all", Items: []string{}, SharedWith: []string{}, Tracks: tracks}}})
		return data
	}
	one := collectionTrack{TrackID: "t1", AlbumID: "a1"}
	if sum, err := (BackupData{}).Validate(collection("playlist", one)); err != nil || !slices.Equal(sum.Items, []string{"t1", "a1"}) {
		t.Fatalf("a playlist's tracks: %v, items %v", err, sum.Items)
	}
	for name, data := range map[string]json.RawMessage{
		"tracks on a manual collection": collection("manual", one),
		"a track listed twice":          collection("playlist", one, one),
		"a track without an album":      collection("playlist", collectionTrack{TrackID: "t1"}),
	} {
		if _, err := (BackupData{}).Validate(data); err == nil {
			t.Errorf("%s was accepted", name)
		}
	}
}
