package sections

import (
	"context"

	"github.com/Silo-Server/silo-server/internal/catalog"
	"github.com/Silo-Server/silo-server/internal/models"
)

// recentlyPlayedWindow bounds the watch history a Recently Played row reads,
// so the row's query stays on the recent end of the profile's history index.
const recentlyPlayedWindow = "365 days"

// fetchRecentlyPlayed lists the titles the profile itself played, most
// recent first, each once. A play of an episode counts for its parent, so a
// music library's row lists albums by their last played track. It reads watch
// history, not progress: a played track has no resume position, and a title
// stays in the row after it is finished.
func (f *Fetcher) fetchRecentlyPlayed(ctx context.Context, s ResolvedSection, libraryID *int, libraryIDs []int, userID int, profileID string, filter catalog.AccessFilter) ([]*models.MediaItem, int, error) {
	if userID <= 0 || profileID == "" {
		return []*models.MediaItem{}, 0, nil
	}
	query, args := watchActivityQuery(s, libraryID, libraryIDs, filter, watchActivityScope{
		interval:         recentlyPlayedWindow,
		rank:             rankByLatest,
		userID:           userID,
		profileID:        profileID,
		configLibraryIDs: ParseConfigFilters(s.Config).LibraryIDs(),
	})
	return f.queryWatchActivity(ctx, "recently played", query, args)
}
