package apiv2

import (
	"context"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"github.com/Silo-Server/silo-server/internal/api/handlers"
	"github.com/Silo-Server/silo-server/internal/auth"
	catalogpkg "github.com/Silo-Server/silo-server/internal/catalog"
)

// The music tracks surface: tracks of music albums as a player queues them,
// found by title, as the acting profile's favorites, or as a playlist's
// members, and the writes that put tracks on a playlist. A playlist is a
// personal collection of collection_type playlist; its other operations are
// the collection ones.

// MusicTracksInput is the listMusicTracks query.
type MusicTracksInput struct {
	Q         string `query:"q" doc:"Keeps the tracks whose title has every word, the last one as a prefix; the closest titles come first"`
	Favorite  bool   `query:"favorite" doc:"true lists the acting profile's favorite tracks, newest favorite first. Not combined with q. A key whose scopes lack watch:read receives 403"`
	LibraryID ID     `query:"library_id" doc:"Keeps the tracks of albums in this music library" example:"3"`
	ArtistID  ID     `query:"artist_id" doc:"A person id. Keeps the tracks of albums credited to this album artist. Without q, favorite or sort they come album by album, oldest album first, in disc and track order" example:"812"`
	Loose     bool   `query:"loose" doc:"true keeps the loose tracks: those whose file names no album. With artist_id, an artist's singles that belong to no album"`
	TrackIDs  []ID   `query:"track_ids,explode" maxItems:"100" doc:"Only these tracks, one track_ids parameter per id, by title: how a client reads again the tracks of a queue it kept. Ids the viewer may not see are left out. Not combined with q, favorite or sort" example:"[\"episode:kind-of-blue-1-1\"]"`
	Sort      string `query:"sort" enum:"-plays" doc:"-plays keeps the tracks the acting profile played and orders them by its plays, most first; each carries play_count. Not combined with q or favorite. A key whose scopes lack watch:read receives 403"`
	ArtworkQuery
	LimitParam
	Cursor string `query:"cursor" doc:"Opaque cursor from page.next_cursor"`
}

// MusicTrack is one track of a music album, with what a player needs to queue
// and show it.
type MusicTrack struct {
	TrackID         ID     `json:"track_id" doc:"The track's content id: the id addFavorite, playback and the playlist operations take" example:"episode:kind-of-blue-1-1"`
	Title           string `json:"title" example:"So What"`
	Artist          string `json:"artist,omitempty" doc:"The track's artist, or the album artist when its file names none" example:"Miles Davis"`
	AlbumID         ID     `json:"album_id" doc:"The music_album item the track is on" example:"music_album:kind-of-blue"`
	AlbumTitle      string `json:"album_title" example:"Kind of Blue"`
	LibraryID       ID     `json:"library_id,omitempty" doc:"The library of the file the track plays; absent when it has no playable file" example:"3"`
	DiscNumber      int    `json:"disc_number" example:"1"`
	TrackNumber     int    `json:"track_number" example:"1"`
	FileID          ID     `json:"file_id,omitempty" doc:"The file to play; absent when the viewer can play none of the track's files" example:"4411"`
	DurationSeconds int    `json:"duration_seconds,omitempty" doc:"The file's length in whole seconds; absent until a scan has read it" example:"562"`
	PosterURL       string `json:"poster_url,omitempty" format:"uri-reference" doc:"The album's cover, presigned and short-lived"`
	PosterThumbhash string `json:"poster_thumbhash,omitempty"`
	PlayCount       int    `json:"play_count,omitempty" doc:"With sort=-plays: the acting profile's plays of the track" example:"23"`
	Loose           bool   `json:"loose,omitempty" doc:"true for a track whose file names no album. album_id is then the item that holds its folder's loose tracks, which no listing shows, and album_title the folder's name: a client shows neither as an album"`
}

// MusicTrackCollection is one page of music tracks.
type MusicTrackCollection struct {
	Collection[MusicTrack]
}

// MusicTrackCollectionOutput is the listMusicTracks and listCollectionTracks
// response.
type MusicTrackCollectionOutput struct {
	Body MusicTrackCollection
}

// CollectionTracksInput is the listCollectionTracks query.
type CollectionTracksInput struct {
	ID ID `path:"id"`
	ArtworkQuery
	LimitParam
	Cursor string `query:"cursor" doc:"Opaque cursor from page.next_cursor"`
}

// CollectionTracksAdd is the addCollectionTracks body.
type CollectionTracksAdd struct {
	TrackIDs []ID `json:"track_ids,omitempty" maxItems:"500" nullable:"false" doc:"Tracks to append, in this order"`
	AlbumID  *ID  `json:"album_id,omitempty" nullable:"false" doc:"A music album whose tracks are appended in disc and track order, after track_ids"`
}

// CollectionTracksAddInput is the addCollectionTracks request.
type CollectionTracksAddInput struct {
	ID   ID `path:"id"`
	Body CollectionTracksAdd
}

// CollectionTracksAdded is the addCollectionTracks response.
type CollectionTracksAdded struct {
	Added int `json:"added" doc:"Tracks appended; a track already on the playlist is not added again" example:"12"`
}

// CollectionTracksAddedOutput is the addCollectionTracks response.
type CollectionTracksAddedOutput struct {
	Body CollectionTracksAdded
}

// CollectionTrackInput names one track of a playlist.
type CollectionTrackInput struct {
	ID      ID `path:"id"`
	TrackID ID `path:"track_id"`
}

// CollectionTracksOrderInput is the reorderCollectionTracks request.
type CollectionTracksOrderInput struct {
	ID   ID `path:"id"`
	Body struct {
		OrderedIDs []ID `json:"ordered_ids" maxItems:"10000" doc:"Track ids in their new order. Tracks of the playlist left out follow in their current order"`
	}
}

// musicTrackSortPlays is the listMusicTracks sort by the profile's plays.
const musicTrackSortPlays = "-plays"

const (
	opListMusicTracks      = "listMusicTracks"
	opListCollectionTracks = "listCollectionTracks"
)

// playlistTracks is the collection service's playlist surface.
type playlistTracks interface {
	PlaylistTrackAccess(ctx context.Context, userID int, profileID, id string, viewer catalogpkg.AccessFilter) (catalogpkg.AccessFilter, error)
	AddPlaylistTracks(ctx context.Context, userID int, profileID, id string, trackIDs []string, albumID string, access catalogpkg.AccessFilter) (int, error)
	RemovePlaylistTrack(ctx context.Context, userID int, profileID, id, trackID string) error
	ReorderPlaylistTracks(ctx context.Context, userID int, profileID, id string, orderedTrackIDs []string) error
}

func (reg *Registry) playlists() (playlistTracks, *Problem) {
	s, ok := reg.deps.PersonalCollections.(playlistTracks)
	if !ok {
		return nil, unavailable("playlists")
	}
	return s, nil
}

// playlistsSupported reports whether the acting account can keep playlists.
func (reg *Registry) playlistsSupported(ctx context.Context) bool {
	svc, ok := reg.deps.PersonalCollections.(interface {
		PlaylistsSupported(context.Context, int) bool
	})
	return ok && svc.PlaylistsSupported(ctx, claimsFrom(ctx).UserID)
}

func registerMusicTracks(reg *Registry, cursors *Cursors) {
	Register(reg, viewerOperation(humaOp(http.MethodGet, Prefix+"/catalog/music-tracks", opListMusicTracks, "catalog",
		"Page the tracks of music albums: by title, those matching q, or the acting profile's favorite tracks.")),
		func(ctx context.Context, in *MusicTracksInput) (*MusicTrackCollectionOutput, error) {
			return reg.listMusicTracks(ctx, cursors, in)
		})
	// A collection that is not a playlist answers 409, and an account whose
	// store keeps no playlists 501.
	notPlaylist := []int{http.StatusConflict, http.StatusNotImplemented}
	list := viewerOperation(humaOp(http.MethodGet, Prefix+"/collections/{id}/tracks", opListCollectionTracks, "collections",
		"Page a playlist's tracks in playlist order; tracks the viewer may not see are omitted."))
	list.Errors = append(list.Errors, notPlaylist...)
	Register(reg, list,
		func(ctx context.Context, in *CollectionTracksInput) (*MusicTrackCollectionOutput, error) {
			return reg.listCollectionTracks(ctx, cursors, in)
		})
	write := func(method, path, id, summary string, safety RetrySafety) Operation {
		op := humaOp(method, Prefix+path, id, "collections", summary)
		op.Errors = append(op.Errors, notPlaylist...)
		return Operation{Operation: op, Class: ClassProfileScoped, ServiceBacked: true, DemoRestricted: true, RetrySafety: safety}
	}
	Register(reg, write(http.MethodPost, "/collections/{id}/tracks", "addCollectionTracks",
		"Append tracks, or an album's tracks, to the creator's playlist. A track already on it keeps its place, so repeating the call adds nothing. A playlist holds at most 10,000 tracks; an add past that adds none.", RetrySafetyNaturalIdempotent),
		reg.addCollectionTracks)
	remove := write(http.MethodDelete, "/collections/{id}/tracks/{track_id}", "removeCollectionTrack",
		"Take a track off the creator's playlist. An absent track succeeds and changes nothing.", RetrySafetyNaturalIdempotent)
	remove.DefaultStatus = http.StatusNoContent
	Register(reg, remove, reg.removeCollectionTrack)
	order := write(http.MethodPut, "/collections/{id}/tracks/order", "reorderCollectionTracks",
		"Put the named tracks of the creator's playlist first, in the order given.", RetrySafetyNaturalIdempotent)
	order.DefaultStatus = http.StatusNoContent
	Register(reg, order, reg.reorderCollectionTracks)
}

func musicTrackOf(v handlers.MusicTrackView) MusicTrack {
	track := MusicTrack{
		TrackID: ID(v.ID), Title: v.Title, Artist: v.Artist, AlbumID: ID(v.AlbumID), AlbumTitle: v.AlbumTitle,
		DiscNumber: v.DiscNumber, TrackNumber: v.TrackNumber, DurationSeconds: v.DurationSeconds,
		PosterURL: v.PosterURL, PosterThumbhash: v.PosterThumbhash, PlayCount: v.PlayCount, Loose: v.Loose,
	}
	if v.FileID > 0 {
		track.FileID = IDFromInt(v.FileID)
	}
	if v.LibraryID > 0 {
		track.LibraryID = IDFromInt(int64(v.LibraryID))
	}
	return track
}

// musicTracksPage reads one page of query for viewer and mints the cursor to
// the next under scope.
func (reg *Registry) musicTracksPage(ctx context.Context, cursors *Cursors, scope CursorScope, cursor string, viewer handlers.ItemViewer, query catalogpkg.MusicTracksQuery, location string) (*MusicTrackCollectionOutput, error) {
	svc, p := reg.catalogBrowse()
	if p != nil {
		return nil, p
	}
	if cursor != "" {
		query.After = new(catalogpkg.MusicTrackCursor)
		if p := cursors.Decode(scope, cursor, query.After); p != nil {
			return nil, p
		}
	}
	view, err := svc.MusicTracks(ctx, viewer, query)
	if err != nil {
		return nil, catalogProblem(err, location)
	}
	next := ""
	if view.Next != nil {
		if next, err = cursors.Encode(scope, view.Next); err != nil {
			return nil, NewProblem(TypeInternalError, "An unexpected error occurred.")
		}
	}
	tracks := make([]MusicTrack, 0, len(view.Tracks))
	for _, t := range view.Tracks {
		tracks = append(tracks, musicTrackOf(t))
	}
	return &MusicTrackCollectionOutput{Body: MusicTrackCollection{Collection: Paginated(tracks, next)}}, nil
}

func (reg *Registry) musicTracksScope(ctx context.Context, operationID, profileID, filter, sort string, in ArtworkQuery, limit int) CursorScope {
	return CursorScope{
		OperationID: operationID,
		Security:    strconv.Itoa(claimsFrom(ctx).UserID) + "/" + profileID + "/" + viewerScopeDigest(ctx),
		Filter:      filter + "&image_size=" + in.ImageSize + in.widthsCursorFilter() + "&limit=" + strconv.Itoa(limit),
		Sort:        sort,
		Tiebreaker:  "track_id",
	}
}

// favoriteTracksAllowed reports whether the caller may list the acting
// profile's favorite tracks. catalog:read admits listMusicTracks, but the
// list of a profile's favorites is what listFavorites returns, which a scoped
// key reads with watch:read.
func favoriteTracksAllowed(ctx context.Context) bool {
	claims := claimsFrom(ctx)
	return claims != nil && (len(claims.APIKeyScopes) == 0 || slices.Contains(claims.APIKeyScopes, auth.ScopeWatchRead))
}

func (reg *Registry) listMusicTracks(ctx context.Context, cursors *Cursors, in *MusicTracksInput) (*MusicTrackCollectionOutput, error) {
	if in.Favorite && !favoriteTracksAllowed(ctx) {
		return nil, NewProblem(TypePermissionDenied, "This API key needs the watch:read scope to list favorite tracks.")
	}
	byPlays := in.Sort == musicTrackSortPlays
	if byPlays && !favoriteTracksAllowed(ctx) {
		return nil, NewProblem(TypePermissionDenied, "This API key needs the watch:read scope to list tracks by a profile's plays.")
	}
	viewer, p := reg.itemViewer(ctx, in.Artwork(), "", "")
	if p != nil {
		return nil, p
	}
	query := catalogpkg.MusicTracksQuery{Search: strings.TrimSpace(in.Q), Limit: in.Limit, Loose: in.Loose}
	// An artist's tracks come album by album; every track comes by title.
	sort := "title"
	if in.ArtistID != "" {
		artistID, p := in.ArtistID.positive64("query.artist_id")
		if p != nil {
			return nil, p
		}
		query.ArtistID, sort = artistID, "album"
	}
	if len(in.TrackIDs) > 0 {
		if in.Favorite || byPlays || query.Search != "" {
			return nil, NewProblem(TypeValidationFailed, "The request did not pass validation; see errors.").
				WithErrors(ProblemError{Location: "query.track_ids", Code: codeInvalid, Detail: "track_ids is not combined with q, favorite or sort"})
		}
		query.TrackIDs = stringsOfIDs(in.TrackIDs)
	}
	switch {
	case in.Favorite && query.Search != "":
		return nil, NewProblem(TypeValidationFailed, "The request did not pass validation; see errors.").
			WithErrors(ProblemError{Location: "query.favorite", Code: codeInvalid, Detail: "favorite is not combined with q"})
	case byPlays && (in.Favorite || query.Search != ""):
		return nil, NewProblem(TypeValidationFailed, "The request did not pass validation; see errors.").
			WithErrors(ProblemError{Location: "query.sort", Code: codeInvalid, Detail: "sort is not combined with q or favorite"})
	case in.Favorite:
		query.Source, sort = catalogpkg.MusicTracksFavorites, "-favorited_at"
	case byPlays:
		query.Source, sort = catalogpkg.MusicTracksPlayed, musicTrackSortPlays
	case query.Search != "":
		sort = "relevance"
	}
	if in.LibraryID != "" {
		libraryID, p := in.LibraryID.positive("query.library_id")
		if p != nil {
			return nil, p
		}
		query.LibraryID = libraryID
	}
	scope := reg.musicTracksScope(ctx, opListMusicTracks, viewer.ProfileID,
		"q="+query.Search+"&library_id="+strconv.Itoa(query.LibraryID)+"&artist_id="+strconv.FormatInt(query.ArtistID, 10)+"&loose="+strconv.FormatBool(query.Loose)+"&track_ids="+strings.Join(query.TrackIDs, ","), sort, in.ArtworkQuery, in.Limit)
	return reg.musicTracksPage(ctx, cursors, scope, in.Cursor, viewer, query, "query.library_id")
}

func (reg *Registry) listCollectionTracks(ctx context.Context, cursors *Cursors, in *CollectionTracksInput) (*MusicTrackCollectionOutput, error) {
	svc, p := reg.playlists()
	if p != nil {
		return nil, p
	}
	viewer, p := reg.itemViewer(ctx, in.Artwork(), "", "")
	if p != nil {
		return nil, p
	}
	access, err := svc.PlaylistTrackAccess(ctx, claimsFrom(ctx).UserID, viewer.ProfileID, string(in.ID), viewer.Access)
	if err != nil {
		return nil, collectionProblem(err)
	}
	viewer.Access = access
	scope := reg.musicTracksScope(ctx, opListCollectionTracks, viewer.ProfileID, "id="+string(in.ID), "position", in.ArtworkQuery, in.Limit)
	query := catalogpkg.MusicTracksQuery{Source: catalogpkg.MusicTracksPlaylist, CollectionID: string(in.ID), Limit: in.Limit}
	return reg.musicTracksPage(ctx, cursors, scope, in.Cursor, viewer, query, "path.id")
}

func (reg *Registry) addCollectionTracks(ctx context.Context, in *CollectionTracksAddInput) (*CollectionTracksAddedOutput, error) {
	svc, p := reg.playlists()
	if p != nil {
		return nil, p
	}
	userID, p := actingUserID(ctx)
	if p != nil {
		return nil, p
	}
	albumID := ""
	if in.Body.AlbumID != nil {
		albumID = string(*in.Body.AlbumID)
	}
	added, err := svc.AddPlaylistTracks(ctx, userID, profileFrom(ctx), string(in.ID), stringsOfIDs(in.Body.TrackIDs), albumID, handlers.AccessFilterFromContext(ctx, ""))
	if err != nil {
		return nil, collectionProblem(err)
	}
	return &CollectionTracksAddedOutput{Body: CollectionTracksAdded{Added: added}}, nil
}

func (reg *Registry) removeCollectionTrack(ctx context.Context, in *CollectionTrackInput) (*struct{}, error) {
	svc, p := reg.playlists()
	if p != nil {
		return nil, p
	}
	userID, p := actingUserID(ctx)
	if p != nil {
		return nil, p
	}
	if err := svc.RemovePlaylistTrack(ctx, userID, profileFrom(ctx), string(in.ID), string(in.TrackID)); err != nil {
		return nil, collectionProblem(err)
	}
	return nil, nil
}

func (reg *Registry) reorderCollectionTracks(ctx context.Context, in *CollectionTracksOrderInput) (*struct{}, error) {
	svc, p := reg.playlists()
	if p != nil {
		return nil, p
	}
	userID, p := actingUserID(ctx)
	if p != nil {
		return nil, p
	}
	if err := svc.ReorderPlaylistTracks(ctx, userID, profileFrom(ctx), string(in.ID), stringsOfIDs(in.Body.OrderedIDs)); err != nil {
		return nil, collectionProblem(err)
	}
	return nil, nil
}
