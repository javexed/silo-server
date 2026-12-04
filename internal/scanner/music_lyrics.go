package scanner

import (
	"context"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Silo-Server/silo-server/internal/fspath"
)

// musicLyricsMaxBytes bounds the lyrics kept for one track. A song's lyrics
// with a timestamp on every line are a few kilobytes.
const musicLyricsMaxBytes = 256 << 10

// musicLyricSidecarExt is the extension of a lyrics file beside a track.
const musicLyricSidecarExt = ".lrc"

// The sources music_track_lyrics.source names.
const (
	musicLyricsFromTag     = "tag"
	musicLyricsFromSidecar = "sidecar"
)

// musicLyricSidecar is an .lrc file beside a track: "Song.lrc" next to
// "Song.flac". Version names it by size and modification time, as the scan
// compares it; both are empty for a track without one.
type musicLyricSidecar struct {
	Path    string
	Version string
}

// musicLyrics is what a scan stores as a track's lyrics.
type musicLyrics struct {
	// Text is the lyrics as written, LRC timestamps included; "" without any.
	Text string
	// Source is musicLyricsFromTag or musicLyricsFromSidecar.
	Source string
	// SidecarVersion is the version of the .lrc file beside the track, read
	// or not; "" without one.
	SidecarVersion string
}

// musicDirLyricSidecars finds the .lrc files among a directory's entries,
// keyed by their name without the extension. An empty file and one too large
// to be lyrics are no sidecars: there is nothing in them to wait for.
func musicDirLyricSidecars(dir string, entries []fs.DirEntry) map[string]musicLyricSidecar {
	var sidecars map[string]musicLyricSidecar
	for _, entry := range entries {
		name := entry.Name()
		ext := filepath.Ext(name)
		if entry.IsDir() || !strings.EqualFold(ext, musicLyricSidecarExt) {
			continue
		}
		info, err := entry.Info()
		if err != nil || !info.Mode().IsRegular() || info.Size() == 0 || info.Size() > musicLyricsMaxBytes {
			continue
		}
		if sidecars == nil {
			sidecars = make(map[string]musicLyricSidecar)
		}
		sidecars[strings.TrimSuffix(name, ext)] = musicLyricSidecar{
			Path:    filepath.Join(dir, name),
			Version: strconv.FormatInt(info.Size(), 10) + "-" + strconv.FormatInt(normalizeFileModifiedAt(info.ModTime()).UnixNano(), 10),
		}
	}
	return sidecars
}

// musicLyricTags are the tags lyrics are read from, as ffprobe names them
// in lower case: "lyrics" for the MP4 lyrics atom and a Vorbis LYRICS
// comment, "lyrics-eng" (any language) for an ID3 USLT frame, and
// UNSYNCEDLYRICS, which some taggers write to Vorbis comments.
func isMusicLyricTag(key string) bool {
	return key == "lyrics" || strings.HasPrefix(key, "lyrics-") || key == "unsyncedlyrics" || key == "syncedlyrics"
}

// musicTagLyrics reads a file's lyrics from its tags: the first tag with
// timestamps when one has them, else the first with any text, in the order
// of the tags' names.
func musicTagLyrics(tags map[string]string) string {
	var keys []string
	for key := range tags {
		if isMusicLyricTag(key) {
			keys = append(keys, key)
		}
	}
	slices.Sort(keys)
	plain := ""
	for _, key := range keys {
		text := normalizeMusicLyrics(tags[key])
		if text == "" {
			continue
		}
		if musicLyricsSynced(text) {
			return text
		}
		if plain == "" {
			plain = text
		}
	}
	return plain
}

// musicLyricTimestamp matches a line that starts with an LRC timestamp:
// "[01:23.45]", "[1:23]" or "[01:23:45]".
var musicLyricTimestamp = regexp.MustCompile(`(?m)^\s*\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]`)

// musicLyricsSynced reports whether lyrics have a timestamped line.
func musicLyricsSynced(text string) bool {
	return musicLyricTimestamp.MatchString(text)
}

// normalizeMusicLyrics makes lyrics as they are stored: valid UTF-8 without
// a byte order mark, lines ending in "\n" alone and without trailing spaces,
// no blank lines at either end, and "" for text that says nothing. Lyrics
// past the size limit are cut at a line.
func normalizeMusicLyrics(raw string) string {
	text := strings.ToValidUTF8(raw, "")
	text = strings.TrimPrefix(text, "\ufeff")
	text = strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\r", "\n")
	text = strings.ReplaceAll(text, "\x00", "")
	if len(text) > musicLyricsMaxBytes {
		text = text[:musicLyricsMaxBytes]
		if cut := strings.LastIndexByte(text, '\n'); cut > 0 {
			text = text[:cut]
		}
		text = strings.ToValidUTF8(text, "")
	}
	lines := strings.Split(text, "\n")
	for i, line := range lines {
		lines[i] = strings.TrimRight(line, " \t")
	}
	return strings.Trim(strings.Join(lines, "\n"), "\n")
}

// readMusicLyricSidecar reads an .lrc file, or answers "" when it cannot be
// read or holds no text.
func readMusicLyricSidecar(ctx context.Context, sidecar musicLyricSidecar) string {
	file, err := fspath.Open(sidecar.Path)
	if err != nil {
		slog.WarnContext(ctx, "music scan: lyrics file not read", "component", "scanner", "path", sidecar.Path, "error", err)
		return ""
	}
	defer func() { _ = file.Close() }()
	data, err := io.ReadAll(io.LimitReader(file, musicLyricsMaxBytes+1))
	if err != nil {
		slog.WarnContext(ctx, "music scan: lyrics file not read", "component", "scanner", "path", sidecar.Path, "error", err)
		return ""
	}
	return normalizeMusicLyrics(string(data))
}

// musicFileLyrics is the lyrics of one probed file: those of the .lrc file
// beside it when that has any, since someone put it there, else its tag's.
func musicFileLyrics(ctx context.Context, file musicFolderFile, tags map[string]string) musicLyrics {
	lyrics := musicLyrics{SidecarVersion: file.Lyrics.Version}
	if file.Lyrics.Path != "" {
		if text := readMusicLyricSidecar(ctx, file.Lyrics); text != "" {
			lyrics.Text, lyrics.Source = text, musicLyricsFromSidecar
			return lyrics
		}
	}
	lyrics.Text, lyrics.Source = musicTagLyrics(tags), musicLyricsFromTag
	return lyrics
}

// musicTrackLyrics is the lyrics of a track with several files: those of its
// first file that has any, with the version of the first .lrc file seen.
func musicTrackLyrics(files []musicTrackFile) musicLyrics {
	var lyrics musicLyrics
	for _, file := range files {
		if lyrics.SidecarVersion == "" {
			lyrics.SidecarVersion = file.Lyrics.SidecarVersion
		}
		if lyrics.Text == "" && file.Lyrics.Text != "" {
			lyrics.Text, lyrics.Source = file.Lyrics.Text, file.Lyrics.Source
		}
	}
	if lyrics.Source == "" {
		lyrics.Source = musicLyricsFromTag
	}
	return lyrics
}

// storeMusicTrackLyricsTx writes a track's lyrics, or takes away the ones it
// had. A track with an .lrc file that gave no lyrics keeps a row without
// text, so that the next scan knows the file was seen.
func storeMusicTrackLyricsTx(ctx context.Context, tx pgx.Tx, episodeID string, track parsedMusicTrack) error {
	lyrics := musicTrackLyrics(track.Files)
	if lyrics.Text == "" && lyrics.SidecarVersion == "" {
		if _, err := tx.Exec(ctx, `DELETE FROM music_track_lyrics WHERE episode_id = $1`, episodeID); err != nil {
			return fmt.Errorf("remove lyrics of track %q: %w", track.Title, err)
		}
		return nil
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO music_track_lyrics (episode_id, lyrics, synced, source, sidecar_version)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (episode_id) DO UPDATE SET
			lyrics = EXCLUDED.lyrics, synced = EXCLUDED.synced, source = EXCLUDED.source,
			sidecar_version = EXCLUDED.sidecar_version, updated_at = now()
		WHERE (music_track_lyrics.lyrics, music_track_lyrics.synced, music_track_lyrics.source, music_track_lyrics.sidecar_version)
			IS DISTINCT FROM (EXCLUDED.lyrics, EXCLUDED.synced, EXCLUDED.source, EXCLUDED.sidecar_version)`,
		episodeID, lyrics.Text, musicLyricsSynced(lyrics.Text), lyrics.Source, lyrics.SidecarVersion); err != nil {
		return fmt.Errorf("store lyrics of track %q: %w", track.Title, err)
	}
	return nil
}

// musicLyricSidecarVersions reads, for the tracks of a library, the version
// of the .lrc file each was stored with. nil when they cannot be read, which
// leaves every folder's lyrics as they are.
func musicLyricSidecarVersions(ctx context.Context, pool *pgxpool.Pool, folderID int) map[string]string {
	rows, err := pool.Query(ctx, `
		SELECT l.episode_id, l.sidecar_version
		FROM music_track_lyrics l
		WHERE l.sidecar_version <> ''
		  AND EXISTS (SELECT 1 FROM media_files mf WHERE mf.episode_id = l.episode_id AND mf.media_folder_id = $1)`, folderID)
	if err != nil {
		slog.WarnContext(ctx, "music scan: lyrics files not read", "component", "scanner", "folder_id", folderID, "error", err)
		return nil
	}
	defer rows.Close()
	versions := map[string]string{}
	for rows.Next() {
		var episodeID, version string
		if err := rows.Scan(&episodeID, &version); err != nil {
			slog.WarnContext(ctx, "music scan: lyrics files not read", "component", "scanner", "folder_id", folderID, "error", err)
			return nil
		}
		versions[episodeID] = version
	}
	if rows.Err() != nil {
		return nil
	}
	return versions
}

// musicFolderLyricsUnchanged reports whether the .lrc files beside a folder's
// tracks are the ones their lyrics were stored with: none added, replaced or
// removed. files are sorted by path, and each is cataloged in episodeOf.
func musicFolderLyricsUnchanged(files []musicFolderFile, episodeOf func(path string) string, stored map[string]string) bool {
	if stored == nil {
		return true
	}
	now := map[string]string{}
	var episodes []string
	for _, file := range files {
		episode := episodeOf(file.Path)
		if _, seen := now[episode]; !seen {
			episodes = append(episodes, episode)
			now[episode] = ""
		}
		// A track's version is that of the first .lrc file among its files.
		if now[episode] == "" {
			now[episode] = file.Lyrics.Version
		}
	}
	for _, episode := range episodes {
		if now[episode] != stored[episode] {
			return false
		}
	}
	return true
}
