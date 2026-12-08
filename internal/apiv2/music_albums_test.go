package apiv2

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/Silo-Server/silo-server/internal/api/handlers"
	apimw "github.com/Silo-Server/silo-server/internal/api/middleware"
	"github.com/Silo-Server/silo-server/internal/auth"
	catalogpkg "github.com/Silo-Server/silo-server/internal/catalog"
	"github.com/Silo-Server/silo-server/internal/models"
)

func (f *fakeCatalog) MusicAlbums(_ context.Context, _ handlers.ItemViewer, q catalogpkg.MusicAlbumsQuery) (handlers.MusicAlbumsView, error) {
	if f.err != nil {
		return handlers.MusicAlbumsView{}, f.err
	}
	f.lastAlbums = q
	played := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	albums := []handlers.MusicAlbumView{
		{MusicAlbum: catalogpkg.MusicAlbum{ID: "music_album:rain-dogs", Title: "Rain Dogs", Year: 1985, Artist: "Tom Waits", ArtistID: 812,
			TrackCount: 19, ReleaseType: models.MusicReleaseAlbum, PlayCount: 12, LastPlayedAt: &played, PosterThumbhash: "1QcSHQRnh493V4dIh4eXh1h4kJUI"},
			PosterURL: "/api/v2/artwork/local/poster-1.webp"},
		{MusicAlbum: catalogpkg.MusicAlbum{ID: "music_album:one-from-the-heart", Title: "One From the Heart", Artist: "Various Artists", ArtistID: 813,
			TrackCount: 12, ReleaseType: models.MusicReleaseCompilation, AppearsOn: true}},
	}
	if q.ReleaseType == models.MusicReleaseLive {
		albums = []handlers.MusicAlbumView{{MusicAlbum: catalogpkg.MusicAlbum{ID: "music_album:big-time", Title: "Big Time", Year: 1988, Artist: "Tom Waits", ArtistID: 812,
			TrackCount: 18, ReleaseType: models.MusicReleaseLive}}}
	}
	view := handlers.MusicAlbumsView{}
	if q.After != nil {
		albums = albums[1:]
	}
	if q.Limit < len(albums) {
		albums = albums[:q.Limit]
		view.Next = &catalogpkg.MusicAlbumCursor{Rank: 1985, Key: "rain dogs", AlbumID: "music_album:rain-dogs"}
	}
	view.Albums = albums
	return view, nil
}

// musicAlbumsFixtureCases pin the music albums listing.
func musicAlbumsFixtureCases() []fixtureCase {
	viewer := with(bearer(memberToken), "X-Profile-Id", "p-owner")
	headers := []string{"Content-Type", "Cache-Control"}
	return []fixtureCase{
		{name: "list_music_albums_ok", operationID: opListMusicAlbums,
			scenario: "An artist's discography: an album of theirs the profile played, and a compilation of another album artist they appear on.",
			method:   http.MethodGet, path: "/api/v2/catalog/music-albums?artist_id=812", headers: viewer,
			status: http.StatusOK, assertHeaders: headers, schema: "#/components/schemas/MusicAlbumCollection"},
		{name: "list_music_albums_filtered", operationID: opListMusicAlbums,
			scenario: "A library's live albums whose title or album artist has a text, by title: a library browse with its filter box.",
			method:   http.MethodGet, path: "/api/v2/catalog/music-albums?library_id=3&sort=title&release_type=live&q=big", headers: viewer,
			status: http.StatusOK, assertHeaders: headers, schema: "#/components/schemas/MusicAlbumCollection"},
		{name: "list_music_albums_idle_days_without_played_sort", operationID: opListMusicAlbums,
			scenario: "idle_days narrows the albums the profile played, so it needs one of the played sorts.",
			method:   http.MethodGet, path: "/api/v2/catalog/music-albums?idle_days=56", headers: viewer,
			status: http.StatusUnprocessableEntity, assertHeaders: headers, schema: "#/components/schemas/Problem"},
	}
}

// A profile's plays are watch state. A scoped key that browses with
// catalog:read lists albums, artists and tracks, but reads them by the
// profile's plays, or with play counts, only when it also holds watch:read.
func TestWatchReadScopeGatesMusicPlays(t *testing.T) {
	deps, catalog := catalogDeps(t)
	users := map[int]*models.User{1: {ID: 1, Role: "user", Enabled: true}}
	deps.Auth = apimw.NewAuthMiddleware(fakeTokens{}, fakeSessions{}, fakeAPIKeys{keys: map[string]*models.APIKey{
		"sa_catalog": {ID: 1, UserID: 1, Scopes: []string{auth.ScopeCatalogRead}},
		"sa_both":    {ID: 2, UserID: 1, Scopes: []string{auth.ScopeCatalogRead, auth.ScopeWatchRead}},
	}}, fakeUsers{users: users})
	h := NewHandler(deps)
	get := func(key, path string) int {
		t.Helper()
		return do(t, h, "GET", Prefix+path, "", with(bearer(key), "X-Profile-Id", "p-owner")).Code
	}

	byPlays := []string{
		"/catalog/music-albums?sort=-played",
		"/catalog/music-albums?sort=-plays&idle_days=56",
		"/catalog/music-artists?library_id=3&sort=plays",
		"/catalog/music-tracks?sort=-plays",
	}
	for _, path := range byPlays {
		if code := get("sa_catalog", path); code != http.StatusForbidden {
			t.Fatalf("catalog:read alone, %s: got %d, want 403", path, code)
		}
		if code := get("sa_both", path); code != http.StatusOK {
			t.Fatalf("catalog:read and watch:read, %s: got %d, want 200", path, code)
		}
	}
	if code := get("sa_catalog", "/catalog/music-albums"); code != http.StatusOK || catalog.lastAlbums.Plays {
		t.Fatalf("catalog:read alone, albums by year: got %d with plays read = %v, want 200 without plays", code, catalog.lastAlbums.Plays)
	}
	if code := get("sa_both", "/catalog/music-albums"); code != http.StatusOK || !catalog.lastAlbums.Plays {
		t.Fatalf("with watch:read, albums by year: got %d with plays read = %v, want 200 with plays", code, catalog.lastAlbums.Plays)
	}

	// A radio is a catalog read that the profile's plays and likes weigh in;
	// without watch:read it plays on without them.
	radio := func(key string) int {
		t.Helper()
		return do(t, h, "POST", Prefix+"/catalog/music-radio", `{"seed":{"genre":"folk"}}`, with(bearer(key), "X-Profile-Id", "p-owner")).Code
	}
	if code := radio("sa_catalog"); code != http.StatusOK || !catalog.lastRadio.WithoutHistory {
		t.Fatalf("catalog:read alone, a radio: got %d with history left out = %v, want 200 without history", code, catalog.lastRadio.WithoutHistory)
	}
	if code := radio("sa_both"); code != http.StatusOK || catalog.lastRadio.WithoutHistory {
		t.Fatalf("with watch:read, a radio: got %d with history left out = %v, want 200 with history", code, catalog.lastRadio.WithoutHistory)
	}
}

func (f *fakeCatalog) MusicRadio(_ context.Context, _ handlers.ItemViewer, q catalogpkg.MusicRadioQuery) (handlers.MusicTracksView, error) {
	if f.err != nil {
		return handlers.MusicTracksView{}, f.err
	}
	f.lastRadio = q
	return handlers.MusicTracksView{Tracks: []handlers.MusicTrackView{
		{MusicTrack: catalogpkg.MusicTrack{ID: "episode:im-your-man-1-2", Title: "Everybody Knows", Artist: "Leonard Cohen", AlbumID: "music_album:im-your-man", AlbumTitle: "I'm Your Man",
			LibraryID: 3, DiscNumber: 1, TrackNumber: 2, FileID: 4502, DurationSeconds: 337}},
	}}, nil
}

func (f *fakeCatalog) MusicGenres(_ context.Context, _ handlers.ItemViewer, _, _ int) ([]catalogpkg.MusicGenre, error) {
	if f.err != nil {
		return nil, f.err
	}
	return []catalogpkg.MusicGenre{{Genre: "rock", TrackCount: 412}, {Genre: "folk", TrackCount: 96}}, nil
}

// musicRadioFixtureCases pin the music radio.
func musicRadioFixtureCases() []fixtureCase {
	viewer := with(bearer(memberToken), "X-Profile-Id", "p-owner")
	headers := []string{"Content-Type", "Cache-Control"}
	return []fixtureCase{
		{name: "query_music_radio_ok", operationID: opQueryMusicRadio,
			scenario: "A radio from one track: the tracks to queue after it, with what is queued left out.",
			method:   http.MethodPost, path: "/api/v2/catalog/music-radio", headers: viewer,
			body:   `{"seed":{"track_ids":["episode:rain-dogs-1-2"]},"exclude_track_ids":["episode:rain-dogs-1-2"],"limit":1}`,
			status: http.StatusOK, assertHeaders: headers, schema: "#/components/schemas/MusicTrackCollection"},
		{name: "query_music_radio_two_seeds", operationID: opQueryMusicRadio,
			scenario: "A radio has one kind of seed.",
			method:   http.MethodPost, path: "/api/v2/catalog/music-radio", headers: viewer,
			body:   `{"seed":{"track_ids":["episode:rain-dogs-1-2"],"album_id":"music_album:rain-dogs"}}`,
			status: http.StatusUnprocessableEntity, assertHeaders: headers, schema: "#/components/schemas/Problem"},
		{name: "list_music_genres_ok", operationID: opListMusicGenres,
			scenario: "The genres of a music library's tracks, the one with the most tracks first.",
			method:   http.MethodGet, path: "/api/v2/catalog/music-genres?library_id=3", headers: viewer,
			status: http.StatusOK, assertHeaders: headers, schema: "#/components/schemas/MusicGenreCollection"},
	}
}

// The radio's request reaches the catalog as it was sent, with the default
// size when none is named.
func TestQueryMusicRadioPassesTheSession(t *testing.T) {
	deps, catalog := catalogDeps(t)
	h := NewHandler(deps)
	rec := do(t, h, "POST", Prefix+"/catalog/music-radio",
		`{"seed":{"artist_id":"812"},"library_id":"3","exclude_track_ids":["a","b"],"skipped_track_ids":["c"],"after_track_ids":["a","b"]}`,
		with(bearer(memberToken), "X-Profile-Id", "p-owner"))
	q := catalog.lastRadio
	if rec.Code != http.StatusOK || q.SeedArtistID != 812 || q.LibraryID != 3 || q.Limit != musicRadioDefaultLimit ||
		len(q.ExcludeTrackIDs) != 2 || len(q.SkippedTrackIDs) != 1 || len(q.AfterTrackIDs) != 2 {
		t.Fatalf("radio request: %d %s, query %+v", rec.Code, rec.Body.String(), q)
	}
	rec = do(t, h, "POST", Prefix+"/catalog/music-radio", `{"seed":{}}`, with(bearer(memberToken), "X-Profile-Id", "p-owner"))
	requireProblem(t, rec, TypeValidationFailed)
	rec = do(t, h, "POST", Prefix+"/catalog/music-radio", `{"seed":{"genre":" Folk "}}`, with(bearer(memberToken), "X-Profile-Id", "p-owner"))
	if rec.Code != http.StatusOK || catalog.lastRadio.SeedGenre != "folk" {
		t.Fatalf("genre radio: %d %s, query %+v", rec.Code, rec.Body.String(), catalog.lastRadio)
	}
	rec = do(t, h, "POST", Prefix+"/catalog/music-radio", `{"seed":{"genre":"folk","artist_id":"812"}}`, with(bearer(memberToken), "X-Profile-Id", "p-owner"))
	requireProblem(t, rec, TypeValidationFailed)
}
