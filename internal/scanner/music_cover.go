package scanner

import (
	"context"
	"fmt"
	"io/fs"
	"log/slog"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/Silo-Server/silo-server/internal/catalog"
	"github.com/Silo-Server/silo-server/internal/fspath"
	"github.com/Silo-Server/silo-server/internal/models"
)

// maxMusicSidecarCoverSize is the largest cover image a music scan reads from
// an album folder: metadata.MaxArtworkSourceBytes, the cap on a video
// library's artwork files, which this package cannot import (metadata imports
// scanner). Album scans are often several megabytes over the audiobook limit;
// the cached copies are capped in size whatever the source is.
const maxMusicSidecarCoverSize = 25 << 20

// musicAlbumCoverState is what an album's item says about its cover.
type musicAlbumCoverState struct {
	// Source is the item's poster_source_path: musicSidecarCoverSource of the
	// folder image the cover was read from, or "" for art embedded in a track.
	Source string
	// Locked is true while an admin's images lock holds the cover.
	Locked bool
	// HasPoster is true when the album has a cover of any origin.
	HasPoster bool
	// CreatedAt is when the album was first cataloged.
	CreatedAt time.Time
}

// musicSidecarCover is the cover image of an album folder. The zero value
// stands for a folder without one.
type musicSidecarCover struct {
	Path string
	// Source names the file with its size and modification time; see
	// musicSidecarCoverSource.
	Source  string
	Size    int64
	ModTime time.Time
}

// musicSidecarCoverSource names a cover image in an album folder with its
// size and modification time, in the form metadata.LocalImageSourceURL gives
// a video library's artwork file. A file replaced under its name has another
// source, so the album's cover is read again.
func musicSidecarCoverSource(path string, info fs.FileInfo) string {
	return "file://" + path + "?v=" + strconv.FormatInt(info.Size(), 10) + "-" + strconv.FormatInt(info.ModTime().Unix(), 10)
}

// findMusicSidecarCover returns the cover image of an album folder, or the
// zero value when the folder has none.
func findMusicSidecarCover(dir string) (musicSidecarCover, error) {
	entries, err := fspath.ReadDir(dir)
	if err != nil {
		return musicSidecarCover{}, err
	}
	return pickMusicSidecarCover(dir, entries)
}

// pickMusicSidecarCover picks an album folder's cover image from the folder's
// listing. It prefers names and formats in the order the audiobook scan does.
func pickMusicSidecarCover(dir string, entries []fs.DirEntry) (musicSidecarCover, error) {
	byName := make(map[string]fs.DirEntry, len(entries))
	for _, entry := range entries {
		if isRegularDirEntry(entry) {
			byName[strings.ToLower(entry.Name())] = entry
		}
	}
	for _, name := range sidecarAudiobookCoverNames {
		for _, ext := range sidecarAudiobookCoverExtensions {
			entry := byName[name+ext]
			if entry == nil {
				continue
			}
			info, err := entry.Info()
			if err != nil {
				return musicSidecarCover{}, err
			}
			path := filepath.Join(dir, entry.Name())
			return musicSidecarCover{
				Path: path, Source: musicSidecarCoverSource(path, info), Size: info.Size(), ModTime: info.ModTime(),
			}, nil
		}
	}
	return musicSidecarCover{}, nil
}

// musicCoverRecordedBeforeSources reports whether an album's poster is the
// folder image although no source says so: the album was cataloged before a
// scan recorded sources. That scan gave an album its folder image when the
// image was within the audiobook limit, so a poster without a source, beside
// an image of that size that is no newer than the album, is that image. The
// scan then only records the source, instead of reading and storing every
// cover of a library again. A larger image is one that scan refused, and a
// newer one was added or replaced since: both are read.
func musicCoverRecordedBeforeSources(state musicAlbumCoverState, cover musicSidecarCover) bool {
	return state.Source == "" && state.HasPoster && cover.Path != "" &&
		cover.Size <= maxAudiobookSidecarCoverSize && !cover.ModTime.After(state.CreatedAt)
}

// musicCoverUnreadable ends the source of a folder image that could not be
// read or stored: over the size limit, empty, not an image, or met by a
// failing store. The poster beside such a source is the one the album had.
const musicCoverUnreadable = "#unreadable"

// musicCoverCurrent reports whether an album's cover is the one its folder
// offers: the folder image with this source, or no folder image and a cover
// that was not read from one. A locked cover is always current. With
// skipUnreadable, so is a folder image that failed when it was last tried:
// a scan of an unchanged folder does not read a broken image again until the
// file changes.
func musicCoverCurrent(state musicAlbumCoverState, sidecarSource string, skipUnreadable bool) bool {
	if state.Locked {
		return true
	}
	if sidecarSource == "" {
		return !strings.HasPrefix(state.Source, "file://")
	}
	return state.Source == sidecarSource || (skipUnreadable && state.Source == sidecarSource+musicCoverUnreadable)
}

// musicAlbumCoverStateColumns are the media_items columns a
// musicAlbumCoverState is read from, in scan order.
const musicAlbumCoverStateColumns = `COALESCE(poster_source_path, ''), COALESCE(locked_fields, '{}'::integer[]),
	COALESCE(poster_path, '') <> '', created_at`

// musicAlbumCoverStates reads the cover state of every album the cataloged
// files belong to, by content ID. A failed read is logged and returns nil:
// the scan then leaves the covers of unchanged folders alone.
func (s *Scanner) musicAlbumCoverStates(ctx context.Context, folderID int, cataloged map[string]*models.MediaFile) map[string]musicAlbumCoverState {
	seen := make(map[string]bool)
	var contentIDs []string
	for _, row := range cataloged {
		if row.ContentID != "" && !seen[row.ContentID] {
			seen[row.ContentID] = true
			contentIDs = append(contentIDs, row.ContentID)
		}
	}
	if len(contentIDs) == 0 {
		return nil
	}
	rows, err := s.fileRepo.Pool().Query(ctx, `
		SELECT content_id, `+musicAlbumCoverStateColumns+`
		FROM media_items
		WHERE content_id = ANY($1)`, contentIDs)
	if err != nil {
		slog.WarnContext(ctx, "music scan: album covers not read", "component", "scanner", "folder_id", folderID, "error", err)
		return nil
	}
	defer rows.Close()
	states := make(map[string]musicAlbumCoverState, len(contentIDs))
	for rows.Next() {
		var contentID string
		var state musicAlbumCoverState
		var locked []int
		if err := rows.Scan(&contentID, &state.Source, &locked, &state.HasPoster, &state.CreatedAt); err != nil {
			slog.WarnContext(ctx, "music scan: album covers not read", "component", "scanner", "folder_id", folderID, "error", err)
			return nil
		}
		state.Locked = slices.Contains(locked, lockedFieldImages)
		states[contentID] = state
	}
	if err := rows.Err(); err != nil {
		slog.WarnContext(ctx, "music scan: album covers not read", "component", "scanner", "folder_id", folderID, "error", err)
		return nil
	}
	return states
}

// refreshUnchangedMusicFolderCover takes a new, replaced or removed cover
// image into the album of a folder whose tracks are unchanged, without
// reading the tracks again. A folder that holds several albums has no cover
// image of its own. cover is the folder's image as the walk listed it, so a
// folder whose cover is current costs no read of its own.
func (s *Scanner) refreshUnchangedMusicFolderCover(ctx context.Context, folderID int, folderPath string, files []musicFolderFile, cataloged map[string]*models.MediaFile, covers map[string]musicAlbumCoverState, cover musicSidecarCover) {
	if covers == nil || len(files) == 0 {
		return
	}
	contentID := ""
	for _, file := range files {
		row := cataloged[file.Path]
		if row == nil || row.CanonicalRootPath != folderPath || (contentID != "" && row.ContentID != contentID) {
			return
		}
		contentID = row.ContentID
	}
	state, ok := covers[contentID]
	if !ok {
		return
	}
	if musicCoverCurrent(state, cover.Source, true) {
		return
	}
	s.applyMusicAlbumCover(ctx, folderID, contentID, folderPath, true, files[0].Path)
}

// applyMusicAlbumCover sets an album's poster from the cover image in its
// folder, when ownsFolder says the folder holds this album alone, or else from
// the art embedded in firstTrack. Failures are logged.
func (s *Scanner) applyMusicAlbumCover(ctx context.Context, folderID int, contentID, folderPath string, ownsFolder bool, firstTrack string) {
	if ownsFolder {
		if err := s.applyMusicSidecarCover(ctx, contentID, folderPath); err != nil {
			slog.WarnContext(ctx, "music scan: sidecar cover upload failed", "component", "scanner",
				"folder_id", folderID, "content_id", contentID, "path", folderPath, "error", err)
		}
	}
	if firstTrack == "" {
		return
	}
	// Embedded art fills only an album without a cover.
	if _, err := applyAudiobookEmbeddedCover(ctx, s.itemRepo, s.fileRepo.Pool(), FFmpegPathFromFFprobe(s.ffprobePath), s.imageCacher, firstTrack, contentID); err != nil {
		slog.WarnContext(ctx, "music scan: embedded cover failed", "component", "scanner",
			"folder_id", folderID, "content_id", contentID, "path", firstTrack, "error", err)
	}
}

// applyMusicSidecarCover makes the cover image in an album's folder the
// album's poster, replacing embedded art and an earlier folder image, and
// clears a poster whose folder image is gone. The poster's source path
// records which file it was read from, or which file could not be read. An admin's images lock keeps the
// poster as it is.
func (s *Scanner) applyMusicSidecarCover(ctx context.Context, contentID, folderPath string) error {
	if s.itemRepo == nil || s.imageCacher == nil || contentID == "" || folderPath == "" {
		return nil
	}
	var state musicAlbumCoverState
	var locked []int
	if err := s.fileRepo.Pool().QueryRow(ctx, `
		SELECT `+musicAlbumCoverStateColumns+`
		FROM media_items WHERE content_id = $1`, contentID).Scan(&state.Source, &locked, &state.HasPoster, &state.CreatedAt); err != nil {
		return fmt.Errorf("read album cover state: %w", err)
	}
	state.Locked = slices.Contains(locked, lockedFieldImages)
	cover, err := findMusicSidecarCover(folderPath)
	if err != nil {
		return err
	}
	// An image that failed before is tried again here: this runs for a
	// folder that changed, for a full refresh, and for an unchanged folder
	// only once its image is another file than the one that failed.
	if musicCoverCurrent(state, cover.Source, false) {
		return nil
	}
	if musicCoverRecordedBeforeSources(state, cover) {
		return s.itemRepo.UpdateMetadata(ctx, contentID, &catalog.MetadataUpdate{PosterSourcePath: &cover.Source})
	}
	posterPath, thumbhash := "", ""
	if cover.Path != "" {
		if posterPath, thumbhash, err = s.cacheMusicSidecarCover(ctx, contentID, cover); err != nil {
			return err
		}
	}
	return s.itemRepo.UpdateMetadata(ctx, contentID, &catalog.MetadataUpdate{
		PosterPath:       &posterPath,
		PosterSourcePath: &cover.Source,
		PosterThumbhash:  &thumbhash,
	})
}

// cacheMusicSidecarCover reads an album folder's cover image and stores it.
// A failure is recorded in the album's poster source, beside the poster the
// album keeps, unless the scan was canceled.
func (s *Scanner) cacheMusicSidecarCover(ctx context.Context, contentID string, cover musicSidecarCover) (posterPath, thumbhash string, err error) {
	data, err := readCoverFileUpTo(cover.Path, maxMusicSidecarCoverSize)
	if err == nil {
		posterPath, thumbhash, err = s.imageCacher.CacheAudiobookCover(ctx, data, contentID)
	}
	if err == nil || ctx.Err() != nil {
		return posterPath, thumbhash, err
	}
	failed := cover.Source + musicCoverUnreadable
	if markErr := s.itemRepo.UpdateMetadata(ctx, contentID, &catalog.MetadataUpdate{PosterSourcePath: &failed}); markErr != nil {
		return "", "", fmt.Errorf("%w (and the attempt was not recorded: %w)", err, markErr)
	}
	return "", "", err
}
