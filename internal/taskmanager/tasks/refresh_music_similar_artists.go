package tasks

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/Silo-Server/silo-server/internal/librarykind"
	"github.com/Silo-Server/silo-server/internal/musicsimilar"
	"github.com/Silo-Server/silo-server/internal/taskmanager"
)

// musicSimilarArtistsRefresher fills the local copy of similar artists;
// *musicsimilar.Refresher satisfies it, and a nil one does nothing.
type musicSimilarArtistsRefresher interface {
	Refresh(ctx context.Context, report func(done int)) (musicsimilar.RefreshResult, error)
}

// RefreshMusicSimilarArtistsTask asks the configured source for the similar
// artists of the artists a music library's tracks name, and keeps the answers
// for the music radio. It is the only place the source is called: a radio
// reads what is kept. Without a configured source it has nothing to do.
type RefreshMusicSimilarArtistsTask struct {
	refresher musicSimilarArtistsRefresher
	enabled   bool
}

// NewRefreshMusicSimilarArtistsTask creates the task. refresher is nil when
// no source is configured.
func NewRefreshMusicSimilarArtistsTask(refresher *musicsimilar.Refresher) *RefreshMusicSimilarArtistsTask {
	return &RefreshMusicSimilarArtistsTask{refresher: refresher, enabled: refresher != nil}
}

func (t *RefreshMusicSimilarArtistsTask) Key() string  { return "refresh_music_similar_artists" }
func (t *RefreshMusicSimilarArtistsTask) Name() string { return "Refresh Similar Music Artists" }
func (t *RefreshMusicSimilarArtistsTask) Description() string {
	return "Fetches which artists are similar to the artists in music libraries, for the music radio"
}
func (t *RefreshMusicSimilarArtistsTask) Category() taskmanager.TaskCategory {
	return taskmanager.TaskCategoryMetadata
}
func (t *RefreshMusicSimilarArtistsTask) IsHidden() bool { return false }

// DefaultTriggers runs once a day: a run asks about the artists added since
// the last one and those whose answer is past its refresh interval.
func (t *RefreshMusicSimilarArtistsTask) DefaultTriggers() []taskmanager.TriggerConfig {
	return []taskmanager.TriggerConfig{
		{Type: taskmanager.TriggerTypeInterval, IntervalMs: int64((24 * time.Hour) / time.Millisecond)},
	}
}

// ServesLibrary implements taskmanager.LibraryScopedTask.
func (t *RefreshMusicSimilarArtistsTask) ServesLibrary(libraryType string) bool {
	return librarykind.IsMusic(libraryType)
}

// ShouldRun implements taskmanager.ScheduledConditionalTask: a schedule does
// not start the task while no source is configured.
func (t *RefreshMusicSimilarArtistsTask) ShouldRun(context.Context) (bool, error) {
	return t != nil && t.enabled, nil
}

func (t *RefreshMusicSimilarArtistsTask) Execute(ctx context.Context, progress taskmanager.ProgressReporter) error {
	if t == nil || !t.enabled {
		progress.Report(100, "No similar-artists source is configured")
		return nil
	}
	progress.Report(0, "Fetching similar artists")
	result, err := t.refresher.Refresh(ctx, func(done int) {
		// The total is not known ahead: artists become due as tracks are scanned.
		progress.Report(0, fmt.Sprintf("Fetched similar artists of %d artists", done))
	})
	data, _ := json.Marshal(result)
	progress.SetResultData(data)
	if err != nil {
		return err
	}
	message := fmt.Sprintf("Fetched similar artists of %d artists", result.Fetched)
	if result.RateLimited {
		message += "; the source asked to slow down, the rest follow on the next run"
	}
	progress.Report(100, message)
	return nil
}
