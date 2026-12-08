package scanner

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/Silo-Server/silo-server/internal/catalog"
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

// A file retagged into another album of its folder takes its track row out of
// the album it left: no row without a file stays behind for a later track to
// be written to. The album it left sorts first, so it is written while the
// file is still linked to it, and may lose its last file this way.
func TestMusicScanDropsTrackRowOfFileRetaggedToAnotherAlbum(t *testing.T) {
	f := newTrackLibraryFixture(t, "music")
	folder := "Artist/Album"
	tags := func(album, title, track string) map[string]string {
		return map[string]string{"album": album, "artist": "Artist", "title": title, "track": track}
	}
	one := addMusicTrack(t, f, folder+"/01 One.mp3", tags("Album", "One", "1"))
	two := addMusicTrack(t, f, folder+"/02 Two.mp3", tags("Album", "Two", "2"))
	requireCounts(t, "first scan", f.scanFolder(t), 2, 0, 0, 0)
	album := f.fileRow(t, one).contentID

	// trackRows returns how many track rows the album has, and how many track
	// rows of the library have no file.
	trackRows := func(step string) (ofAlbum, fileless int) {
		t.Helper()
		if err := f.pool.QueryRow(context.Background(), `
			SELECT count(*) FILTER (WHERE e.series_id = $2),
			       count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM media_files mf WHERE mf.episode_id = e.content_id))
			FROM episodes e
			WHERE e.series_id = $2 OR e.series_id IN (
				SELECT content_id FROM media_item_libraries WHERE media_folder_id = $1)`,
			f.folder.ID, album).Scan(&ofAlbum, &fileless); err != nil {
			t.Fatalf("%s: count track rows: %v", step, err)
		}
		return ofAlbum, fileless
	}

	addMusicTrack(t, f, folder+"/02 Two.mp3", tags("Album (Deluxe)", "Two", "2"))
	f.scanFolder(t)
	moved := f.fileRow(t, two)
	if moved.contentID == album || moved.itemTitle != "Album (Deluxe)" || moved.episodeID == "" {
		t.Fatalf("retagged track: album %q title %q track %q, want an album of its own titled Album (Deluxe)",
			moved.contentID, moved.itemTitle, moved.episodeID)
	}
	if ofAlbum, fileless := trackRows("one track retagged"); ofAlbum != 1 || fileless != 0 {
		t.Fatalf("one track retagged: the album has %d track rows and the library %d without a file, want 1 and 0", ofAlbum, fileless)
	}
	// The folder is unchanged now, and a scan that skips it must have nothing
	// left to clean up.
	requireCounts(t, "rescan", f.scanFolder(t), 0, 0, 2, 0)

	addMusicTrack(t, f, folder+"/01 One.mp3", tags("Album (Deluxe)", "One", "1"))
	f.scanFolder(t)
	if got := f.fileRow(t, one).contentID; got != moved.contentID {
		t.Fatalf("last track retagged: track one is in album %q, want %q", got, moved.contentID)
	}
	if ofAlbum, fileless := trackRows("last track retagged"); ofAlbum != 0 || fileless != 0 {
		t.Fatalf("last track retagged: the album has %d track rows and the library %d without a file, want 0 and 0", ofAlbum, fileless)
	}
}

// A music scan adopts only music albums. A podcast show cataloged over the
// same folder, as a library whose type was changed in the database would
// have, is not rewritten as an album under the show's content ID, which the
// show's favorites and history hang on. The show has lost its file to the
// album, so the scan may remove it as it removes any item without files.
func TestMusicScanLeavesItemsOfOtherTypesAlone(t *testing.T) {
	f := newTrackLibraryFixture(t, "podcasts")
	episode := f.addEpisode(t, "Show", "01 Pilot.mp3", "Show", "Pilot", "1")
	requireCounts(t, "podcast scan", f.scanFolder(t), 1, 0, 0, 0)
	show := f.fileRow(t, episode)
	if show.itemType != "podcast" {
		t.Fatalf("podcast scan: the file is in an item of type %q, want podcast", show.itemType)
	}

	f.folder.Type = "music"
	if _, err := f.pool.Exec(context.Background(),
		`UPDATE media_folders SET type = 'music' WHERE id = $1`, f.folder.ID); err != nil {
		t.Fatalf("change library type: %v", err)
	}
	f.scanFolder(t)

	track := f.fileRow(t, episode)
	if track.itemType != "music_album" || track.contentID == show.contentID {
		t.Fatalf("music scan: the file is in item %q of type %q, want a music album other than the show %q",
			track.contentID, track.itemType, show.contentID)
	}
	var rewritten bool
	if err := f.pool.QueryRow(context.Background(),
		`SELECT EXISTS (SELECT 1 FROM media_items WHERE content_id = $1 AND type <> 'podcast')`,
		show.contentID).Scan(&rewritten); err != nil {
		t.Fatalf("load the show: %v", err)
	}
	if rewritten {
		t.Fatal("music scan: the show's item is no longer a podcast")
	}
}

// A track is listed with its album: its library membership is written with
// the album folder, before the step that ends a scan restores memberships. A
// first scan of a large library runs for hours, and an album page lists only
// tracks that have one.
func TestMusicScanListsTracksWithTheirAlbum(t *testing.T) {
	f := newTrackLibraryFixture(t, "music")
	one := addMusicTrack(t, f, "Artist/Album/01 One.mp3", map[string]string{"album": "Album", "artist": "Artist", "title": "One", "track": "1"})
	addMusicTrack(t, f, "Artist/Album/02 Two.mp3", map[string]string{"album": "Album", "artist": "Artist", "title": "Two", "track": "2"})

	// The album folders alone, without the steps ScanFolder runs after them.
	if err := f.scanner.scanMusicPaths(context.Background(), f.folder, f.folder.Paths, true, &ScanResult{}); err != nil {
		t.Fatalf("scanMusicPaths: %v", err)
	}
	var listed int
	if err := f.pool.QueryRow(context.Background(), `
		SELECT count(*) FROM episode_libraries el
		JOIN episodes e ON e.content_id = el.episode_id
		WHERE e.series_id = $1 AND el.media_folder_id = $2`,
		f.fileRow(t, one).contentID, f.folder.ID).Scan(&listed); err != nil {
		t.Fatalf("count listed tracks: %v", err)
	}
	if listed != 2 {
		t.Fatalf("%d tracks are in the library once their album folder is written, want 2", listed)
	}
}

// sizeNamingCoverCacher stores no image: the path it returns names the size
// of the image it was given, which tells one cover from another. It counts
// the covers it was given, and refuses one of refuseSize bytes as an image
// that cannot be decoded.
type sizeNamingCoverCacher struct {
	cached     *int
	refuseSize int
}

func (c sizeNamingCoverCacher) CacheAudiobookCover(_ context.Context, data []byte, contentID string) (string, string, error) {
	if c.cached != nil {
		*c.cached++
	}
	if c.refuseSize > 0 && len(data) == c.refuseSize {
		return "", "", errors.New("not an image")
	}
	return fmt.Sprintf("local/audiobooks/%s/poster/original.%d.webp", contentID, len(data)), "thumbhash", nil
}

func (sizeNamingCoverCacher) CacheEbookCover(context.Context, []byte, string) (string, string, error) {
	return "", "", nil
}

func (sizeNamingCoverCacher) CacheExtraStill(context.Context, []byte, string) (string, string, error) {
	return "", "", nil
}

// A cover image added to an album folder, replaced or removed changes the
// album's cover on the next scan although no track changed, and the tracks
// are not read again. An image over the audiobook limit is accepted, a
// removed one gives way to the art embedded in a track, and an admin's
// images lock keeps the cover.
func TestMusicScanFollowsTheFolderCover(t *testing.T) {
	f := newTrackLibraryFixture(t, "music")
	f.scanner.SetImageCacher(sizeNamingCoverCacher{})
	writeFakeTool(t, filepath.Join(filepath.Dir(f.ffprobePath), "ffmpeg"), "#!/bin/sh\nprintf embedded\n")
	folder := filepath.Join(f.root, "Artist", "Album")
	one := addMusicTrack(t, f, "Artist/Album/01 One.mp3", map[string]string{"album": "Album", "artist": "Artist", "title": "One", "track": "1"})
	requireCounts(t, "first scan", f.scanFolder(t), 1, 0, 0, 0)
	album := f.fileRow(t, one).contentID

	requireCover := func(step string, size int, fromFolder bool) {
		t.Helper()
		var poster, source string
		if err := f.pool.QueryRow(context.Background(),
			`SELECT COALESCE(poster_path, ''), COALESCE(poster_source_path, '') FROM media_items WHERE content_id = $1`,
			album).Scan(&poster, &source); err != nil {
			t.Fatalf("%s: load cover: %v", step, err)
		}
		want := fmt.Sprintf("local/audiobooks/%s/poster/original.%d.webp", album, size)
		if poster != want || strings.HasPrefix(source, "file://"+folder+"/") != fromFolder {
			t.Fatalf("%s: cover %q from %q, want %q, from the folder: %v", step, poster, source, want, fromFolder)
		}
	}
	writeCover := func(name string, size int) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(folder, name), bytes.Repeat([]byte{1}, size), 0o644); err != nil {
			t.Fatalf("write %s: %v", name, err)
		}
	}
	requireCover("first scan", len("embedded"), false)

	const overAudiobookLimit = maxAudiobookSidecarCoverSize + 1
	writeCover("cover.jpg", overAudiobookLimit)
	requireCounts(t, "cover added", f.scanFolder(t), 0, 0, 1, 0)
	requireCover("cover added", overAudiobookLimit, true)

	writeCover("cover.jpg", 2048)
	requireCounts(t, "cover replaced", f.scanFolder(t), 0, 0, 1, 0)
	requireCover("cover replaced", 2048, true)

	if err := os.Remove(filepath.Join(folder, "cover.jpg")); err != nil {
		t.Fatalf("remove cover: %v", err)
	}
	f.scanFolder(t)
	requireCover("cover removed", len("embedded"), false)

	if _, err := f.pool.Exec(context.Background(),
		`UPDATE media_items SET locked_fields = ARRAY[$2]::integer[] WHERE content_id = $1`, album, lockedFieldImages); err != nil {
		t.Fatalf("lock images: %v", err)
	}
	writeCover("folder.png", 512)
	f.scanFolder(t)
	requireCover("images locked", len("embedded"), false)
}

// An album cataloged before scans recorded where a cover came from has a
// poster and no source. The first scan after the upgrade must not read and
// store every such cover of a library again: it records the folder image as
// the source and leaves the poster. An image changed since the album was
// cataloged, or one over the audiobook limit that the old scan refused, is
// read.
func TestMusicScanAdoptsCoversFromBeforeSources(t *testing.T) {
	f := newTrackLibraryFixture(t, "music")
	cached := 0
	f.scanner.SetImageCacher(sizeNamingCoverCacher{cached: &cached})
	folder := filepath.Join(f.root, "Artist", "Album")
	one := addMusicTrack(t, f, "Artist/Album/01 One.mp3", map[string]string{"album": "Album", "artist": "Artist", "title": "One", "track": "1"})
	cover := filepath.Join(folder, "cover.jpg")
	writeCover := func(size int) {
		t.Helper()
		if err := os.WriteFile(cover, bytes.Repeat([]byte{1}, size), 0o644); err != nil {
			t.Fatalf("write cover: %v", err)
		}
	}
	writeCover(1024)
	f.scanFolder(t)
	album := f.fileRow(t, one).contentID
	state := func(step string) (poster, source string) {
		t.Helper()
		if err := f.pool.QueryRow(context.Background(),
			`SELECT COALESCE(poster_path, ''), COALESCE(poster_source_path, '') FROM media_items WHERE content_id = $1`,
			album).Scan(&poster, &source); err != nil {
			t.Fatalf("%s: load cover: %v", step, err)
		}
		return poster, source
	}
	forgetSource := func() {
		t.Helper()
		if _, err := f.pool.Exec(context.Background(),
			`UPDATE media_items SET poster_source_path = '' WHERE content_id = $1`, album); err != nil {
			t.Fatalf("clear source: %v", err)
		}
	}
	original, _ := state("first scan")
	if cached != 1 || original == "" {
		t.Fatalf("first scan: stored %d covers, poster %q; want 1 and a poster", cached, original)
	}

	// As the old scan left it: the poster, and no source.
	forgetSource()
	requireCounts(t, "first scan after the upgrade", f.scanFolder(t), 0, 0, 1, 0)
	if poster, source := state("first scan after the upgrade"); cached != 1 || poster != original || !strings.HasPrefix(source, "file://"+cover) {
		t.Fatalf("first scan after the upgrade: stored %d covers, poster %q from %q; want the cover kept (1, %q) and its source recorded", cached, poster, source, original)
	}
	f.scanFolder(t)
	if cached != 1 {
		t.Fatalf("second scan after the upgrade: stored %d covers, want 1", cached)
	}

	// The image was replaced after the album was cataloged.
	forgetSource()
	writeCover(2048)
	f.scanFolder(t)
	if poster, _ := state("image replaced"); cached != 2 || poster == original {
		t.Fatalf("image replaced: stored %d covers, poster %q; want 2 and the new cover", cached, poster)
	}

	// An image the old scan refused for its size, older than the album: the
	// poster the album has is not that image.
	forgetSource()
	writeCover(maxAudiobookSidecarCoverSize + 1)
	old := time.Now().Add(-48 * time.Hour)
	if err := os.Chtimes(cover, old, old); err != nil {
		t.Fatalf("age cover: %v", err)
	}
	f.scanFolder(t)
	if cached != 3 {
		t.Fatalf("image over the old limit: stored %d covers, want 3", cached)
	}
}

// A folder image that cannot be stored is tried once, not on every scan: the
// album keeps the cover it had, and the image is read again when the file
// changes or an admin refreshes the library.
func TestMusicScanTriesAnUnreadableCoverOnce(t *testing.T) {
	f := newTrackLibraryFixture(t, "music")
	tried := 0
	f.scanner.SetImageCacher(sizeNamingCoverCacher{cached: &tried, refuseSize: 666})
	folder := filepath.Join(f.root, "Artist", "Album")
	one := addMusicTrack(t, f, "Artist/Album/01 One.mp3", map[string]string{"album": "Album", "artist": "Artist", "title": "One", "track": "1"})
	cover := filepath.Join(folder, "cover.jpg")
	if err := os.WriteFile(cover, bytes.Repeat([]byte{1}, 666), 0o644); err != nil {
		t.Fatalf("write cover: %v", err)
	}
	f.scanFolder(t)
	f.scanFolder(t)
	f.scanFolder(t)
	if tried != 1 {
		t.Fatalf("three scans tried the broken cover %d times, want once", tried)
	}

	if err := f.scanner.ScanFile(WithMusicLibraryTagReread(context.Background()), one, f.folder); err != nil {
		t.Fatalf("refresh: %v", err)
	}
	if tried != 2 {
		t.Fatalf("a refresh tried the broken cover %d times in all, want 2", tried)
	}

	if err := os.WriteFile(cover, bytes.Repeat([]byte{1}, 700), 0o644); err != nil {
		t.Fatalf("replace cover: %v", err)
	}
	f.scanFolder(t)
	var poster string
	if err := f.pool.QueryRow(context.Background(),
		`SELECT COALESCE(poster_path, '') FROM media_items WHERE content_id = $1`, f.fileRow(t, one).contentID).Scan(&poster); err != nil {
		t.Fatalf("load cover: %v", err)
	}
	if tried != 3 || !strings.HasSuffix(poster, "original.700.webp") {
		t.Fatalf("replaced cover: tried %d times, poster %q; want 3 and the new cover", tried, poster)
	}
}

// An album cataloged before release types were stored has none, and a scan
// that finds its folder unchanged does not read its files to find one: the
// album is listed by its track count until an admin's full refresh of the
// library, which reads every album's tags again and stores the type.
func TestMusicRefreshStoresReleaseTypeOfUnchangedAlbum(t *testing.T) {
	f := newTrackLibraryFixture(t, "music")
	one := addMusicTrack(t, f, "Artist/Album/01 One.mp3", map[string]string{
		"album": "Album", "artist": "Artist", "title": "One", "track": "1", "MusicBrainz Album Type": "album/live"})
	f.scanFolder(t)
	album := f.fileRow(t, one).contentID
	releaseType := func(step string) (stored string) {
		t.Helper()
		if err := f.pool.QueryRow(context.Background(),
			`SELECT album_release_type FROM media_items WHERE content_id = $1`, album).Scan(&stored); err != nil {
			t.Fatalf("%s: load release type: %v", step, err)
		}
		return stored
	}
	if got := releaseType("first scan"); got != "live" {
		t.Fatalf("first scan stored release type %q, want live", got)
	}

	// As a scan from before the column left it.
	if _, err := f.pool.Exec(context.Background(),
		`UPDATE media_items SET album_release_type = '' WHERE content_id = $1`, album); err != nil {
		t.Fatalf("clear release type: %v", err)
	}
	requireCounts(t, "rescan", f.scanFolder(t), 0, 0, 1, 0)
	if got := releaseType("rescan"); got != "" {
		t.Fatalf("a scan of the unchanged folder stored release type %q, want none", got)
	}
	if _, err := f.scanner.ScanFolder(WithMusicLibraryTagReread(context.Background()), f.folder); err != nil {
		t.Fatalf("refresh: %v", err)
	}
	if got := releaseType("refresh"); got != "live" {
		t.Fatalf("a full refresh stored release type %q, want live", got)
	}
}

// Tracks whose files name no album are loose tracks, not an album called
// after their folder: singles filed as "Artist/Non-Album/Title", say. The
// scan keeps them under one item, as it keeps an album's tracks, and marks
// the item so that no listing of albums shows it. A file with an album tag
// in the same folder is an album as before.
func TestMusicScanMarksTracksWithoutAnAlbumLoose(t *testing.T) {
	f := newTrackLibraryFixture(t, "music")
	single := addMusicTrack(t, f, "Artist/Non-Album/Sea of Love.mp3", map[string]string{
		"artist": "Artist", "title": "Sea of Love", "genre": "General Rock; Unknown",
		"MusicBrainz Artist Id": "C3AEB863-7B26-4388-94E8-5A240F2BE21B"})
	other := addMusicTrack(t, f, "Artist/Non-Album/Downtown Train.mp3", map[string]string{"artist": "Artist", "title": "Downtown Train", "track": "3"})
	tagged := addMusicTrack(t, f, "Artist/Non-Album/Stray.mp3", map[string]string{"artist": "Artist", "title": "Stray", "album": "An Album"})
	requireCounts(t, "scan", f.scanFolder(t), 3, 0, 0, 0)

	releaseType := func(path string) (stored string) {
		t.Helper()
		if err := f.pool.QueryRow(context.Background(),
			`SELECT album_release_type FROM media_items WHERE content_id = $1`, f.fileRow(t, path).contentID).Scan(&stored); err != nil {
			t.Fatalf("load release type of %s: %v", path, err)
		}
		return stored
	}
	loose, album := f.fileRow(t, single), f.fileRow(t, tagged)
	if loose.contentID != f.fileRow(t, other).contentID || loose.contentID == album.contentID || loose.episodeID == "" {
		t.Fatalf("loose tracks are in items %q and %q, the tagged track in %q; want the two together and apart from the album",
			loose.contentID, f.fileRow(t, other).contentID, album.contentID)
	}
	// A track's genres and its artist's MusicBrainz ID are stored as its tags
	// name them, normalized.
	var genres []string
	var mbid string
	if err := f.pool.QueryRow(context.Background(),
		`SELECT genres, artist_mbid FROM episodes WHERE content_id = $1`, loose.episodeID).Scan(&genres, &mbid); err != nil {
		t.Fatalf("load track tags: %v", err)
	}
	if len(genres) != 1 || genres[0] != "rock" || mbid != "c3aeb863-7b26-4388-94e8-5a240f2be21b" {
		t.Fatalf("track has genres %q and artist MBID %q, want rock and the lower-cased ID", genres, mbid)
	}
	if got := releaseType(single); got != "loose" {
		t.Fatalf("the tracks without an album tag have release type %q, want loose", got)
	}
	if got := releaseType(tagged); got == "loose" {
		t.Fatal("the track with an album tag is marked loose")
	}
}

// musicAlbumListing returns how many tracks the albums listing counts for
// albumID, how many of its tracks the album's track list holds, and how many
// track rows it has. ok is false when the listing leaves the album out.
func musicAlbumListing(t *testing.T, f *podcastSubtreeFixture, albumID string) (counted, listed, rows int, ok bool) {
	t.Helper()
	ctx := context.Background()
	albums, err := catalog.ListMusicAlbums(ctx, f.pool, catalog.MusicAlbumsQuery{LibraryID: f.folder.ID}, catalog.AccessFilter{})
	if err != nil {
		t.Fatalf("list albums: %v", err)
	}
	for _, album := range albums.Albums {
		if album.ID == albumID {
			counted, ok = album.TrackCount, true
		}
	}
	tracks, err := catalog.ListMusicTracks(ctx, f.pool, catalog.MusicTracksQuery{Source: catalog.MusicTracksAlbum, AlbumID: albumID}, catalog.AccessFilter{})
	if err != nil {
		t.Fatalf("list album tracks: %v", err)
	}
	if err := f.pool.QueryRow(ctx, `SELECT count(*) FROM episodes WHERE series_id = $1`, albumID).Scan(&rows); err != nil {
		t.Fatalf("count track rows: %v", err)
	}
	return counted, len(tracks.Tracks), rows, ok
}

// Tracks removed from an album folder that keeps others leave the album's
// count and track list on the next scan, as an episode whose file is missing
// leaves its series, and every scan after it, although the folder is then
// unchanged. Their rows stay through the grace period: a file that comes back
// takes up its track again. Once the trash is emptied, the rows go too.
func TestMusicScanDropsRemovedTracksFromTheirAlbum(t *testing.T) {
	f := newTrackLibraryFixture(t, "music")
	folder := "Artist/Live"
	var paths []string
	for i, title := range []string{"One", "Two", "Three", "Four"} {
		paths = append(paths, addMusicTrack(t, f, fmt.Sprintf("%s/%02d %s.mp3", folder, i+1, title), map[string]string{
			"album": "Live", "artist": "Artist", "title": title, "track": strconv.Itoa(i + 1)}))
	}
	requireCounts(t, "first scan", f.scanFolder(t), 4, 0, 0, 0)
	album := f.fileRow(t, paths[0]).contentID
	returning := f.fileRow(t, paths[2])
	requireListing := func(step string, wantTracks, wantRows int) {
		t.Helper()
		counted, listed, rows, ok := musicAlbumListing(t, f, album)
		if !ok || counted != wantTracks || listed != wantTracks || rows != wantRows {
			t.Fatalf("%s: album listed=%v with track_count %d, %d tracks in its list and %d track rows; want %d, %d and %d",
				step, ok, counted, listed, rows, wantTracks, wantTracks, wantRows)
		}
	}
	requireListing("first scan", 4, 4)

	removed := map[string][]byte{}
	for _, path := range paths[2:] {
		data, err := os.ReadFile(path)
		if err != nil {
			t.Fatalf("read %s: %v", path, err)
		}
		removed[path] = data
		if err := os.Remove(path); err != nil {
			t.Fatalf("remove %s: %v", path, err)
		}
	}
	requireCounts(t, "two tracks removed", f.scanFolder(t), 0, 0, 2, 2)
	for _, path := range paths[2:] {
		if !f.fileRow(t, path).missing {
			t.Fatalf("removed track %s is not marked missing", path)
		}
	}
	requireListing("two tracks removed", 2, 4)
	requireCounts(t, "rescan of the unchanged folder", f.scanFolder(t), 0, 0, 2, 0)
	requireListing("rescan of the unchanged folder", 2, 4)

	// A removed track comes back: the same track, with its ID.
	if err := os.WriteFile(paths[2], removed[paths[2]], 0o644); err != nil {
		t.Fatalf("restore %s: %v", paths[2], err)
	}
	f.scanFolder(t)
	if got := f.fileRow(t, paths[2]); got.missing || got.episodeID != returning.episodeID {
		t.Fatalf("returned track: missing=%v track %q, want present as %q", got.missing, got.episodeID, returning.episodeID)
	}
	requireListing("a track came back", 3, 4)

	// The trash is emptied of the file still missing, and its track goes
	// with it; the album keeps the rest.
	f.scanner.emptyTrashAfterScan = true
	f.scanner.fileRemovalGrace = 0
	f.scanFolder(t)
	requireListing("trash emptied", 3, 3)
	for _, path := range paths[:3] {
		if got := f.fileRow(t, path); got.missing || got.contentID != album {
			t.Fatalf("trash emptied: track %s is album %q missing=%v, want present in %q", path, got.contentID, got.missing, album)
		}
	}
}

// An album folder emptied of every track leaves the listing with its album,
// while another album of the library stays as it was.
func TestMusicScanDropsAlbumOfRemovedFolder(t *testing.T) {
	f := newTrackLibraryFixture(t, "music")
	kept := addMusicTrack(t, f, "Artist/Kept/01 One.mp3", map[string]string{"album": "Kept", "artist": "Artist", "title": "One", "track": "1"})
	var gone []string
	for i, title := range []string{"One", "Two"} {
		gone = append(gone, addMusicTrack(t, f, fmt.Sprintf("Artist/Gone/%02d %s.mp3", i+1, title), map[string]string{
			"album": "Gone", "artist": "Artist", "title": title, "track": strconv.Itoa(i + 1)}))
	}
	requireCounts(t, "first scan", f.scanFolder(t), 3, 0, 0, 0)
	keptAlbum, goneAlbum := f.fileRow(t, kept).contentID, f.fileRow(t, gone[0]).contentID

	if err := os.RemoveAll(filepath.Join(f.root, "Artist", "Gone")); err != nil {
		t.Fatalf("remove album folder: %v", err)
	}
	requireCounts(t, "album folder removed", f.scanFolder(t), 0, 0, 1, 2)
	if _, _, _, ok := musicAlbumListing(t, f, goneAlbum); ok {
		t.Fatal("the album of a removed folder is still listed")
	}
	if counted, listed, _, ok := musicAlbumListing(t, f, keptAlbum); !ok || counted != 1 || listed != 1 {
		t.Fatalf("the other album: listed=%v with track_count %d and %d tracks, want 1 and 1", ok, counted, listed)
	}
	if got := musicAlbumCount(t, f); got != 1 {
		t.Fatalf("library holds %d albums, want 1", got)
	}
}

// A track row that another scan is giving a file again is not removed as one
// without a file: that scan holds the row from its upsert until it commits,
// and the removal leaves the row to it rather than unlinking the file it
// writes.
func TestMusicScanKeepsFilelessTrackAnotherScanIsWriting(t *testing.T) {
	f := newTrackLibraryFixture(t, "music")
	ctx := context.Background()
	addMusicTrack(t, f, "Artist/Album/01 One.mp3", map[string]string{"album": "Album", "artist": "Artist", "title": "One", "track": "1"})
	two := addMusicTrack(t, f, "Artist/Album/02 Two.mp3", map[string]string{"album": "Album", "artist": "Artist", "title": "Two", "track": "2"})
	f.scanFolder(t)
	row := f.fileRow(t, two)
	// The trash was emptied of the track's file.
	if _, err := f.pool.Exec(ctx, `DELETE FROM media_files WHERE media_folder_id = $1 AND file_path = $2`, f.folder.ID, two); err != nil {
		t.Fatalf("delete file row: %v", err)
	}

	// Another scan finds the file again: it locks the track row, as the
	// episode upsert does, and links a file row to it.
	writer, err := f.pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin writer: %v", err)
	}
	defer func() { _ = writer.Rollback(ctx) }()
	if _, err := writer.Exec(ctx, `SELECT 1 FROM episodes WHERE content_id = $1 FOR NO KEY UPDATE`, row.episodeID); err != nil {
		t.Fatalf("lock track row: %v", err)
	}
	if _, err := writer.Exec(ctx, `
		INSERT INTO media_files (content_id, episode_id, media_folder_id, file_path, base_type)
		VALUES ($1, $2, $3, $4, 'music')`, row.contentID, row.episodeID, f.folder.ID, two); err != nil {
		t.Fatalf("link file row: %v", err)
	}

	done := make(chan error, 1)
	go func() { done <- f.scanner.deleteFilelessMusicTracks(ctx, []string{row.contentID}) }()
	// Let the removal run until it returns or waits on the writer's lock.
	deadline := time.Now().Add(5 * time.Second)
	var finished bool
	var removeErr error
	for !finished && time.Now().Before(deadline) {
		select {
		case removeErr = <-done:
			finished = true
			continue
		default:
		}
		var waiting bool
		if err := f.pool.QueryRow(ctx, `
			SELECT EXISTS (SELECT 1 FROM pg_stat_activity
			WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%FROM episodes e%')`).Scan(&waiting); err != nil {
			t.Fatalf("read waiting queries: %v", err)
		}
		if waiting {
			break
		}
		// Nothing tells a test that another session began to wait on a lock:
		// pg_stat_activity is polled until it shows.
		time.Sleep(20 * time.Millisecond) //nolint:forbidigo // polls pg_stat_activity for the reader's lock wait
	}
	if err := writer.Commit(ctx); err != nil {
		t.Fatalf("commit writer: %v", err)
	}
	if !finished {
		removeErr = <-done
	}
	if removeErr != nil {
		t.Fatalf("remove tracks without a file: %v", removeErr)
	}
	if got := f.fileRow(t, two); got.episodeID != row.episodeID {
		t.Fatalf("the file another scan wrote is linked to track %q, want %q", got.episodeID, row.episodeID)
	}
}
