package scanner

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestMusicTagLyrics(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name string
		tags map[string]string
		want string
	}{
		{"no lyrics tag", map[string]string{"title": "Song", "lyricist": "Someone"}, ""},
		{"an ID3 USLT frame, named with its language", map[string]string{"lyrics-eng": "La la"}, "La la"},
		{"a Vorbis comment or an MP4 atom", map[string]string{"lyrics": "La la"}, "La la"},
		{"UNSYNCEDLYRICS", map[string]string{"unsyncedlyrics": "La la"}, "La la"},
		{"the tag with timestamps comes first", map[string]string{"lyrics-eng": "La la", "lyrics-xxx": "[00:01.00]La la"}, "[00:01.00]La la"},
		{"a blank tag is passed over", map[string]string{"lyrics": " \n ", "lyrics-deu": "La la"}, "La la"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			if got := musicTagLyrics(tt.tags); got != tt.want {
				t.Fatalf("got %q, want %q", got, tt.want)
			}
		})
	}
}

func TestNormalizeMusicLyrics(t *testing.T) {
	t.Parallel()
	if got := normalizeMusicLyrics("\ufeff\r\n[00:01.00]One  \r\n\r\nTwo\t\r\n\r\n"); got != "[00:01.00]One\n\nTwo" {
		t.Fatalf("got %q", got)
	}
	if got := normalizeMusicLyrics(" \n\t\n"); got != "" {
		t.Fatalf("blank text: got %q", got)
	}
	long := strings.Repeat("a line of a very long text\n", musicLyricsMaxBytes/20)
	got := normalizeMusicLyrics(long)
	if len(got) > musicLyricsMaxBytes || !strings.HasSuffix(got, "a line of a very long text") {
		t.Fatalf("a text past the limit: %d bytes ending %q; want it cut at a line", len(got), got[len(got)-30:])
	}
	for text, want := range map[string]bool{
		"[00:01.00]One": true, "Intro\n  [1:02]Two": true, "[01:02:03]Three": true,
		"[Chorus]\nLa la": false, "[ti:Song]": false, "One [00:01.00] two": false,
	} {
		if musicLyricsSynced(text) != want {
			t.Errorf("musicLyricsSynced(%q) = %v, want %v", text, !want, want)
		}
	}
}

// An .lrc file is found beside the audio file it is named after, whatever
// the case of its extension; an empty one and one too large are not lyrics.
func TestMusicDirAudioFindsLyricFiles(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	write := func(name string, size int) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), []byte(strings.Repeat("x", size)), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"01 One.mp3", "02 Two.flac", "03 Three.mp3", "04 Four.mp3", "05 Five.mp3"} {
		write(name, 4)
	}
	write("01 One.lrc", 10)
	write("02 Two.LRC", 10)
	write("03 Three.lrc", 0)
	write("04 Four.lrc", musicLyricsMaxBytes+1)
	write("Other.lrc", 10)
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	files := musicDirAudio(dir, entries, nil, 0)
	if len(files) != 5 {
		t.Fatalf("got %d audio files, want 5", len(files))
	}
	for i, want := range []string{"01 One.lrc", "02 Two.LRC", "", "", ""} {
		got := files[i].Lyrics
		if (want == "" && got != musicLyricSidecar{}) || (want != "" && (got.Path != filepath.Join(dir, want) || got.Version == "")) {
			t.Errorf("%s: lyrics file %+v, want %q", filepath.Base(files[i].Path), got, want)
		}
	}
}

// A folder's lyrics are unchanged while each track has the .lrc file it was
// stored with, or none as before.
func TestMusicFolderLyricsUnchanged(t *testing.T) {
	t.Parallel()
	files := []musicFolderFile{
		{Path: "/a/1.mp3", Lyrics: musicLyricSidecar{Path: "/a/1.lrc", Version: "10-1"}},
		{Path: "/a/2.mp3"},
		// Two files of one track: the first .lrc file among them counts.
		{Path: "/a/3.flac"},
		{Path: "/a/3.mp3", Lyrics: musicLyricSidecar{Path: "/a/3.lrc", Version: "7-3"}},
	}
	episodeOf := func(path string) string { return "track-" + filepath.Base(path)[:1] }
	tests := []struct {
		name   string
		stored map[string]string
		want   bool
	}{
		{"as stored", map[string]string{"track-1": "10-1", "track-3": "7-3"}, true},
		{"a file was replaced", map[string]string{"track-1": "9-0", "track-3": "7-3"}, false},
		{"a file was added", map[string]string{"track-3": "7-3"}, false},
		{"a file was removed", map[string]string{"track-1": "10-1", "track-2": "5-5", "track-3": "7-3"}, false},
		{"the stored versions could not be read", nil, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			if got := musicFolderLyricsUnchanged(files, episodeOf, tt.stored); got != tt.want {
				t.Fatalf("got %v, want %v", got, tt.want)
			}
		})
	}
}
