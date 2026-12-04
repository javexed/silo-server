package scanner

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io/fs"
	"log/slog"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/Silo-Server/silo-server/internal/fspath"
	"github.com/Silo-Server/silo-server/internal/models"
)

const (
	// musicAlbumItemType is media_items.type for an album in a music library.
	musicAlbumItemType = "music_album"
	// musicBaseType is media_files.base_type for a track file.
	musicBaseType = "music"

	// musicSharedAlbumRootPrefix starts the name that identifies an album
	// sharing its folder with others; see musicAlbumRootPath.
	musicSharedAlbumRootPrefix = "#album-"

	musicVariousArtists = "Various Artists"
	musicUnknownArtist  = "Unknown Artist"
)

// musicFolderFile is one audio file of an album folder as the walk listed it.
// DiscFolder is the number of the disc subfolder that holds it, or 0 for a
// file directly in the album folder.
type musicFolderFile struct {
	Path       string
	DiscFolder int
	// Lyrics is the .lrc file beside the file, if there is one.
	Lyrics musicLyricSidecar
}

// musicTrackFile is one probed audio file with the tags that place it in an
// album. Disc and Track are 0 when the tag is absent or not a positive number.
type musicTrackFile struct {
	Path        string
	Title       string
	Artist      string
	AlbumArtist string
	Album       string
	Year        int
	Disc        int
	Track       int
	Compilation bool
	// ReleaseType is the album's release type as the file's tags name it, one
	// of the models.MusicRelease values, or "".
	ReleaseType string
	// Genres are the file's genres, normalized; see musicTagGenres.
	Genres []string
	// ArtistMBID is the MusicBrainz ID of the track's artist, or "".
	ArtistMBID string
	// Lyrics are the file's lyrics: its .lrc file's, else its tag's.
	Lyrics     musicLyrics
	DiscFolder int
	Probe      *ProbeData
	Size       int64
	ModTime    time.Time
}

// parsedMusicAlbum is one album of an album folder. The scanner write path
// turns it into a media_items row (type 'music_album'), one episodes row per
// track and one media_files row per file.
type parsedMusicAlbum struct {
	// RootPath identifies the album across scans; it is stored as its files'
	// canonical_root_path. It is the album folder when the folder holds one
	// album, and a name below it that no directory has otherwise.
	RootPath string
	// Key is the folded album tag the album's files share, empty for the
	// album of files without one.
	Key    string
	Title  string
	Artist string
	Year   int
	// ReleaseType is the release type most of the album's files name, or "".
	ReleaseType string
	Tracks      []parsedMusicTrack
}

// parsedMusicTrack is one track of an album. Files holds more than one file
// when the folder has the same track twice, such as a FLAC and an MP3 copy.
type parsedMusicTrack struct {
	Disc  int
	Track int
	Title string
	// Artist is the artist tag of the track's first file, which differs from
	// the album's artist on a compilation. Empty when the file has none.
	Artist string
	// Genres and ArtistMBID are those of the track's first file.
	Genres     []string
	ArtistMBID string
	Files      []musicTrackFile
}

// musicAlbumKey folds an album tag so that case and spacing differences
// between the tracks of one album do not split it.
func musicAlbumKey(album string) string {
	return strings.ToLower(strings.Join(strings.Fields(album), " "))
}

// musicAlbumRootPath is the identity of the album keyed albumKey in
// folderPath. A folder's only album is identified by the folder, so
// retagging it keeps the album. Albums that share a folder each get a name
// below it derived from the album key; no such directory exists.
func musicAlbumRootPath(folderPath, albumKey string, shared bool) string {
	if !shared {
		return folderPath
	}
	sum := sha256.Sum256([]byte(albumKey))
	return filepath.Join(folderPath, musicSharedAlbumRootPrefix+hex.EncodeToString(sum[:8]))
}

// musicAlbumRootFolder returns the album folder an album's root path stands
// for: the path itself, or its parent for an album that shares its folder.
// Callers that got a root path from a file's canonical_root_path, such as an
// item refresh, use it to reach a directory that exists.
func musicAlbumRootFolder(rootPath string) string {
	if strings.HasPrefix(filepath.Base(rootPath), musicSharedAlbumRootPrefix) {
		if _, err := fspath.Lstat(rootPath); err != nil {
			return filepath.Dir(rootPath)
		}
	}
	return rootPath
}

// groupMusicAlbums splits the files of one album folder into albums by album
// tag and numbers each album's tracks. Files without an album tag are loose
// tracks: singles filed in a folder of their own, or files no one tagged.
// They form one item named after the folder, which holds them as an album
// holds its tracks and carries the release type models.MusicReleaseLoose, so
// that nothing lists it as an album. The result is ordered by album key, and
// depends only on the files, not on their order.
func groupMusicAlbums(folderPath string, files []musicTrackFile) []parsedMusicAlbum {
	byKey := make(map[string][]musicTrackFile)
	for _, file := range files {
		key := musicAlbumKey(file.Album)
		byKey[key] = append(byKey[key], file)
	}
	keys := make([]string, 0, len(byKey))
	for key := range byKey {
		keys = append(keys, key)
	}
	sort.Strings(keys)

	albums := make([]parsedMusicAlbum, 0, len(keys))
	for _, key := range keys {
		group := byKey[key]
		slices.SortFunc(group, func(a, b musicTrackFile) int { return cmp.Compare(a.Path, b.Path) })
		title := strings.TrimSpace(group[0].Album)
		if title == "" {
			title = filepath.Base(folderPath)
		}
		albums = append(albums, parsedMusicAlbum{
			RootPath:    musicAlbumRootPath(folderPath, key, len(keys) > 1),
			Key:         key,
			Title:       title,
			Artist:      musicAlbumArtist(group),
			Year:        musicAlbumYear(group),
			ReleaseType: musicGroupReleaseType(key, group),
			Tracks:      numberMusicTracks(group),
		})
	}
	return albums
}

// musicAlbumArtist picks the artist an album is filed under: the album
// artist tag when the tracks that have one agree, Various Artists for a
// compilation or an album whose track artists differ, else the artist all
// tracks share. It is never one track's artist on an album with several.
func musicAlbumArtist(files []musicTrackFile) string {
	if name, ok := commonMusicName(files, func(f musicTrackFile) string { return f.AlbumArtist }); ok && name != "" {
		return name
	}
	compilation := false
	for _, file := range files {
		if file.Compilation {
			compilation = true
			break
		}
	}
	name, ok := commonMusicName(files, func(f musicTrackFile) string { return f.Artist })
	switch {
	case compilation || !ok:
		return musicVariousArtists
	case name != "":
		return name
	default:
		return musicUnknownArtist
	}
}

// commonMusicName returns the one name the files carry in the tag get reads,
// ignoring case, spacing and files without the tag. ok is false when two
// files disagree; the name is empty when no file has the tag.
func commonMusicName(files []musicTrackFile, get func(musicTrackFile) string) (name string, ok bool) {
	for _, file := range files {
		value := strings.Join(strings.Fields(get(file)), " ")
		if value == "" {
			continue
		}
		if name == "" {
			name = value
			continue
		}
		if !strings.EqualFold(name, value) {
			return "", false
		}
	}
	return name, true
}

// musicAlbumYear returns the year most of the album's tracks carry, the
// earliest when several are equally common, and 0 when none has one.
func musicAlbumYear(files []musicTrackFile) int {
	counts := make(map[int]int)
	for _, file := range files {
		if file.Year > 0 {
			counts[file.Year]++
		}
	}
	best := 0
	for year, count := range counts {
		if count > counts[best] || (count == counts[best] && year < best) {
			best = year
		}
	}
	return best
}

// musicGroupReleaseType is the release type of the files of one folder that
// share the album key: loose for the files without an album tag, whatever
// their other tags say, else the type the album's files name.
func musicGroupReleaseType(albumKey string, files []musicTrackFile) string {
	if albumKey == "" {
		return models.MusicReleaseLoose
	}
	return musicAlbumReleaseType(files)
}

// musicAlbumReleaseType is the release type most of an album's files name,
// the first in name order on a tie, or "" when none names one.
func musicAlbumReleaseType(files []musicTrackFile) string {
	counts := make(map[string]int)
	for _, file := range files {
		if file.ReleaseType != "" {
			counts[file.ReleaseType]++
		}
	}
	best := ""
	for releaseType, count := range counts {
		if count > counts[best] || (count == counts[best] && releaseType < best) {
			best = releaseType
		}
	}
	return best
}

// musicReleaseTypeTags are the tags an album's release type is read from,
// folded as musicTagReleaseType folds a tag's name. beets writes RELEASETYPE
// and MUSICBRAINZ_ALBUMTYPE to Vorbis comments; beets and Picard write
// "MusicBrainz Album Type" to ID3 and MP4 tags, and "MusicBrainz/Album Type"
// to ASF ones.
var musicReleaseTypeTags = []string{"releasetype", "musicbrainzalbumtype", "albumtype"}

// musicTagReleaseType reads an album's release type from a file's tags. The
// value lists a MusicBrainz primary type and any secondary types, as in
// "album/live" or "album; compilation". A live recording is live and a
// compilation a compilation whatever its primary type; a single and an EP are
// both a single; any other named type is an album.
func musicTagReleaseType(tags map[string]string) string {
	named := make(map[string]bool)
	for key, value := range tags {
		if !slices.Contains(musicReleaseTypeTags, foldMusicTagName(key)) {
			continue
		}
		for _, word := range strings.FieldsFunc(strings.ToLower(value), func(r rune) bool {
			return r == '/' || r == ';' || r == ',' || unicode.IsSpace(r)
		}) {
			named[word] = true
		}
	}
	switch {
	case len(named) == 0:
		return ""
	case named["live"]:
		return models.MusicReleaseLive
	case named["compilation"]:
		return models.MusicReleaseCompilation
	case named["single"] || named["ep"]:
		return models.MusicReleaseSingle
	default:
		return models.MusicReleaseAlbum
	}
}

// numberMusicTracks gives every track of one album a disc and track number
// that no other track of the album has, since the two identify a track's
// row. files must be sorted by path.
//
// The disc is the disc tag, else the disc folder's number, else 1. The track
// is the track tag. Files that share a disc, a track number and a title are
// one track in several copies. A file with no track number, or with a number
// another title on its disc already has, takes the next free number on its
// disc in path order.
func numberMusicTracks(files []musicTrackFile) []parsedMusicTrack {
	type place struct{ disc, track int }
	placed := make(map[place]int)
	highest := make(map[int]int)
	var tracks []parsedMusicTrack
	var unplaced []musicTrackFile

	discOf := func(file musicTrackFile) int {
		return max(cmp.Or(file.Disc, file.DiscFolder), 1)
	}
	add := func(at place, file musicTrackFile) {
		placed[at] = len(tracks)
		highest[at.disc] = max(highest[at.disc], at.track)
		tracks = append(tracks, parsedMusicTrack{
			Disc: at.disc, Track: at.track, Title: file.Title, Artist: file.Artist,
			Genres: file.Genres, ArtistMBID: file.ArtistMBID, Files: []musicTrackFile{file},
		})
	}
	for _, file := range files {
		at := place{discOf(file), file.Track}
		if at.track <= 0 {
			unplaced = append(unplaced, file)
			continue
		}
		idx, taken := placed[at]
		switch {
		case !taken:
			add(at, file)
		case musicAlbumKey(tracks[idx].Title) == musicAlbumKey(file.Title):
			tracks[idx].Files = append(tracks[idx].Files, file)
		default:
			unplaced = append(unplaced, file)
		}
	}
	for _, file := range unplaced {
		disc := discOf(file)
		add(place{disc, highest[disc] + 1}, file)
	}
	slices.SortStableFunc(tracks, func(a, b parsedMusicTrack) int {
		return cmp.Or(cmp.Compare(a.Disc, b.Disc), cmp.Compare(a.Track, b.Track))
	})
	return tracks
}

// musicTrackRow is a cataloged track of an album: its row's content ID and
// the disc and track number the row is stored under.
type musicTrackRow struct {
	ID    string
	Disc  int
	Track int
}

// planMusicTrackMoves returns the cataloged tracks of an album whose disc or
// track number changed since their files were read, each with its new place,
// so the rows can move there and keep the content IDs that favorites, history
// and playlists hang on. rows are the album's cataloged tracks and fileRows
// maps a cataloged file's path to its track's content ID.
//
// A track is the row of its first file that has one. A row moves only to a
// place that is free or that another move frees, so tracks may swap numbers.
// A track whose new place is held by a row that stays is left out: it is
// written to that row, as it was before rows could move.
func planMusicTrackMoves(tracks []parsedMusicTrack, rows []musicTrackRow, fileRows map[string]string) []musicTrackRow {
	type place struct{ disc, track int }
	at := make(map[string]place, len(rows))
	holder := make(map[place]string, len(rows))
	for _, row := range rows {
		at[row.ID] = place{row.Disc, row.Track}
		holder[place{row.Disc, row.Track}] = row.ID
	}
	want := make(map[string]place)
	taken := make(map[string]bool)
	var order []string
	for _, track := range tracks {
		for _, file := range track.Files {
			id := fileRows[file.Path]
			if _, cataloged := at[id]; !cataloged || taken[id] {
				continue
			}
			taken[id] = true
			if to := (place{track.Disc, track.Track}); at[id] != to {
				want[id] = to
				order = append(order, id)
			}
			break
		}
	}
	// Dropping a move keeps its row in place, which may block another.
	for dropped := true; dropped; {
		dropped = false
		for id, to := range want {
			if occupant, held := holder[to]; held {
				if _, moves := want[occupant]; !moves {
					delete(want, id)
					dropped = true
				}
			}
		}
	}
	moves := make([]musicTrackRow, 0, len(want))
	for _, id := range order {
		if to, ok := want[id]; ok {
			moves = append(moves, musicTrackRow{ID: id, Disc: to.disc, Track: to.track})
		}
	}
	return moves
}

// musicAlbumDiscMarker matches a disc marker that ends an album tag: a
// bracketed one such as "(CD 1)", "[Disc 2]" or "(disc 1 of 2)", one set off
// by punctuation such as " - CD 2" or ", Disc 2", or a bare one such as
// " CD1" or " Disc 2". A bare marker is a word of its own before a number of
// one or two digits, so "Abcd 2" and "Laser Disc 1984" are titles.
var musicAlbumDiscMarker = regexp.MustCompile(
	`(?i)(?:\s*[(\[]\s*(?:cd|dis[ck])\s*(\d{1,3})(?:\s*(?:of|/)\s*\d{1,3})?\s*[)\]]|\s*[-,:]\s*(?:cd|dis[ck])\s*(\d{1,3})|\s+(?:cd|dis[ck])\s*(\d{1,2}))\s*$`)

// splitMusicAlbumDisc takes a trailing disc marker off an album tag and
// returns the album's title and the disc the marker names. Taggers that have
// no disc tag write each disc of a set as an album of its own, "Album (CD 1)"
// and "Album (CD 2)"; without the marker the discs group into one album. A tag
// without a marker, or that is nothing but one, comes back whole with disc 0.
func splitMusicAlbumDisc(album string) (title string, disc int) {
	album = strings.TrimSpace(album)
	match := musicAlbumDiscMarker.FindStringSubmatchIndex(album)
	if match == nil || match[0] == 0 {
		return album, 0
	}
	for group := 2; group < len(match); group += 2 {
		if match[group] < 0 {
			continue
		}
		disc, err := strconv.Atoi(album[match[group]:match[group+1]])
		if err != nil || disc <= 0 {
			return album, 0
		}
		return album[:match[0]], disc
	}
	return album, 0
}

// musicTagCompilation reports whether a compilation tag is set. Taggers write
// "1"; "0" and an absent tag both mean it is not.
func musicTagCompilation(raw string) bool {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "0", "false", "no":
		return false
	default:
		return true
	}
}

// musicTrackFromProbe reads the tags that place a file in an album.
func musicTrackFromProbe(ctx context.Context, file musicFolderFile, probed *ProbeData, info fs.FileInfo) musicTrackFile {
	tags := probed.FormatTags
	stem := filepath.Base(file.Path)
	stem = stem[:len(stem)-len(filepath.Ext(stem))]
	// The disc tag places a track before a disc marker in its album tag does.
	album, albumDisc := splitMusicAlbumDisc(tags["album"])
	return musicTrackFile{
		Path:        file.Path,
		Title:       firstNonEmpty(strings.TrimSpace(tags["title"]), stem),
		Artist:      strings.TrimSpace(tags["artist"]),
		AlbumArtist: strings.TrimSpace(firstNonEmpty(tags["album_artist"], tags["albumartist"])),
		Album:       album,
		Year:        parseTagYear(firstNonEmpty(tags["date"], tags["year"])),
		Disc:        cmp.Or(parseTagPosition(firstNonEmpty(tags["disc"], tags["discnumber"])), albumDisc),
		Track:       parseTagPosition(firstNonEmpty(tags["track"], tags["tracknumber"])),
		Compilation: musicTagCompilation(tags["compilation"]),
		ReleaseType: musicTagReleaseType(tags),
		Genres:      musicTagGenres(tags["genre"]),
		ArtistMBID:  musicTagArtistMBID(tags),
		Lyrics:      musicFileLyrics(ctx, file, tags),
		DiscFolder:  file.DiscFolder,
		Probe:       probed,
		Size:        info.Size(),
		ModTime:     normalizeFileModifiedAt(info.ModTime()),
	}
}

// probeMusicFiles probes the files of one album folder side by side. A file
// that cannot be probed, or is still being written, is left out with a
// warning: one bad track does not keep the rest of its album out of the
// catalog, and the next scan reads it again.
func probeMusicFiles(ctx context.Context, ffprobePath string, files []musicFolderFile) ([]musicTrackFile, error) {
	probed := make([]*musicTrackFile, len(files))
	work := make(chan int)
	var wg sync.WaitGroup
	for range min(audiobookScanWorkers(), len(files)) {
		wg.Go(func() {
			for i := range work {
				data, info, err := probeStablePodcastFile(ctx, ffprobePath, files[i].Path)
				if err != nil {
					if ctx.Err() == nil {
						slog.WarnContext(ctx, "music scan: track could not be read; skipping it until the next scan", "component", "scanner",
							"path", files[i].Path, "error", err)
					}
					continue
				}
				track := musicTrackFromProbe(ctx, files[i], data, info)
				probed[i] = &track
			}
		})
	}
	for i := range files {
		work <- i
	}
	close(work)
	wg.Wait()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	tracks := make([]musicTrackFile, 0, len(files))
	for _, track := range probed {
		if track != nil {
			tracks = append(tracks, *track)
		}
	}
	return tracks, nil
}

// musicWalk collects the album folders under the scanned paths.
type musicWalk struct {
	// folders maps each album folder to its audio files, sorted by path.
	folders map[string][]musicFolderFile
	// covers maps each album folder that has a cover image to it, picked
	// from the listing the walk reads anyway.
	covers map[string]musicSidecarCover
	// failed holds the directories that could not be read. Files cataloged
	// under them may still exist.
	failed   []string
	failures scanFailures
}

// walkMusicTree lists the album folders at and below dir. An album folder is
// a directory that holds audio files, either directly or in disc subfolders
// (CD1, Disc 2). Other subdirectories are album folders of their own.
//
// isRoot reports whether a path is a configured library root; a root is never
// read as another folder's disc. Symlinked directories are not followed.
func (w *musicWalk) walkMusicTree(ctx context.Context, dir string, inherited []ignoreRules, isRoot func(string) bool) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if _, done := w.folders[dir]; done {
		// A library root nested in another is reached twice.
		return nil
	}
	entries, rules, skip, err := readMusicDir(dir, inherited)
	if err != nil {
		w.fail(ctx, dir, err)
		return nil
	}
	if skip {
		return nil
	}
	files := musicDirAudio(dir, entries, rules, 0)
	if cover, err := pickMusicSidecarCover(dir, entries); err == nil && cover.Path != "" {
		if w.covers == nil {
			w.covers = make(map[string]musicSidecarCover)
		}
		w.covers[dir] = cover
	}
	for _, entry := range entries {
		if !entry.IsDir() || SkippedDirName(entry.Name()) {
			continue
		}
		sub := filepath.Join(dir, entry.Name())
		if ignoreRulesMatch(rules, sub, true) {
			continue
		}
		disc := audiobookDiscNumber(entry.Name())
		if disc == 0 || isRoot(sub) {
			if err := w.walkMusicTree(ctx, sub, rules, isRoot); err != nil {
				return err
			}
			continue
		}
		discEntries, discRules, skip, err := readMusicDir(sub, rules)
		if err != nil {
			w.fail(ctx, sub, err)
			continue
		}
		if skip {
			continue
		}
		files = append(files, musicDirAudio(sub, discEntries, discRules, disc)...)
		// Folders inside a disc folder are not part of the disc.
		for _, inner := range discEntries {
			if !inner.IsDir() || SkippedDirName(inner.Name()) {
				continue
			}
			innerPath := filepath.Join(sub, inner.Name())
			if ignoreRulesMatch(discRules, innerPath, true) {
				continue
			}
			if err := w.walkMusicTree(ctx, innerPath, discRules, isRoot); err != nil {
				return err
			}
		}
	}
	// Record the folder even when it holds no audio, so it is not read again.
	slices.SortFunc(files, func(a, b musicFolderFile) int { return cmp.Compare(a.Path, b.Path) })
	w.folders[dir] = files
	return nil
}

func (w *musicWalk) fail(ctx context.Context, dir string, err error) {
	if errors.Is(err, fs.ErrNotExist) {
		// Removed since its parent was listed: nothing to protect.
		return
	}
	slog.WarnContext(ctx, "music scan: read folder failed", "component", "scanner", "path", dir, "error", err)
	w.failed = append(w.failed, dir)
	w.failures.addf("read folder %s: %w", dir, err)
}

// readMusicDir lists dir and stacks its ignore file on the inherited rules.
func readMusicDir(dir string, inherited []ignoreRules) (entries []fs.DirEntry, rules []ignoreRules, skip bool, err error) {
	entries, err = fspath.ReadDir(dir)
	if err != nil {
		return nil, nil, false, err
	}
	rules, skip, err = dirIgnoreRules(inherited, dir, dir, entries)
	if err != nil {
		return nil, nil, false, err
	}
	return entries, rules, skip, nil
}

// musicDirAudio returns the audio files directly in dir that the ignore
// rules keep.
func musicDirAudio(dir string, entries []fs.DirEntry, rules []ignoreRules, discFolder int) []musicFolderFile {
	var files []musicFolderFile
	sidecars := musicDirLyricSidecars(dir, entries)
	for _, entry := range entries {
		if entry.IsDir() || !SupportsMusicFile(entry.Name()) {
			continue
		}
		path := filepath.Join(dir, entry.Name())
		if ignoreRulesMatch(rules, path, false) {
			continue
		}
		stem := strings.TrimSuffix(entry.Name(), filepath.Ext(entry.Name()))
		files = append(files, musicFolderFile{Path: path, DiscFolder: discFolder, Lyrics: sidecars[stem]})
	}
	return files
}

// musicAlbumFolderOf returns the album folder a cataloged or listed audio
// file belongs to: its directory, or that directory's parent when the
// directory is a disc folder. It matches what walkMusicTree decides.
func musicAlbumFolderOf(filePath string, libraryRoots []string) string {
	dir := filepath.Dir(filePath)
	if audiobookDiscNumber(filepath.Base(dir)) == 0 || isMusicLibraryRoot(dir, libraryRoots) {
		return dir
	}
	return filepath.Dir(dir)
}

func isMusicLibraryRoot(path string, libraryRoots []string) bool {
	clean := filepath.Clean(path)
	for _, root := range libraryRoots {
		if filepath.Clean(root) == clean {
			return true
		}
	}
	return false
}

// musicScanScope widens a path inside a music library to the directory a
// scoped scan walks: a file is scanned through its album folder, and a disc
// folder through the album folder it belongs to, so the album's tracks are
// grouped and numbered together. Any other directory is walked as it is.
func musicScanScope(path string, isDir bool, libraryRoots []string) string {
	clean := filepath.Clean(path)
	if !isDir {
		return musicAlbumFolderOf(clean, libraryRoots)
	}
	if audiobookDiscNumber(filepath.Base(clean)) == 0 || isMusicLibraryRoot(clean, libraryRoots) {
		return clean
	}
	return filepath.Dir(clean)
}
