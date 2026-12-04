package apiv2

import (
	"context"
	"net/http"
	"slices"
	"testing"

	"github.com/Silo-Server/silo-server/internal/api/handlers"
	apimw "github.com/Silo-Server/silo-server/internal/api/middleware"
	"github.com/Silo-Server/silo-server/internal/auth"
	catalogpkg "github.com/Silo-Server/silo-server/internal/catalog"
	"github.com/Silo-Server/silo-server/internal/models"
)

func (f *fakeCatalog) MusicTracks(_ context.Context, _ handlers.ItemViewer, q catalogpkg.MusicTracksQuery) (handlers.MusicTracksView, error) {
	if f.err != nil {
		return handlers.MusicTracksView{}, f.err
	}
	f.lastTracks = q
	tracks := []handlers.MusicTrackView{
		{MusicTrack: catalogpkg.MusicTrack{ID: "episode:kind-of-blue-1-1", Title: "So What", Artist: "Miles Davis", AlbumID: "music_album:kind-of-blue", AlbumTitle: "Kind of Blue",
			LibraryID: 3, DiscNumber: 1, TrackNumber: 1, FileID: 4411, DurationSeconds: 562, PosterThumbhash: "1QcSHQRnh493V4dIh4eXh1h4kJUI"},
			PosterURL: "/api/v2/artwork/local/poster-1.webp"},
		{MusicTrack: catalogpkg.MusicTrack{ID: "episode:lilith-fair-2-4", Title: "Sorry", AlbumID: "music_album:lilith-fair", AlbumTitle: "Lilith Fair", DiscNumber: 2, TrackNumber: 4}},
	}
	view := handlers.MusicTracksView{}
	if q.TrackIDs != nil {
		tracks = slices.DeleteFunc(tracks, func(track handlers.MusicTrackView) bool { return !slices.Contains(q.TrackIDs, track.ID) })
	}
	if q.After != nil {
		tracks = tracks[1:]
	}
	if q.Limit < len(tracks) {
		tracks = tracks[:q.Limit]
		view.Next = &catalogpkg.MusicTrackCursor{Rank: 7, Key: "so what", TrackID: "episode:kind-of-blue-1-1"}
	}
	view.Tracks = tracks
	return view, nil
}

func (f *fixturePersonalCollections) PlaylistsSupported(context.Context, int) bool { return true }

func (f *fixturePersonalCollections) PlaylistTrackAccess(_ context.Context, _ int, _, id string, viewer catalogpkg.AccessFilter) (catalogpkg.AccessFilter, error) {
	if id != "c1" {
		return catalogpkg.AccessFilter{}, &handlers.APIError{Status: http.StatusConflict, Code: "collection_not_playlist", Message: "Only a playlist holds tracks"}
	}
	return viewer, nil
}

func (f *fixturePersonalCollections) AddPlaylistTracks(_ context.Context, _ int, _, _ string, trackIDs []string, albumID string, _ catalogpkg.AccessFilter) (int, error) {
	if len(trackIDs) == 0 && albumID == "" {
		return 0, &handlers.APIError{Status: http.StatusBadRequest, Code: "bad_request", Message: "Name at least one track, or an album", Field: "track_ids"}
	}
	return len(trackIDs), nil
}

func (f *fixturePersonalCollections) RemovePlaylistTrack(context.Context, int, string, string, string) error {
	return nil
}

func (f *fixturePersonalCollections) ReorderPlaylistTracks(context.Context, int, string, string, []string) error {
	return nil
}

func (f *fakeCatalog) MusicTrackLyrics(_ context.Context, _ handlers.ItemViewer, trackID string) (catalogpkg.MusicTrackLyrics, error) {
	switch trackID {
	case "episode:kind-of-blue-1-1":
		return catalogpkg.MusicTrackLyrics{Synced: true, Lines: []catalogpkg.MusicLyricLine{
			{StartMS: 12500, Text: "So what"}, {StartMS: 21000, Text: ""}, {StartMS: 30250, Text: "So what"}}}, nil
	case "episode:lilith-fair-2-4":
		return catalogpkg.MusicTrackLyrics{Lines: []catalogpkg.MusicLyricLine{}}, nil
	}
	return catalogpkg.MusicTrackLyrics{}, catalogpkg.ErrMusicTrackNotFound
}

// musicTracksFixtureCases pin the music tracks listing and a playlist's track
// operations.
func musicTracksFixtureCases() []fixtureCase {
	viewer := with(bearer(memberToken), "X-Profile-Id", "p-owner")
	headers := []string{"Content-Type", "Cache-Control"}
	return []fixtureCase{
		{name: "list_music_tracks_ok", operationID: opListMusicTracks,
			scenario: "The closest track to a title search, with its album, file and a cursor to the next.",
			method:   http.MethodGet, path: "/api/v2/catalog/music-tracks?q=so+what&limit=1", headers: viewer,
			status: http.StatusOK, assertHeaders: headers, schema: "#/components/schemas/MusicTrackCollection"},
		{name: "list_music_tracks_by_id", operationID: opListMusicTracks,
			scenario: "The tracks of a queue a client kept, read again by id for their current files and covers.",
			method:   http.MethodGet, path: "/api/v2/catalog/music-tracks?track_ids=episode:kind-of-blue-1-1&track_ids=episode:kind-of-blue-1-2", headers: viewer,
			status: http.StatusOK, assertHeaders: headers, schema: "#/components/schemas/MusicTrackCollection"},
		{name: "get_music_track_lyrics_synced", operationID: opGetMusicTrackLyrics,
			scenario: "Synced lyrics: each line with the time it is sung, a pause between verses as an empty line.",
			method:   http.MethodGet, path: "/api/v2/catalog/music-tracks/episode:kind-of-blue-1-1/lyrics", headers: viewer,
			status: http.StatusOK, assertHeaders: headers, schema: "#/components/schemas/MusicTrackLyrics"},
		{name: "get_music_track_lyrics_none", operationID: opGetMusicTrackLyrics,
			scenario: "A track without lyrics answers no lines.",
			method:   http.MethodGet, path: "/api/v2/catalog/music-tracks/episode:lilith-fair-2-4/lyrics", headers: viewer,
			status: http.StatusOK, assertHeaders: headers, schema: "#/components/schemas/MusicTrackLyrics"},
		{name: "get_music_track_lyrics_not_found", operationID: opGetMusicTrackLyrics,
			scenario: "A track that is not there, or that the profile may not see.",
			method:   http.MethodGet, path: "/api/v2/catalog/music-tracks/episode:nowhere/lyrics", headers: viewer,
			status: http.StatusNotFound, assertHeaders: headers, schema: "#/components/schemas/Problem"},
		{name: "list_music_tracks_favorite_with_q", operationID: opListMusicTracks,
			scenario: "favorite lists the profile's favorite tracks by recency and is not combined with a search.",
			method:   http.MethodGet, path: "/api/v2/catalog/music-tracks?q=so&favorite=true", headers: viewer,
			status: http.StatusUnprocessableEntity, assertHeaders: headers, schema: "#/components/schemas/Problem"},
		{name: "list_collection_tracks_ok", operationID: opListCollectionTracks,
			scenario: "A playlist's tracks in playlist order; the second has no file the viewer can play.",
			method:   http.MethodGet, path: "/api/v2/collections/c1/tracks", headers: viewer,
			status: http.StatusOK, assertHeaders: headers, schema: "#/components/schemas/MusicTrackCollection"},
		{name: "list_collection_tracks_not_playlist", operationID: opListCollectionTracks,
			scenario: "A collection that is not a playlist holds no tracks.",
			method:   http.MethodGet, path: "/api/v2/collections/c2/tracks", headers: viewer,
			status: http.StatusConflict, assertHeaders: headers, schema: "#/components/schemas/Problem"},
		{name: "add_collection_tracks_ok", operationID: "addCollectionTracks",
			scenario: "Two tracks appended to the creator's playlist.",
			method:   http.MethodPost, path: "/api/v2/collections/c1/tracks", body: `{"track_ids":["episode:kind-of-blue-1-1","episode:kind-of-blue-1-2"]}`, headers: viewer,
			status: http.StatusOK, assertHeaders: []string{"Content-Type"}, schema: "#/components/schemas/CollectionTracksAdded"},
		{name: "add_collection_tracks_empty", operationID: "addCollectionTracks",
			scenario: "An add that names neither tracks nor an album.",
			method:   http.MethodPost, path: "/api/v2/collections/c1/tracks", body: `{}`, headers: viewer,
			status: http.StatusUnprocessableEntity, assertHeaders: []string{"Content-Type"}, schema: "#/components/schemas/Problem"},
		{name: "remove_collection_track_ok", operationID: "removeCollectionTrack",
			scenario: "A track taken off the creator's playlist.",
			method:   http.MethodDelete, path: "/api/v2/collections/c1/tracks/episode:kind-of-blue-1-1", headers: viewer,
			status: http.StatusNoContent},
		{name: "reorder_collection_tracks_ok", operationID: "reorderCollectionTracks",
			scenario: "The creator's playlist reordered.",
			method:   http.MethodPut, path: "/api/v2/collections/c1/tracks/order", body: `{"ordered_ids":["episode:kind-of-blue-1-2","episode:kind-of-blue-1-1"]}`, headers: viewer,
			status: http.StatusNoContent},
	}
}

// A scoped key that browses with catalog:read lists the profile's favorite
// tracks only when it also holds watch:read, the scope that reads
// listFavorites, and is refused otherwise rather than answered with every
// track.
func TestWatchReadScopeGatesFavoriteTracks(t *testing.T) {
	deps, catalog := catalogDeps(t)
	users := map[int]*models.User{1: {ID: 1, Role: "user", Enabled: true}}
	deps.Auth = apimw.NewAuthMiddleware(fakeTokens{}, fakeSessions{}, fakeAPIKeys{keys: map[string]*models.APIKey{
		"sa_catalog": {ID: 1, UserID: 1, Scopes: []string{auth.ScopeCatalogRead}},
		"sa_both":    {ID: 2, UserID: 1, Scopes: []string{auth.ScopeCatalogRead, auth.ScopeWatchRead}},
		"sa_account": {ID: 3, UserID: 1},
	}}, fakeUsers{users: users})
	h := NewHandler(deps)
	const tracks, favorites = Prefix + "/catalog/music-tracks", Prefix + "/catalog/music-tracks?favorite=true"

	for key, allowed := range map[string]bool{"sa_catalog": false, "sa_both": true, "sa_account": true} {
		if rec := do(t, h, "GET", tracks, "", with(bearer(key), "X-Profile-Id", "p-owner")); rec.Code != 200 {
			t.Fatal(key, "tracks by title", rec.Code, rec.Body.String())
		}
		// No request sets a negative limit.
		catalog.lastTracks = catalogpkg.MusicTracksQuery{Limit: -1}
		rec := do(t, h, "GET", favorites, "", with(bearer(key), "X-Profile-Id", "p-owner"))
		if !allowed {
			requireProblem(t, rec, TypePermissionDenied)
			if catalog.lastTracks.Limit != -1 {
				t.Fatal(key, "denied request reached the listing")
			}
			continue
		}
		if rec.Code != 200 || catalog.lastTracks.Source != catalogpkg.MusicTracksFavorites {
			t.Fatal(key, "favorite tracks", rec.Code, rec.Body.String(), catalog.lastTracks.Source)
		}
	}
}
