package handlers

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Silo-Server/silo-server/internal/artworkkey"
	"github.com/Silo-Server/silo-server/internal/blobstore"
	"github.com/Silo-Server/silo-server/internal/catalog"
	"github.com/Silo-Server/silo-server/internal/config"
	"github.com/Silo-Server/silo-server/internal/models"
	"github.com/Silo-Server/silo-server/internal/playback"
	"github.com/Silo-Server/silo-server/internal/subtitles"
)

// A music track's cover as video, for the clients that play a track in a
// video player: which requests get it, the stored subtitle that holds the
// track's synced lyrics, and the cover image the transcoder shows.
// docs/architecture/music-cover-video.md describes it.

const (
	// webClientName is X-Silo-Client of the web client, which plays music in
	// its own audio player and gets no cover video.
	webClientName = "Silo Web"
	// musicCoverImageVariant is the rung of the album's poster the run shows.
	musicCoverImageVariant = "w1000"
)

// playbackClientNameContextKey carries PlaybackCaller.ClientName beside the
// request playbackCallerRequest builds, for readers that have the context only.
type playbackClientNameContextKey struct{}

// musicCoverVideoV3 reports whether this request's music tracks are offered
// as cover video: the administrator's setting is on and the caller is a
// native client. The planner further requires an HLS player that takes
// H.264, so a client that sends an audio player's capabilities keeps audio.
func (h *PlaybackHandler) musicCoverVideoV3(ctx context.Context) bool {
	name, _ := ctx.Value(playbackClientNameContextKey{}).(string)
	if name = strings.TrimSpace(name); name == "" || strings.EqualFold(name, webClientName) {
		return false
	}
	if h.SettingsRepo == nil {
		return config.AdminSettingEnabled(playback.MusicCoverVideoSettingKey, "")
	}
	// A failed read leaves the track as audio, which plays everywhere.
	stored, err := h.SettingsRepo.Get(ctx, playback.MusicCoverVideoSettingKey)
	return err == nil && config.AdminSettingEnabled(playback.MusicCoverVideoSettingKey, stored)
}

// selectMusicLyricsV3 prepares a start of a music track that may play as
// cover video: it brings the track's lyrics subtitle up to date and, when
// the request names no subtitle, selects it. A start cannot ask for no
// subtitle other than by naming none, so the lyrics are the plan's subtitle
// until the client turns them off with a replan; a subtitle the request does
// name is kept.
func (h *PlaybackHandler) selectMusicLyricsV3(ctx context.Context, req *playback.StartRequestV3, file *models.MediaFile) {
	if h.MusicCover == nil || !file.IsMusicTrack() || !h.musicCoverVideoV3(ctx) {
		return
	}
	lyrics, err := h.MusicCover.SyncLyricsSubtitle(ctx, file)
	if err != nil {
		slog.WarnContext(ctx, "music lyrics subtitle not stored", logComponentKey, playbackLogValueV3, "file_id", file.ID, "error", err)
		return
	}
	if lyrics == 0 || req.SubtitleTrackIndex != nil || req.SubtitleTrackID != "" {
		return
	}
	for _, entry := range h.downloadedSubtitleInventoryV3(ctx, file) {
		if entry.DownloadedSubtitleID == lyrics {
			req.SubtitleTrackIndex = new(entry.CombinedIndex)
		}
	}
}

// musicCoverOptsV3 turns a transcode of a music track into its cover video
// run: an audio-only file has no picture to encode, so its video is the
// album's cover, written into the run's output directory, where restarts
// find it and the run's cleanup removes it. An album without a readable
// cover gets a plain frame.
func (h *PlaybackHandler) musicCoverOptsV3(ctx context.Context, opts *playback.TranscodeOpts, file *models.MediaFile) {
	if !file.IsMusicTrack() || !file.IsAudioOnly() || strings.EqualFold(opts.TargetCodecVideo, "copy") {
		return
	}
	opts.MusicCover = true
	// A frame a second is encoded on the CPU; no hardware device is opened.
	opts.HWAccel = playback.HWAccelNone
	if h.MusicCover == nil {
		return
	}
	image, err := h.MusicCover.Cover(ctx, file)
	if err == nil && len(image) > 0 {
		if err = os.MkdirAll(opts.OutputDir, 0o750); err == nil {
			err = os.WriteFile(filepath.Join(opts.OutputDir, playback.MusicCoverImageName), image, 0o600)
		}
	}
	if err != nil {
		slog.WarnContext(ctx, "music cover image unavailable", logComponentKey, playbackLogValueV3, "file_id", file.ID, "error", err)
	}
}

// MusicCoverStore reads what a music track's cover video shows: the album's
// cover, and the track's synced lyrics as a stored subtitle of its file.
type MusicCoverStore struct {
	Pool      *pgxpool.Pool
	Assets    blobstore.Store
	Subtitles *subtitles.Manager
}

// Cover returns the image of the album a track's file belongs to, or nil for
// an album without a cover in the server's store.
func (s *MusicCoverStore) Cover(ctx context.Context, file *models.MediaFile) ([]byte, error) {
	if s == nil || s.Pool == nil || s.Assets == nil || file == nil {
		return nil, nil
	}
	var poster string
	err := s.Pool.QueryRow(ctx, `SELECT COALESCE(poster_path, '') FROM media_items WHERE content_id = $1`, file.ContentID).Scan(&poster)
	if errors.Is(err, pgx.ErrNoRows) || err == nil && (poster == "" || strings.Contains(poster, "://")) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("reading album cover: %w", err)
	}
	// The picture is 560 pixels high, and FFmpeg reads the image again for
	// every frame: the 1000 pixel rung is enough and bounds that work.
	if image, err := blobstore.GetBytes(ctx, s.Assets, artworkkey.Variant(poster, musicCoverImageVariant)); err == nil {
		return image, nil
	}
	return blobstore.GetBytes(ctx, s.Assets, poster)
}

// SyncLyricsSubtitle keeps a track's synced lyrics as a stored WebVTT
// subtitle of its file, so that every subtitle route (the plan's inventory,
// the sidecar URL, the subtitle menu) carries them as it does any subtitle.
// It returns the subtitle's id, or 0 for a track without synced lyrics, and
// removes a lyrics subtitle the track's lyrics no longer match.
func (s *MusicCoverStore) SyncLyricsSubtitle(ctx context.Context, file *models.MediaFile) (int, error) {
	if s == nil || s.Pool == nil || s.Subtitles == nil || file == nil || file.EpisodeID == "" {
		return 0, nil
	}
	var text string
	err := s.Pool.QueryRow(ctx, `SELECT lyrics FROM music_track_lyrics WHERE episode_id = $1 AND synced`, file.EpisodeID).Scan(&text)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return 0, fmt.Errorf("reading music lyrics: %w", err)
	}
	vtt := catalog.MusicLyricsWebVTT(catalog.ParseMusicLyrics(text))
	stored := 0
	if len(vtt) > 0 {
		language := subtitles.DetectSubtitleLanguage("", subtitles.FormatVTT, vtt).Language
		sub, err := s.Subtitles.StoreSubtitle(ctx, subtitles.StoreSubtitleRequest{MediaFileID: file.ID, Provider: playback.MusicLyricsSubtitleProvider,
			Language: language, Format: subtitles.FormatVTT, ReleaseName: "Lyrics", Data: vtt})
		if err != nil {
			return 0, fmt.Errorf("storing music lyrics subtitle: %w", err)
		}
		stored = sub.ID
	}
	existing, err := s.Subtitles.ListDownloadedSubtitles(ctx, file.ID)
	if err != nil {
		return stored, fmt.Errorf("listing music lyrics subtitles: %w", err)
	}
	for _, sub := range existing {
		if sub.Provider != playback.MusicLyricsSubtitleProvider || sub.ID == stored {
			continue
		}
		if err := s.Subtitles.DeleteSubtitleWithRevision(ctx, sub.ID, nil); err != nil && !errors.Is(err, subtitles.ErrSubtitleNotFound) {
			return stored, fmt.Errorf("removing stale music lyrics subtitle: %w", err)
		}
	}
	return stored, nil
}
