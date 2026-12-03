package scanner

import (
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/Silo-Server/silo-server/internal/models"
)

func TestMusicAlbumArtist(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name  string
		files []musicTrackFile
		want  string
	}{
		{
			name:  "album artist tag wins over differing track artists",
			files: []musicTrackFile{{AlbumArtist: "The Monkees", Artist: "The Monkees"}, {AlbumArtist: "the monkees", Artist: "Micky Dolenz"}},
			want:  "The Monkees",
		},
		{
			name:  "album artist on some tracks only",
			files: []musicTrackFile{{Artist: "Jet"}, {AlbumArtist: "Jet", Artist: "Jet"}},
			want:  "Jet",
		},
		{
			name:  "compilation without album artist is not its first track's artist",
			files: []musicTrackFile{{Artist: "Paula Cole", Compilation: true}, {Artist: "Indigo Girls", Compilation: true}},
			want:  musicVariousArtists,
		},
		{
			name:  "differing track artists without a compilation tag",
			files: []musicTrackFile{{Artist: "David Francey"}, {Artist: "Mark Stuart"}},
			want:  musicVariousArtists,
		},
		{
			name:  "album artist tags that disagree fall back to the track artists",
			files: []musicTrackFile{{AlbumArtist: "A", Artist: "Same"}, {AlbumArtist: "B", Artist: "Same"}},
			want:  "Same",
		},
		{
			name:  "common track artist",
			files: []musicTrackFile{{Artist: "Tom Waits"}, {Artist: "Tom  Waits"}},
			want:  "Tom Waits",
		},
		{
			name:  "no artist tags",
			files: []musicTrackFile{{}, {}},
			want:  musicUnknownArtist,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			if got := musicAlbumArtist(tt.files); got != tt.want {
				t.Fatalf("musicAlbumArtist() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestGroupMusicAlbumsSplitsFolderByAlbumTag(t *testing.T) {
	t.Parallel()
	folder := "/music/Loose"
	files := []musicTrackFile{
		{Path: folder + "/b.mp3", Album: "Second  Album", Artist: "B", Year: 2001},
		{Path: folder + "/a.mp3", Album: "First Album", Artist: "A", Track: 1},
		{Path: folder + "/c.mp3", Album: "second album", Artist: "B", Year: 2001},
		{Path: folder + "/d.mp3", Artist: "D"},
		{Path: folder + "/e.mp3", Album: "Second Album", Artist: "B", Year: 1999},
	}
	albums := groupMusicAlbums(folder, files)
	if len(albums) != 3 {
		t.Fatalf("got %d albums, want 3: %+v", len(albums), albums)
	}
	untagged, first, second := albums[0], albums[1], albums[2]
	if untagged.Title != "Loose" || len(untagged.Tracks) != 1 || untagged.ReleaseType != models.MusicReleaseLoose {
		t.Errorf("tracks without an album tag = %q (%q) with %d tracks, want loose tracks under the folder name with 1",
			untagged.Title, untagged.ReleaseType, len(untagged.Tracks))
	}
	if first.Title != "First Album" || first.Artist != "A" {
		t.Errorf("first album = %q by %q", first.Title, first.Artist)
	}
	if len(second.Tracks) != 3 || second.Year != 2001 {
		t.Errorf("second album has %d tracks, year %d; want 3 tracks, 2001", len(second.Tracks), second.Year)
	}
	roots := map[string]bool{}
	for _, album := range albums {
		if album.RootPath == folder || filepath.Dir(album.RootPath) != folder {
			t.Errorf("album %q in a shared folder has root path %q", album.Title, album.RootPath)
		}
		roots[album.RootPath] = true
	}
	if len(roots) != 3 {
		t.Errorf("root paths are not distinct: %v", roots)
	}

	// A rescan lists the same files in another order and must find the same
	// albums and tracks.
	reordered := slices.Clone(files)
	slices.Reverse(reordered)
	again := groupMusicAlbums(folder, reordered)
	for i := range albums {
		if again[i].RootPath != albums[i].RootPath || again[i].Title != albums[i].Title {
			t.Errorf("album %d changed with file order: %q %q, was %q %q",
				i, again[i].Title, again[i].RootPath, albums[i].Title, albums[i].RootPath)
		}
	}

	alone := groupMusicAlbums(folder, files[1:2])
	if len(alone) != 1 || alone[0].RootPath != folder {
		t.Errorf("a folder's only album must be identified by the folder: %+v", alone)
	}
}

func TestNumberMusicTracks(t *testing.T) {
	t.Parallel()
	type numbered struct {
		disc, track, files int
		title              string
	}
	tests := []struct {
		name  string
		files []musicTrackFile
		want  []numbered
	}{
		{
			name: "disc tag, then disc folder, then disc 1",
			files: []musicTrackFile{
				{Path: "a", Title: "A", Track: 1, Disc: 2, DiscFolder: 1},
				{Path: "b", Title: "B", Track: 1, DiscFolder: 3},
				{Path: "c", Title: "C", Track: 1},
			},
			want: []numbered{{1, 1, 1, "C"}, {2, 1, 1, "A"}, {3, 1, 1, "B"}},
		},
		{
			name: "two copies of a track are one track",
			files: []musicTrackFile{
				{Path: "01 Frownland.flac", Title: "Frownland", Track: 1},
				{Path: "01 Frownland.mp3", Title: "frownland", Track: 1},
				{Path: "02 Dachau Blues.flac", Title: "Dachau Blues", Track: 2},
			},
			want: []numbered{{1, 1, 2, "Frownland"}, {1, 2, 1, "Dachau Blues"}},
		},
		{
			name: "another title on a taken number moves behind the numbered tracks",
			files: []musicTrackFile{
				{Path: "a", Title: "One", Track: 1},
				{Path: "b", Title: "Other One", Track: 1},
				{Path: "c", Title: "Four", Track: 4},
			},
			want: []numbered{{1, 1, 1, "One"}, {1, 4, 1, "Four"}, {1, 5, 1, "Other One"}},
		},
		{
			name: "tracks without a number follow in path order",
			files: []musicTrackFile{
				{Path: "a", Title: "A"},
				{Path: "b", Title: "B", Track: 2},
				{Path: "c", Title: "C"},
			},
			want: []numbered{{1, 2, 1, "B"}, {1, 3, 1, "A"}, {1, 4, 1, "C"}},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			var got []numbered
			for _, track := range numberMusicTracks(tt.files) {
				got = append(got, numbered{track.Disc, track.Track, len(track.Files), track.Title})
			}
			if !slices.Equal(got, tt.want) {
				t.Fatalf("numberMusicTracks() = %+v, want %+v", got, tt.want)
			}
		})
	}
}

// A disc folder's tracks belong to the album folder above it, and a scoped
// scan of a track or of a disc folder must widen to that same album folder.
func TestSplitMusicAlbumDisc(t *testing.T) {
	t.Parallel()
	tests := []struct {
		album     string
		wantTitle string
		wantDisc  int
	}{
		{"Jefferson Airplane Loves You (CD 1)", "Jefferson Airplane Loves You", 1},
		{"Lilith Fair (Disc 2)", "Lilith Fair", 2},
		{"Mojo Hand [disk 2]", "Mojo Hand", 2},
		{"The Wall (disc 1 of 2)", "The Wall", 1},
		{"The Wall (CD2/2) ", "The Wall", 2},
		{"Anthology - CD 3", "Anthology", 3},
		{"Live in Columbus, Ohio, Disc 2", "Live in Columbus, Ohio", 2},
		{"The Wall CD1", "The Wall", 1},
		{"Hits CD 1", "Hits", 1},
		{"Anthology Disc 12", "Anthology", 12},
		{"Live disk2", "Live", 2},
		// Not markers: no number, a marker that is not at the end, a word
		// that only ends in one, a bare marker before a long number or after
		// no space, disc 0, and a tag that is nothing else.
		{"Greatest Hits (Bonus Disc)", "Greatest Hits (Bonus Disc)", 0},
		{"Hits (CD 1) [Remastered]", "Hits (CD 1) [Remastered]", 0},
		{"Abcd 2", "Abcd 2", 0},
		{"Laser Disc 1984", "Laser Disc 1984", 0},
		{"Best of CD 100", "Best of CD 100", 0},
		{"Hits CD 0", "Hits CD 0", 0},
		{"CD 1", "CD 1", 0},
		{"Zero (CD 0)", "Zero (CD 0)", 0},
		{"(Disc 1)", "(Disc 1)", 0},
		{"Rubber Soul", "Rubber Soul", 0},
		{"", "", 0},
	}
	for _, tt := range tests {
		t.Run(tt.album, func(t *testing.T) {
			t.Parallel()
			if title, disc := splitMusicAlbumDisc(tt.album); title != tt.wantTitle || disc != tt.wantDisc {
				t.Fatalf("splitMusicAlbumDisc(%q) = %q, %d; want %q, %d", tt.album, title, disc, tt.wantTitle, tt.wantDisc)
			}
		})
	}
}

func TestMusicTagReleaseType(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name string
		tags map[string]string
		want string
	}{
		{"picard id3", map[string]string{"musicbrainz album type": "album"}, "album"},
		{"secondary type", map[string]string{"musicbrainz album type": "album/compilation"}, "compilation"},
		{"asf", map[string]string{"musicbrainz/album type": "Compilation"}, "compilation"},
		{"beets vorbis", map[string]string{"releasetype": "album; live"}, "live"},
		{"vorbis picard", map[string]string{"musicbrainz_albumtype": "ep"}, "single"},
		{"single", map[string]string{"albumtype": "Single"}, "single"},
		{"live outranks compilation", map[string]string{"releasetype": "album/compilation/live"}, "live"},
		{"soundtrack is an album", map[string]string{"releasetype": "soundtrack"}, "album"},
		// A word inside another is not a type, and other tags are not read.
		{"other words", map[string]string{"releasetype": "delivered"}, "album"},
		{"no type tag", map[string]string{"album": "Live at Leeds", "releasestatus": "official"}, ""},
		{"empty value", map[string]string{"releasetype": " "}, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			if got := musicTagReleaseType(tt.tags); got != tt.want {
				t.Fatalf("musicTagReleaseType(%v) = %q, want %q", tt.tags, got, tt.want)
			}
		})
	}
}

func TestMusicTagGenres(t *testing.T) {
	t.Parallel()
	tests := []struct {
		raw  string
		want []string
	}{
		{"Rock", []string{"rock"}},
		{"General Rock", []string{"rock"}},
		{"Pop/Rock", []string{"pop", "rock"}},
		{"Prog", []string{"progressive rock"}},
		{"  Salsa ; Latin, salsa", []string{"salsa", "latin"}},
		{"Hip-Hop/Rap", []string{"hip hop"}},
		{"R&B", []string{"rhythm and blues"}},
		{"Rock & Roll", []string{"rock and roll"}},
		{"Singer/Songwriter", []string{"singer-songwriter"}},
		{"Folk, World, & Country", []string{"folk", "world", "country"}},
		{"Alternative & Punk", []string{"alternative rock", "punk"}},
		{"Country & Folk", []string{"country", "folk"}},
		{"Rhythm & Blues", []string{"rhythm and blues"}},
		{"(none)", nil},
		// Junk: placeholders, catch-alls, a bare ID3v1 number.
		{"Unknown", nil},
		{"Unknown Genre", nil},
		{"Other", nil},
		{"(17)", nil},
		{"Other/Blues", []string{"blues"}},
		{"", nil},
		{"a/b/c/d/e/f/g", []string{"a", "b", "c", "d", "e"}},
	}
	for _, tt := range tests {
		t.Run(tt.raw, func(t *testing.T) {
			t.Parallel()
			if got := musicTagGenres(tt.raw); !slices.Equal(got, tt.want) {
				t.Fatalf("musicTagGenres(%q) = %q, want %q", tt.raw, got, tt.want)
			}
		})
	}
}

func TestMusicTagArtistMBID(t *testing.T) {
	t.Parallel()
	const waits, gayle = "c3aeb863-7b26-4388-94e8-5a240f2be21b", "9e1ad3a2-1fa7-4a4e-8d7a-d2e9ad58d0d1"
	tests := []struct {
		name string
		tags map[string]string
		want string
	}{
		{"id3 and mp4", map[string]string{"musicbrainz artist id": waits}, waits},
		{"vorbis", map[string]string{"musicbrainz_artistid": "C3AEB863-7B26-4388-94E8-5A240F2BE21B"}, waits},
		{"asf", map[string]string{"musicbrainz/artist id": waits}, waits},
		{"two artists", map[string]string{"musicbrainz artist id": waits + "/" + gayle}, waits},
		{"only the album artist's", map[string]string{"musicbrainz album artist id": waits}, ""},
		{"not an id", map[string]string{"musicbrainz artist id": "tom waits"}, ""},
		{"none", map[string]string{"artist": "Tom Waits"}, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			if got := musicTagArtistMBID(tt.tags); got != tt.want {
				t.Fatalf("musicTagArtistMBID(%v) = %q, want %q", tt.tags, got, tt.want)
			}
		})
	}
}

func TestPlanMusicTrackMoves(t *testing.T) {
	t.Parallel()
	track := func(disc, number int, paths ...string) parsedMusicTrack {
		parsed := parsedMusicTrack{Disc: disc, Track: number}
		for _, path := range paths {
			parsed.Files = append(parsed.Files, musicTrackFile{Path: path})
		}
		return parsed
	}
	rows := []musicTrackRow{{ID: "one", Disc: 1, Track: 1}, {ID: "two", Disc: 1, Track: 2}, {ID: "three", Disc: 1, Track: 3}}
	fileRows := map[string]string{"a": "one", "b": "two", "c": "three"}
	tests := []struct {
		name   string
		tracks []parsedMusicTrack
		want   []musicTrackRow
	}{
		{
			name:   "unchanged numbers move nothing",
			tracks: []parsedMusicTrack{track(1, 1, "a"), track(1, 2, "b"), track(1, 3, "c")},
		},
		{
			name:   "tracks swap numbers",
			tracks: []parsedMusicTrack{track(1, 1, "b"), track(1, 2, "a"), track(1, 3, "c")},
			want:   []musicTrackRow{{ID: "two", Disc: 1, Track: 1}, {ID: "one", Disc: 1, Track: 2}},
		},
		{
			name:   "a track moves to a free place on another disc",
			tracks: []parsedMusicTrack{track(1, 1, "a"), track(1, 2, "b"), track(2, 1, "c")},
			want:   []musicTrackRow{{ID: "three", Disc: 2, Track: 1}},
		},
		{
			// "three" stays: its file is gone, so nothing moves it. "one"
			// wants its place and "two" wants the place of "one".
			name:   "a row that stays blocks the moves that depend on its place",
			tracks: []parsedMusicTrack{track(1, 3, "a"), track(1, 1, "b")},
		},
		{
			name:   "a new file and a second copy of a track move no row",
			tracks: []parsedMusicTrack{track(1, 1, "a", "b"), track(1, 3, "c"), track(1, 4, "new")},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			if got := planMusicTrackMoves(tt.tracks, rows, fileRows); !slices.Equal(got, tt.want) {
				t.Fatalf("planMusicTrackMoves() = %+v, want %+v", got, tt.want)
			}
		})
	}
}

func TestMusicWalkAttachesDiscFoldersToTheirAlbumFolder(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	album := filepath.Join(root, "Artist", "Album")
	for _, rel := range []string{
		"Artist/Album/CD1/01.mp3",
		"Artist/Album/CD2/01.mp3",
		"Artist/Album/Bonus/01.mp3",
		"Artist/Album/cover.jpg",
		"Artist/Single/01.flac",
	} {
		path := filepath.Join(root, rel)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	roots := []string{root}
	walk := &musicWalk{folders: make(map[string][]musicFolderFile)}
	isRoot := func(path string) bool { return isMusicLibraryRoot(path, roots) }
	if err := walk.walkMusicTree(t.Context(), root, nil, isRoot); err != nil {
		t.Fatal(err)
	}
	want := []musicFolderFile{
		{Path: filepath.Join(album, "CD1", "01.mp3"), DiscFolder: 1},
		{Path: filepath.Join(album, "CD2", "01.mp3"), DiscFolder: 2},
	}
	if got := walk.folders[album]; !slices.Equal(got, want) {
		t.Errorf("album folder files = %+v, want %+v", got, want)
	}
	if got := walk.folders[filepath.Join(album, "Bonus")]; len(got) != 1 {
		t.Errorf("a folder that is not a disc must be an album folder of its own, got %+v", got)
	}
	if got := walk.folders[filepath.Join(root, "Artist", "Single")]; len(got) != 1 {
		t.Errorf("single folder files = %+v, want 1", got)
	}

	track := filepath.Join(album, "CD2", "01.mp3")
	if got := musicAlbumFolderOf(track, roots); got != album {
		t.Errorf("musicAlbumFolderOf(%s) = %s, want %s", track, got, album)
	}
	scopes := []struct {
		path  string
		isDir bool
		roots []string
		want  string
	}{
		{track, false, roots, album},
		{filepath.Join(album, "CD2"), true, roots, album},
		{filepath.Join(root, "Artist"), true, roots, filepath.Join(root, "Artist")},
		{filepath.Join(album, "Bonus"), true, roots, filepath.Join(album, "Bonus")},
		{filepath.Join(root, "x.mp3"), false, roots, root},
		// A library root named like a disc is not another folder's disc.
		{filepath.Join(root, "cd1"), true, []string{root, filepath.Join(root, "cd1")}, filepath.Join(root, "cd1")},
	}
	for _, tt := range scopes {
		if got := musicScanScope(tt.path, tt.isDir, tt.roots); got != tt.want {
			t.Errorf("musicScanScope(%s) = %s, want %s", tt.path, got, tt.want)
		}
	}
}

// .wma is cataloged in a music library only: a scan of an audiobook or
// podcast library must not start picking up files it left alone before music
// libraries existed.
func TestWMAIsCatalogedInMusicLibrariesOnly(t *testing.T) {
	for kind, want := range map[string]bool{"music": true, "audiobooks": false, "podcasts": false} {
		if got := walkModeFor(kind).acceptsPath("/library/Album/01 Track.wma"); got != want {
			t.Errorf("a %s library walk accepts .wma: %v, want %v", kind, got, want)
		}
		if !walkModeFor(kind).acceptsPath("/library/Album/01 Track.mp3") {
			t.Errorf("a %s library walk does not accept .mp3", kind)
		}
	}
	if SupportsAudioFile("01 Track.WMA") || !SupportsMusicFile("01 Track.WMA") {
		t.Error(".wma must be a music extension and not an audio extension")
	}
}
