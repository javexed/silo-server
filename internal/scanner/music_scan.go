package scanner

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"path/filepath"
	"slices"
	"sort"
	"sync/atomic"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/Silo-Server/silo-server/internal/catalog"
	"github.com/Silo-Server/silo-server/internal/fspath"
	"github.com/Silo-Server/silo-server/internal/idgen"
	"github.com/Silo-Server/silo-server/internal/models"
	"github.com/Silo-Server/silo-server/internal/titleutil"
)

const musicMediaKind = "music"

type musicTagRereadKey struct{}

// WithMusicLibraryTagReread marks a library scan as an admin's explicit
// Refresh Metadata of a music library: every album folder the scan reaches is
// read from its files again, even when they match the stored size and
// modification time. Albums and tracks keep their items. Only that admin
// action sets it. MusicTagRereadCount reports how many albums were read.
func WithMusicLibraryTagReread(ctx context.Context) context.Context {
	return context.WithValue(ctx, musicTagRereadKey{}, new(atomic.Int64))
}

// MusicTagRereadCount reports how many albums a scan under ctx's mark read.
func MusicTagRereadCount(ctx context.Context) int64 {
	read, _ := ctx.Value(musicTagRereadKey{}).(*atomic.Int64)
	if read == nil {
		return 0
	}
	return read.Load()
}

// ScanMusicFolder walks a music library and writes one media_items row
// (type 'music_album') per album, one episodes row per track (the disc is the
// season number, the track the episode number) and one media_files row per
// audio file.
//
// Albums are grouped by tag, not by folder: see groupMusicAlbums. An album
// folder whose files are all cataloged with the size and modification time
// they have on disk is not read again.
//
// The returned ScanResult counts track files as the podcast scan counts
// episode files; library ingest reads it to decide whether the scan changed
// the catalog.
func (s *Scanner) ScanMusicFolder(ctx context.Context, folder *models.MediaFolder) (*ScanResult, error) {
	if s == nil || folder == nil {
		return nil, errors.New("ScanMusicFolder: nil scanner or folder")
	}
	result := &ScanResult{}
	if err := s.scanMusicPaths(ctx, folder, folder.Paths, true, result); err != nil {
		return nil, err
	}
	return result, nil
}

// scanMusicSubtree scans the part of a music library at subtreePath, which
// may be a file, with the music pipeline. A library root scans the whole
// library. A file or a disc folder stands for the album folder that holds
// it, so an album's tracks are always grouped and numbered together; any
// other directory is walked with the album folders below it, and the root
// path of an album that shares its folder stands for that folder.
// Missing-file reconciliation is limited to what was walked.
//
// A scope that cannot be inspected is left to the next full library scan, as
// the other subtree scans leave it.
func (s *Scanner) scanMusicSubtree(ctx context.Context, folder *models.MediaFolder, subtreePath string) (*ScanResult, error) {
	if s == nil || folder == nil || s.fileRepo == nil {
		return nil, errors.New("scanMusicSubtree: scanner, folder or file repository not configured")
	}
	clean := musicAlbumRootFolder(filepath.Clean(subtreePath))
	if scopeLibraryRoot(clean, folder.Paths) == "" {
		return nil, fmt.Errorf("music scan: %s is not inside a library root of folder_id=%d", subtreePath, folder.ID)
	}
	result := &ScanResult{}
	// A removed track is reported by its path: scan the album folder it was in.
	isDir := !SupportsMusicFile(clean)
	if info, err := fspath.Stat(clean); err == nil {
		isDir = info.IsDir()
	}
	scopes, fullScan := []string{musicScanScope(clean, isDir, folder.Paths)}, false
	if isMusicLibraryRoot(scopes[0], folder.Paths) {
		scopes, fullScan = folder.Paths, true
	} else if info, err := fspath.Lstat(scopes[0]); err != nil {
		// Lstat, as the walk lists directories: a symlinked directory is not
		// an album folder to a full scan either.
		slog.WarnContext(ctx, "music scan: folder unavailable; leaving it to a full library scan", "component", "scanner",
			"folder_id", folder.ID, "path", scopes[0], "error", err)
		return result, nil
	} else if !info.IsDir() {
		return result, nil
	}
	if err := s.scanMusicPaths(ctx, folder, scopes, fullScan, result); err != nil {
		return nil, err
	}
	if err := s.syncFolderScopedAudioLibraryState(ctx, folder.ID); err != nil {
		return nil, err
	}
	return result, nil
}

// scanMusicPaths indexes the album folders at and below scopes, adding its
// counts to result, then marks the cataloged files under scopes that are gone
// as missing. fullScan is true when scopes are the library's roots.
func (s *Scanner) scanMusicPaths(ctx context.Context, folder *models.MediaFolder, scopes []string, fullScan bool, result *ScanResult) error {
	if s.fileRepo == nil {
		return errors.New("fileRepo not configured on Scanner")
	}
	// Read every scope's cataloged files before listing any of them, as the
	// podcast scan does: missing-file reconciliation marks only these rows, so
	// a track another scan catalogs meanwhile is never taken for a missing one.
	cataloged := make(map[string][]catalogedPodcastFile, len(scopes))
	before := make(map[string]*models.MediaFile)
	for _, scope := range scopes {
		rows, err := s.fileRepo.GetByFolderAndPathPrefix(ctx, folder.ID, scope)
		if err != nil {
			return fmt.Errorf("music scan: listing cataloged files for %s: %w", scope, err)
		}
		cataloged[scope] = catalogedPodcastFiles(rows)
		for _, row := range rows {
			if row != nil {
				before[row.FilePath] = row
			}
		}
	}
	// present counts each album folder's cataloged tracks that are not missing.
	present := make(map[string]int)
	var albumIDs []string
	for _, row := range before {
		if row.MissingSince == nil {
			present[musicAlbumFolderOf(row.FilePath, folder.Paths)]++
		}
		if row.BaseType == musicBaseType && row.ContentID != "" {
			albumIDs = append(albumIDs, row.ContentID)
		}
	}
	slices.Sort(albumIDs)
	albumIDs = slices.Compact(albumIDs)

	walk, reconcileScopes, attempted, err := walkMusicScopes(ctx, folder, scopes)
	if err != nil {
		return err
	}

	// Record every listed file before reading any, so a folder that fails
	// keeps its catalog rows instead of having them marked missing.
	seenPaths := make(map[string]bool)
	folderPaths := make([]string, 0, len(walk.folders))
	for folderPath, files := range walk.folders {
		if len(files) == 0 {
			continue
		}
		folderPaths = append(folderPaths, folderPath)
		for _, file := range files {
			seenPaths[file.Path] = true
		}
	}
	sort.Strings(folderPaths)

	reread, _ := ctx.Value(musicTagRereadKey{}).(*atomic.Int64)
	var covers map[string]musicAlbumCoverState
	var lyricFiles map[string]string
	if reread == nil {
		covers = s.musicAlbumCoverStates(ctx, folder.ID, before)
		lyricFiles = musicLyricSidecarVersions(ctx, s.fileRepo.Pool(), folder.ID)
	}
	episodeOf := func(path string) string { return before[path].EpisodeID }
	succeeded := 0
	failed := walk.failed
	for _, folderPath := range folderPaths {
		if err := ctx.Err(); err != nil {
			return err
		}
		attempted++
		files := walk.folders[folderPath]
		// A folder is read again when a track changed, or an .lrc file beside
		// one was added, replaced or removed.
		if reread == nil && len(files) == present[folderPath] && musicFolderUnchanged(files, before) &&
			musicFolderLyricsUnchanged(files, episodeOf, lyricFiles) {
			// The tracks are as cataloged; the folder's cover image may not be.
			s.refreshUnchangedMusicFolderCover(ctx, folder.ID, folderPath, files, before, covers, walk.covers[folderPath])
			succeeded++
			continue
		}
		albums, err := s.indexMusicAlbumFolder(ctx, folder, folderPath, files)
		if reread != nil {
			reread.Add(int64(albums))
		}
		if err != nil {
			if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
				return err
			}
			slog.WarnContext(ctx, "music scan: album folder failed", "component", "scanner",
				"folder_id", folder.ID, "path", folderPath, "error", err)
			walk.failures.addf("%s: %w", folderPath, err)
			failed = append(failed, folderPath)
			// One bad folder should not stop the scan.
			continue
		}
		succeeded++
	}
	if attempted > 0 && succeeded == 0 && walk.failures.len() > 0 {
		return fmt.Errorf("music scan failed for every attempted folder_id=%d: %w", folder.ID, walk.failures.join())
	}

	return s.finishMusicScan(ctx, folder, scopes, reconcileScopes, cataloged, albumIDs, seenPaths, failed, fullScan, result)
}

// finishMusicScan adds the scan's file counts to result and marks the
// cataloged files under reconcileScopes that the scan did not list as missing.
// A missing track leaves its album's listing at once, with its library
// membership, and keeps its rows for the grace period, so a file that comes
// back takes up its track again. Once the trash is emptied of a track's last
// file, the track row goes too, for the albums cataloged under scopes
// (albumIDs): the folder of an album that kept other tracks is unchanged from
// then on, so no later scan would write the album and drop the row.
func (s *Scanner) finishMusicScan(ctx context.Context, folder *models.MediaFolder, scopes, reconcileScopes []string, cataloged map[string][]catalogedPodcastFile, albumIDs []string, seenPaths map[string]bool, failed []string, fullScan bool, result *ScanResult) error {
	beforeFiles := make(map[string]catalogedPodcastFile)
	for _, files := range cataloged {
		for _, mf := range files {
			beforeFiles[mf.path] = mf
		}
	}
	counted := make(map[string]bool, len(seenPaths))
	for _, scope := range scopes {
		after, err := s.fileRepo.GetByFolderAndPathPrefix(ctx, folder.ID, scope)
		if err != nil {
			return fmt.Errorf("music scan: listing cataloged files for %s: %w", scope, err)
		}
		countIndexedPodcastFiles(result, beforeFiles, after, seenPaths, counted)
	}
	if err := s.reconcileTrackFilesMissing(ctx, folder, musicMediaKind, reconcileScopes, cataloged, seenPaths, fullScan, result, failed); err != nil {
		slog.WarnContext(ctx, "music scan: missing-file reconcile failed", "component", "scanner", "folder_id", folder.ID, "error", err)
		return nil
	}
	if err := s.deleteFilelessMusicTracks(ctx, albumIDs); err != nil {
		slog.WarnContext(ctx, "music scan: removing tracks without a file failed", "component", "scanner", "folder_id", folder.ID, "error", err)
	}
	return nil
}

// deleteFilelessMusicTracks removes the track rows of albumIDs that no file
// row points at any more; see deleteFilelessMusicTracksTx.
func (s *Scanner) deleteFilelessMusicTracks(ctx context.Context, albumIDs []string) error {
	if len(albumIDs) == 0 {
		return nil
	}
	tx, err := s.fileRepo.Pool().Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin removing tracks without a file: %w", err)
	}
	defer func() { _ = tx.Rollback(context.WithoutCancel(ctx)) }()
	if err := deleteFilelessMusicTracksTx(ctx, tx, albumIDs); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// walkMusicScopes lists the album folders at and below scopes. It returns
// the walk, the scopes that take part in missing-file reconciliation and how
// many scopes could not be read.
func walkMusicScopes(ctx context.Context, folder *models.MediaFolder, scopes []string) (walk *musicWalk, reconcileScopes []string, unreadable int, err error) {
	walk = &musicWalk{folders: make(map[string][]musicFolderFile)}
	isRoot := func(path string) bool { return isMusicLibraryRoot(path, folder.Paths) }
	for _, scope := range scopes {
		// Read the scope first, even when an outer root's rules exclude it,
		// so an unreadable root is protected as a failed one.
		_, err := fspath.ReadDir(scope)
		var inherited []ignoreRules
		var skip bool
		if err == nil {
			inherited, skip, err = scanRootIgnoreRules(scope, folder.Paths)
		}
		if err != nil {
			slog.WarnContext(ctx, "music scan: read root failed", "component", "scanner", "root", scope, "error", err)
			walk.failed = append(walk.failed, scope)
			walk.failures.addf("read root %s: %w", scope, err)
			unreadable++
			continue
		}
		// An ignored scope still takes part in missing-file reconciliation,
		// so its catalog rows are retired instead of being kept forever.
		reconcileScopes = append(reconcileScopes, scope)
		if skip {
			continue
		}
		if err := walk.walkMusicTree(ctx, scope, inherited, isRoot); err != nil {
			return nil, nil, 0, err
		}
	}
	return walk, reconcileScopes, unreadable, nil
}

// musicFolderUnchanged reports whether every listed file of an album folder
// is cataloged as a track with the size and modification time it has now.
// The caller has checked that the folder has no other cataloged track, so the
// folder's albums would be written exactly as they are.
func musicFolderUnchanged(files []musicFolderFile, cataloged map[string]*models.MediaFile) bool {
	for _, file := range files {
		row := cataloged[file.Path]
		if row == nil || row.MissingSince != nil || row.BaseType != musicBaseType ||
			row.ContentID == "" || row.EpisodeID == "" || row.FileModifiedAt == nil {
			return false
		}
		info, err := fspath.Stat(file.Path)
		if err != nil || info.Size() != row.FileSize ||
			!normalizeFileModifiedAt(info.ModTime()).Equal(*row.FileModifiedAt) {
			return false
		}
	}
	return true
}

// indexMusicAlbumFolder reads the tags of one album folder's files, groups
// them into albums and writes the albums. It returns how many it wrote.
func (s *Scanner) indexMusicAlbumFolder(ctx context.Context, folder *models.MediaFolder, folderPath string, files []musicFolderFile) (int, error) {
	tracks, err := probeMusicFiles(ctx, s.ffprobePath, files)
	if err != nil {
		return 0, err
	}
	if len(tracks) == 0 {
		return 0, fmt.Errorf("no readable track in %s", folderPath)
	}
	albums := groupMusicAlbums(folderPath, tracks)

	// As for a podcast show: a deadlock with a writer that locks the same
	// rows in another order fails one of the two, so start again.
	var contentIDs []string
	if err := catalog.RetryOnDeadlock(ctx, func() error {
		var err error
		contentIDs, err = s.writeMusicAlbumFolder(ctx, folder, folderPath, albums)
		return err
	}); err != nil {
		return 0, err
	}

	for i, album := range albums {
		contentID := contentIDs[i]
		if err := s.upsertMusicAlbumArtist(ctx, contentID, album.Artist); err != nil {
			slog.WarnContext(ctx, "music scan: album artist not saved", "component", "scanner",
				"folder_id", folder.ID, "content_id", contentID, "error", err)
		}
		first := ""
		if len(album.Tracks) > 0 {
			first = album.Tracks[0].Files[0].Path
		}
		// Albums that share a folder share any cover image there; only a
		// folder's only album takes it.
		s.applyMusicAlbumCover(ctx, folder.ID, contentID, folderPath, album.RootPath == folderPath, first)
		slog.InfoContext(ctx, "music scan: indexed", "component", "scanner",
			"folder_id", folder.ID,
			"content_id", contentID,
			"title", album.Title,
			"artist", album.Artist,
			"tracks", len(album.Tracks),
		)
	}
	return len(albums), nil
}

// writeMusicAlbumFolder finds or creates each album of one album folder and
// writes its tracks, files and library membership, all in one transaction. It
// returns the albums' content_ids in the order of albums.
//
// The transaction and the folder lock serve the purpose they serve for a
// podcast show (writePodcastShow): two scans of one folder never both create
// its albums, and a scan that stops early leaves no album without files.
func (s *Scanner) writeMusicAlbumFolder(ctx context.Context, folder *models.MediaFolder, folderPath string, albums []parsedMusicAlbum) ([]string, error) {
	if s.itemRepo == nil || s.episodeRepo == nil {
		return nil, errors.New("itemRepo or episodeRepo not configured on Scanner")
	}
	tx, err := s.fileRepo.Pool().Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin music album transaction: %w", err)
	}
	cleanupCtx, cancelCleanup := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancelCleanup()
	defer func() { _ = tx.Rollback(cleanupCtx) }()
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
		fmt.Sprintf("music-folder:%d:%s", folder.ID, folderPath),
	); err != nil {
		return nil, fmt.Errorf("lock music folder %s: %w", folderPath, err)
	}

	// Lock the folder's files before writing any track, for the lock order
	// upsertPodcastEpisodesAndFiles explains.
	var paths []string
	for _, album := range albums {
		for _, track := range album.Tracks {
			for _, file := range track.Files {
				paths = append(paths, file.Path)
			}
		}
	}
	if err := s.fileRepo.LockByPathsTx(ctx, tx, paths); err != nil {
		return nil, err
	}

	// A file retagged into another album leaves its track row behind in the
	// album it left, which may be written before the file moves or not be in
	// the folder any more: remember every album the files are linked to now.
	rows, err := tx.Query(ctx, `
		SELECT DISTINCT content_id FROM media_files
		WHERE file_path = ANY($1) AND content_id IS NOT NULL AND episode_id IS NOT NULL AND base_type = $2`,
		paths, musicBaseType)
	if err != nil {
		return nil, fmt.Errorf("list albums of %s: %w", folderPath, err)
	}
	linked, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, fmt.Errorf("list albums of %s: %w", folderPath, err)
	}

	contentIDs := make([]string, 0, len(albums))
	for _, album := range albums {
		contentID, created, err := s.findOrCreateMusicAlbumTx(ctx, tx, folder.ID, folderPath, album, contentIDs)
		if err != nil {
			return nil, fmt.Errorf("upsert music album %q: %w", album.Title, err)
		}
		if err := s.upsertMusicTracksAndFiles(ctx, tx, folder, contentID, folderPath, album); err != nil {
			return nil, fmt.Errorf("upsert tracks of %q: %w", album.Title, err)
		}
		// An existing album is updated after its tracks, never before, as an
		// existing podcast show is.
		if !created {
			if err := s.updateMusicAlbumTx(ctx, tx, contentID, album); err != nil {
				return nil, fmt.Errorf("upsert music album %q: %w", album.Title, err)
			}
		}
		// The shared item upsert knows no release type; only an album has one.
		if _, err := tx.Exec(ctx, `UPDATE media_items SET album_release_type = $2 WHERE content_id = $1 AND album_release_type <> $2`,
			contentID, album.ReleaseType); err != nil {
			return nil, fmt.Errorf("store release type of %q: %w", album.Title, err)
		}
		contentIDs = append(contentIDs, contentID)
	}
	// Only now has every file of the folder its album and track.
	for _, contentID := range contentIDs {
		if !slices.Contains(linked, contentID) {
			linked = append(linked, contentID)
		}
	}
	if err := deleteFilelessMusicTracksTx(ctx, tx, linked); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit music album transaction: %w", err)
	}
	return contentIDs, nil
}

// findOrCreateMusicAlbumTx returns the content_id of the album already linked
// to the album's root path, or creates a new row and reports that it did.
//
// A folder's only album is identified by the folder and albums that share a
// folder by a name below it, so an album changes root path when a second
// album joins its folder or the other albums leave. It is looked up under the
// other form as well, and keeps its item, favorites and history. taken holds
// the items this folder's other albums already use.
func (s *Scanner) findOrCreateMusicAlbumTx(ctx context.Context, tx pgx.Tx, folderID int, folderPath string, album parsedMusicAlbum, taken []string) (string, bool, error) {
	existingID, err := s.findMusicAlbumByRootPathTx(ctx, tx, folderID, album.RootPath)
	if err != nil {
		return "", false, err
	}
	if existingID == "" {
		existingID, err = s.findMusicAlbumUnderOtherRootTx(ctx, tx, folderID, folderPath, album)
		if err != nil {
			return "", false, err
		}
	}
	if existingID != "" && !slices.Contains(taken, existingID) {
		return existingID, false, nil
	}

	id, err := idgen.NextID()
	if err != nil {
		return "", false, fmt.Errorf("generate content_id: %w", err)
	}
	item := &models.MediaItem{
		ContentID: id,
		Type:      musicAlbumItemType,
		Title:     album.Title,
		SortTitle: titleutil.DeriveDefaultSortTitle(album.Title),
		Year:      album.Year,
	}
	if err := s.itemRepo.UpsertTx(ctx, tx, item); err != nil {
		return "", false, err
	}
	return id, true, nil
}

// findMusicAlbumByRootPathTx returns the content_id of the music album linked
// to rootPath, or "" when there is none. The shared lookup prefers an item of
// the type it is given and falls back to any other, and matches files below
// rootPath that have no root path of their own: an audiobook or a podcast
// show over the same files is never taken for an album, which would rewrite
// it as one.
func (s *Scanner) findMusicAlbumByRootPathTx(ctx context.Context, tx pgx.Tx, folderID int, rootPath string) (string, error) {
	contentID, err := s.fileRepo.FindContentIDByRootPathTx(ctx, tx, folderID, rootPath, musicAlbumItemType)
	if err != nil {
		return "", fmt.Errorf("find album by root path: %w", err)
	}
	if contentID == "" {
		return "", nil
	}
	item, err := s.itemRepo.GetByIDTx(ctx, tx, contentID)
	if err != nil {
		return "", fmt.Errorf("load album %s: %w", contentID, err)
	}
	if item.Type != musicAlbumItemType {
		return "", nil
	}
	return contentID, nil
}

// findMusicAlbumUnderOtherRootTx looks the album up under the root path it
// had while its folder held one album if it now holds several, and the other
// way round. It returns "" when no item is there.
func (s *Scanner) findMusicAlbumUnderOtherRootTx(ctx context.Context, tx pgx.Tx, folderID int, folderPath string, album parsedMusicAlbum) (string, error) {
	shared := album.RootPath != folderPath
	otherID, err := s.findMusicAlbumByRootPathTx(ctx, tx, folderID, musicAlbumRootPath(folderPath, album.Key, !shared))
	if err != nil {
		return "", err
	}
	if otherID == "" || !shared {
		return otherID, nil
	}
	// The folder path may belong to another album of the folder: take its
	// item only when it has this album's title.
	other, err := s.itemRepo.GetByIDTx(ctx, tx, otherID)
	if err != nil {
		return "", fmt.Errorf("load album %s: %w", otherID, err)
	}
	if musicAlbumKey(other.Title) != musicAlbumKey(album.Title) {
		return "", nil
	}
	return otherID, nil
}

// updateMusicAlbumTx applies the album's tags to an existing item.
func (s *Scanner) updateMusicAlbumTx(ctx context.Context, tx pgx.Tx, contentID string, album parsedMusicAlbum) error {
	existing, err := s.itemRepo.GetByIDTx(ctx, tx, contentID)
	if err != nil {
		return fmt.Errorf("load existing album %s: %w", contentID, err)
	}
	sortTitle := titleutil.DeriveDefaultSortTitle(album.Title)
	if existing.Type != musicAlbumItemType {
		return fmt.Errorf("item %s is a %s, not a music album", contentID, existing.Type)
	}
	if existing.Title == album.Title && existing.SortTitle == sortTitle && existing.Year == album.Year {
		return nil
	}
	existing.Title = album.Title
	existing.SortTitle = sortTitle
	existing.Year = album.Year
	if err := s.itemRepo.UpsertTx(ctx, tx, existing); err != nil {
		return fmt.Errorf("update album %s: %w", contentID, err)
	}
	return nil
}

// upsertMusicTracksAndFiles writes one episodes row per track of the album
// and one media_files row per file, plus the library membership of the album
// and of its tracks, in the caller's transaction. The disc is stored as the season number and the
// track as the episode number, on the episode and on its files.
func (s *Scanner) upsertMusicTracksAndFiles(ctx context.Context, tx pgx.Tx, folder *models.MediaFolder, albumContentID, folderPath string, album parsedMusicAlbum) error {
	if err := moveRetaggedMusicTracksTx(ctx, tx, albumContentID, album); err != nil {
		return err
	}
	var files []models.MediaFile
	for _, track := range album.Tracks {
		// A file removed since it was probed is left as the scan that saw it
		// gone leaves it; see upsertPodcastEpisodesAndFiles.
		present := make([]musicTrackFile, 0, len(track.Files))
		for _, file := range track.Files {
			if _, err := fspath.Stat(file.Path); err == nil {
				present = append(present, file)
			}
		}
		if len(present) == 0 {
			continue
		}
		episodeID, err := idgen.NextID()
		if err != nil {
			return fmt.Errorf("generate track content_id: %w", err)
		}
		episode := &models.Episode{
			ContentID:     episodeID,
			SeriesID:      albumContentID,
			SeasonNumber:  track.Disc,
			EpisodeNumber: track.Track,
			Title:         track.Title,
		}
		// The upsert writes back the stored content_id of an existing track.
		if err := s.episodeRepo.UpsertTx(ctx, tx, episode); err != nil {
			return fmt.Errorf("upsert track %q: %w", track.Title, err)
		}
		if err := storeMusicTrackTagsTx(ctx, tx, episode.ContentID, track); err != nil {
			return err
		}
		if err := storeMusicTrackLyricsTx(ctx, tx, episode.ContentID, track); err != nil {
			return err
		}
		for _, file := range present {
			mf := models.MediaFile{
				ContentID:          albumContentID,
				EpisodeID:          episode.ContentID,
				SeasonNumber:       track.Disc,
				EpisodeNumber:      track.Track,
				MediaFolderID:      folder.ID,
				CanonicalRootPath:  album.RootPath,
				ObservedRootPath:   folderPath,
				ContentGroupKey:    albumContentID,
				GroupKeyVersion:    1,
				BaseTitle:          album.Title,
				BaseYear:           album.Year,
				BaseType:           musicBaseType,
				IdentityConfidence: musicIdentityConfidence(file),
				FilePath:           file.Path,
				ProbeSource:        probeSourceLocal,
			}
			applyProbeData(&mf, file.Probe, probeSourceLocal)
			mf.FileSize = file.Size
			modTime := file.ModTime
			mf.FileModifiedAt = &modTime
			files = append(files, mf)
		}
	}
	if err := s.fileRepo.UpsertBatchTx(ctx, tx, files); err != nil {
		return fmt.Errorf("upsert media files for %s: %w", folderPath, err)
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO media_item_libraries (content_id, media_folder_id, first_seen_at)
		VALUES ($1, $2, NOW())
		ON CONFLICT (content_id, media_folder_id) DO NOTHING
	`, albumContentID, folder.ID); err != nil {
		return fmt.Errorf("upsert album library membership: %w", err)
	}
	// A track is listed through its own library membership. The scan's last
	// step restores every membership of the library; writing a track's here
	// lists it with its album, not when a long first scan ends.
	var added bool
	if err := tx.QueryRow(ctx, `
		WITH inserted AS (
			INSERT INTO episode_libraries (
				episode_id, media_folder_id, first_seen_at, first_seen_scan_run_id
			)
			SELECT mf.episode_id,
			       mf.media_folder_id,
			       MIN(mf.created_at),
			       (array_agg(mf.first_seen_scan_run_id ORDER BY mf.created_at ASC, mf.id ASC))[1]
			FROM media_files mf
			JOIN episodes e ON e.content_id = mf.episode_id
			WHERE mf.content_id = $1
			  AND mf.media_folder_id = $2
			  AND mf.missing_since IS NULL
			GROUP BY mf.episode_id, mf.media_folder_id
			ON CONFLICT (episode_id, media_folder_id) DO NOTHING
			RETURNING 1
		)
		SELECT EXISTS (SELECT 1 FROM inserted)
	`, albumContentID, folder.ID).Scan(&added); err != nil {
		return fmt.Errorf("upsert track library memberships: %w", err)
	}
	if added {
		if err := catalog.RecomputeSeriesEpisodeMembershipDenorms(ctx, tx, []string{albumContentID}); err != nil {
			return fmt.Errorf("upsert track library memberships: %w", err)
		}
	}
	return nil
}

// storeMusicTrackTagsTx writes what the shared episode upsert does not know
// and only music has: the track's artist, genres and artist MBID.
func storeMusicTrackTagsTx(ctx context.Context, tx pgx.Tx, episodeID string, track parsedMusicTrack) error {
	genres := track.Genres
	if genres == nil {
		genres = []string{}
	}
	if _, err := tx.Exec(ctx, `
		UPDATE episodes SET artist = $2, genres = $3, artist_mbid = $4
		WHERE content_id = $1 AND (artist <> $2 OR genres <> $3 OR artist_mbid <> $4)`,
		episodeID, track.Artist, genres, track.ArtistMBID); err != nil {
		return fmt.Errorf("store artist of track %q: %w", track.Title, err)
	}
	return nil
}

// moveRetaggedMusicTracksTx gives the album's cataloged tracks whose disc or
// track number changed their new numbers before the tracks are written, so a
// retagged track is found under its new numbers and keeps its content ID
// instead of getting a second row. See planMusicTrackMoves.
func moveRetaggedMusicTracksTx(ctx context.Context, tx pgx.Tx, albumContentID string, album parsedMusicAlbum) error {
	rows, err := tx.Query(ctx,
		`SELECT content_id, season_number, episode_number FROM episodes WHERE series_id = $1`, albumContentID)
	if err != nil {
		return fmt.Errorf("list cataloged tracks: %w", err)
	}
	cataloged, err := pgx.CollectRows(rows, pgx.RowToStructByPos[musicTrackRow])
	if err != nil {
		return fmt.Errorf("list cataloged tracks: %w", err)
	}
	if len(cataloged) == 0 {
		return nil
	}
	var paths []string
	for _, track := range album.Tracks {
		for _, file := range track.Files {
			paths = append(paths, file.Path)
		}
	}
	rows, err = tx.Query(ctx, `
		SELECT file_path, episode_id FROM media_files
		WHERE content_id = $1 AND episode_id IS NOT NULL AND file_path = ANY($2)`, albumContentID, paths)
	if err != nil {
		return fmt.Errorf("list cataloged track files: %w", err)
	}
	type fileRow struct{ Path, EpisodeID string }
	links, err := pgx.CollectRows(rows, pgx.RowToStructByPos[fileRow])
	if err != nil {
		return fmt.Errorf("list cataloged track files: %w", err)
	}
	fileRows := make(map[string]string, len(links))
	for _, link := range links {
		fileRows[link.Path] = link.EpisodeID
	}

	moves := planMusicTrackMoves(album.Tracks, cataloged, fileRows)
	// Two tracks may swap numbers, and a row cannot take a number another
	// still has: every moving row first goes to a place no track uses.
	for i, move := range moves {
		if _, err := tx.Exec(ctx,
			`UPDATE episodes SET season_number = -1, episode_number = $3 WHERE content_id = $1 AND series_id = $2`,
			move.ID, albumContentID, -(i + 1)); err != nil {
			return fmt.Errorf("move retagged track %s: %w", move.ID, err)
		}
	}
	for _, move := range moves {
		if _, err := tx.Exec(ctx,
			`UPDATE episodes SET season_number = $3, episode_number = $4, updated_at = NOW() WHERE content_id = $1 AND series_id = $2`,
			move.ID, albumContentID, move.Disc, move.Track); err != nil {
			return fmt.Errorf("move retagged track %s: %w", move.ID, err)
		}
	}
	return nil
}

// deleteFilelessMusicTracksTx removes the albums' track rows that no file
// row points at any more. A track is its files: a row is left without one
// when a retagged track was written to another row because its own could not
// move, when its file was retagged into another album, or by a scan from
// before rows moved, or when the trash is emptied of a missing track's file.
// A track whose file is missing keeps its file row, and so its track row,
// until then.
//
// It runs once every album of a folder is written, and at the end of a scan
// for the albums it covers. Run per album, it would miss the row of a file
// that an album written later takes over, and the next scan skips the
// unchanged folder.
//
// Another scan may be giving a file to a track row meanwhile: the episode
// upsert locks the row before the file is written, and a delete that read the
// row as fileless before that file committed would unlink it (the file's
// episode_id is set null). So the rows found fileless are locked first,
// skipping any another transaction holds, and the delete checks each again
// on a snapshot taken after the lock, as deleteStaleEpisodeMemberships
// rechecks a membership. A skipped row is left for a later scan.
func deleteFilelessMusicTracksTx(ctx context.Context, tx pgx.Tx, albumContentIDs []string) error {
	rows, err := tx.Query(ctx, `
		SELECT e.content_id FROM episodes e
		WHERE e.series_id = ANY($1)
		  AND NOT EXISTS (SELECT 1 FROM media_files f WHERE f.episode_id = e.content_id)
		ORDER BY e.content_id
		FOR UPDATE OF e SKIP LOCKED`, albumContentIDs)
	if err != nil {
		return fmt.Errorf("lock tracks without a file: %w", err)
	}
	locked, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return fmt.Errorf("lock tracks without a file: %w", err)
	}
	if len(locked) == 0 {
		return nil
	}
	rows, err = tx.Query(ctx, `
		DELETE FROM episodes e
		WHERE e.content_id = ANY($1)
		  AND NOT EXISTS (SELECT 1 FROM media_files f WHERE f.episode_id = e.content_id)
		RETURNING e.series_id`, locked)
	if err != nil {
		return fmt.Errorf("delete tracks without a file: %w", err)
	}
	emptied, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return fmt.Errorf("delete tracks without a file: %w", err)
	}
	if len(emptied) == 0 {
		return nil
	}
	slices.Sort(emptied)
	// Every delete of episodes rows recomputes its series' air dates; see
	// TestNoEpisodeDeletePath_ProtectsLastAirDateDenorm.
	if err := catalog.RefreshSeriesAirDates(ctx, tx, slices.Compact(emptied)); err != nil {
		return fmt.Errorf("delete tracks without a file: %w", err)
	}
	return nil
}

// The identity_confidence of a track file: how much of its place in its
// album came from tags rather than from its folder and file name.
const (
	musicConfidenceHigh   = "high"
	musicConfidenceMedium = "medium"
	musicConfidenceLow    = "low"
)

func musicIdentityConfidence(file musicTrackFile) string {
	switch {
	case file.Album != "" && file.Track > 0:
		return musicConfidenceHigh
	case file.Album != "" || file.Track > 0:
		return musicConfidenceMedium
	default:
		return musicConfidenceLow
	}
}

// upsertMusicAlbumArtist credits the album to artist, replacing an earlier
// album artist. An admin's crew lock keeps the credit as it is.
func (s *Scanner) upsertMusicAlbumArtist(ctx context.Context, contentID, artist string) error {
	if s.personRepo == nil {
		return errors.New("personRepo not configured on Scanner")
	}
	desired := []audiobookCredit{{Name: artist, Kind: models.PersonKindAlbumArtist}}
	if existing, err := s.itemRepo.GetPeople(ctx, contentID); err == nil && audiobookPeopleCreditsEqual(existing, desired) {
		return nil
	}
	personID, err := s.personRepo.FindOrCreate(ctx, models.Person{Name: artist})
	if err != nil {
		return fmt.Errorf("find-or-create person %q: %w", artist, err)
	}
	tx, err := s.fileRepo.Pool().Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin album artist: %w", err)
	}
	defer func() { _ = tx.Rollback(context.WithoutCancel(ctx)) }()
	var locked []int
	if err := tx.QueryRow(ctx,
		`SELECT COALESCE(locked_fields, '{}'::integer[]) FROM media_items WHERE content_id = $1 FOR UPDATE`,
		contentID).Scan(&locked); err != nil {
		return fmt.Errorf("read album field locks: %w", err)
	}
	if slices.Contains(locked, lockedFieldCrew) {
		return nil
	}
	if err := s.itemRepo.ReplacePeopleTx(ctx, tx, contentID, []models.ItemPerson{{
		Person: models.Person{ID: personID},
		Kind:   models.PersonKindAlbumArtist,
	}}); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
