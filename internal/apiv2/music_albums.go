package apiv2

import (
	"context"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	catalogpkg "github.com/Silo-Server/silo-server/internal/catalog"
)

// The music albums surface: the albums of music libraries as a listening
// client lists them, with each album's artist, release type and the acting
// profile's plays. listCatalogItems still browses and filters albums as
// catalog items; this listing answers what that one cannot: an artist's
// discography with the albums the artist appears on, and albums by the
// profile's own plays.

// Sort values of listMusicAlbums.
const (
	musicAlbumSortYear   = "year"
	musicAlbumSortAdded  = "-added"
	musicAlbumSortPlayed = "-played"
	musicAlbumSortPlays  = "-plays"
	musicAlbumSortTitle  = "title"
)

// MusicAlbumsInput is the listMusicAlbums query.
type MusicAlbumsInput struct {
	LibraryID   ID     `query:"library_id" doc:"Keeps the albums of this music library" example:"3"`
	ArtistID    ID     `query:"artist_id" doc:"A person id. Keeps the albums credited to this album artist, and the albums of other album artists that have a track whose artist is this person's name; those carry appears_on" example:"812"`
	Sort        string `query:"sort" enum:"year,title,-added,-played,-plays" doc:"year (default) orders by release year, oldest first, albums without a year last; title by title; -added by when the album was cataloged, newest first; -played keeps the albums the acting profile played and orders them by its last play, latest first; -plays keeps the same albums and orders them by its plays, most first. A key whose scopes lack watch:read receives 403 for -played and -plays"`
	ReleaseType string `query:"release_type" enum:"album,live,compilation,single" doc:"Keeps the albums of this release type, as release_type answers it" example:"live"`
	Q           string `query:"q" maxLength:"200" doc:"Keeps the albums whose title or album artist has this text, ignoring case"`
	IdleDays    int    `query:"idle_days" minimum:"1" maximum:"3650" doc:"With -played or -plays, keeps the albums the profile last played at least this many days ago" example:"56"`
	ArtworkQuery
	LimitParam
	Cursor string `query:"cursor" doc:"Opaque cursor from page.next_cursor"`
}

// MusicAlbum is one album of a music library.
type MusicAlbum struct {
	AlbumID         ID       `json:"album_id" doc:"The music_album item" example:"music_album:rain-dogs"`
	Title           string   `json:"title" example:"Rain Dogs"`
	Year            int      `json:"year,omitempty" doc:"Absent when the album's tags name no year" example:"1985"`
	Artist          string   `json:"artist,omitempty" doc:"The album artist; Various Artists for compilations" example:"Tom Waits"`
	ArtistID        ID       `json:"artist_id,omitempty" doc:"The album artist as a person: the id artist_id and listMusicArtists use" example:"812"`
	TrackCount      int      `json:"track_count" example:"19"`
	ReleaseType     string   `json:"release_type" enum:"album,live,compilation,single" doc:"The release type the album's tags name (a MusicBrainz album type): live and compilation whatever the primary type, single for a single or an EP, album for the rest. Without one in the tags, single for an album of one to three tracks and album otherwise" example:"album"`
	AppearsOn       bool     `json:"appears_on,omitempty" doc:"With artist_id: true for an album of another album artist that has a track by the artist"`
	PlayCount       int      `json:"play_count,omitempty" doc:"The acting profile's plays of the album's tracks. Absent when there are none, and for a key whose scopes lack watch:read" example:"12"`
	LastPlayedAt    *Instant `json:"last_played_at,omitempty" doc:"The acting profile's last play of one of the album's tracks; absent as play_count is" example:"2026-01-02T03:04:05.000Z"`
	PosterURL       string   `json:"poster_url,omitempty" format:"uri-reference" doc:"The album's cover, presigned and short-lived"`
	PosterThumbhash string   `json:"poster_thumbhash,omitempty"`
}

// MusicAlbumCollection is one page of music albums.
type MusicAlbumCollection struct {
	Collection[MusicAlbum]
}

// MusicAlbumCollectionOutput is the listMusicAlbums response.
type MusicAlbumCollectionOutput struct {
	Body MusicAlbumCollection
}

const opListMusicAlbums = "listMusicAlbums"

func registerMusicAlbums(reg *Registry, cursors *Cursors) {
	Register(reg, viewerOperation(humaOp(http.MethodGet, Prefix+"/catalog/music-albums", opListMusicAlbums, "catalog",
		"Page the albums of music libraries: a library's, an artist's discography, or the ones the acting profile played.")),
		func(ctx context.Context, in *MusicAlbumsInput) (*MusicAlbumCollectionOutput, error) {
			return reg.listMusicAlbums(ctx, cursors, in)
		})
}

func (reg *Registry) listMusicAlbums(ctx context.Context, cursors *Cursors, in *MusicAlbumsInput) (*MusicAlbumCollectionOutput, error) {
	svc, p := reg.catalogBrowse()
	if p != nil {
		return nil, p
	}
	// A profile's plays are watch state, as its favorites are.
	playsAllowed := favoriteTracksAllowed(ctx)
	query := catalogpkg.MusicAlbumsQuery{Limit: in.Limit, Plays: playsAllowed, ReleaseType: in.ReleaseType, Search: strings.TrimSpace(in.Q)}
	switch in.Sort {
	case musicAlbumSortTitle:
		query.Sort = catalogpkg.MusicAlbumsByTitle
	case musicAlbumSortAdded:
		query.Sort = catalogpkg.MusicAlbumsByAdded
	case musicAlbumSortPlayed:
		query.Sort = catalogpkg.MusicAlbumsByLastPlayed
	case musicAlbumSortPlays:
		query.Sort = catalogpkg.MusicAlbumsByPlays
	}
	played := query.Sort == catalogpkg.MusicAlbumsByLastPlayed || query.Sort == catalogpkg.MusicAlbumsByPlays
	if played && !playsAllowed {
		return nil, NewProblem(TypePermissionDenied, "This API key needs the watch:read scope to list albums by a profile's plays.")
	}
	if in.IdleDays > 0 {
		if !played {
			return nil, NewProblem(TypeValidationFailed, "The request did not pass validation; see errors.").
				WithErrors(ProblemError{Location: "query.idle_days", Code: codeInvalid, Detail: "idle_days needs sort=-played or sort=-plays"})
		}
		query.IdleFor = time.Duration(in.IdleDays) * 24 * time.Hour
	}
	viewer, p := reg.itemViewer(ctx, in.Artwork(), "", "")
	if p != nil {
		return nil, p
	}
	if in.LibraryID != "" {
		if query.LibraryID, p = in.LibraryID.positive("query.library_id"); p != nil {
			return nil, p
		}
	}
	if in.ArtistID != "" {
		if query.ArtistID, p = in.ArtistID.positive64("query.artist_id"); p != nil {
			return nil, p
		}
	}
	scope := CursorScope{
		OperationID: opListMusicAlbums,
		Security:    strconv.Itoa(claimsFrom(ctx).UserID) + "/" + viewer.ProfileID + "/" + viewerScopeDigest(ctx),
		Filter: "library_id=" + strconv.Itoa(query.LibraryID) + "&artist_id=" + strconv.FormatInt(query.ArtistID, 10) +
			"&release_type=" + in.ReleaseType + "&q=" + url.QueryEscape(query.Search) + "&idle_days=" + strconv.Itoa(in.IdleDays) + "&image_size=" + in.ImageSize + in.widthsCursorFilter() + "&limit=" + strconv.Itoa(in.Limit),
		Sort:       in.Sort,
		Tiebreaker: "album_id",
	}
	if in.Cursor != "" {
		query.After = new(catalogpkg.MusicAlbumCursor)
		if p := cursors.Decode(scope, in.Cursor, query.After); p != nil {
			return nil, p
		}
	}
	view, err := svc.MusicAlbums(ctx, viewer, query)
	if err != nil {
		return nil, catalogProblem(err, "query.library_id")
	}
	next := ""
	if view.Next != nil {
		if next, err = cursors.Encode(scope, view.Next); err != nil {
			return nil, NewProblem(TypeInternalError, "An unexpected error occurred.")
		}
	}
	albums := make([]MusicAlbum, 0, len(view.Albums))
	for _, a := range view.Albums {
		album := MusicAlbum{
			AlbumID: ID(a.ID), Title: a.Title, Year: a.Year, Artist: a.Artist, TrackCount: a.TrackCount,
			ReleaseType: a.ReleaseType, AppearsOn: a.AppearsOn, PlayCount: a.PlayCount,
			PosterURL: a.PosterURL, PosterThumbhash: a.PosterThumbhash,
		}
		if a.ArtistID > 0 {
			album.ArtistID = IDFromInt(a.ArtistID)
		}
		if a.LastPlayedAt != nil {
			played := NewInstant(*a.LastPlayedAt)
			album.LastPlayedAt = &played
		}
		albums = append(albums, album)
	}
	return &MusicAlbumCollectionOutput{Body: MusicAlbumCollection{Collection: Paginated(albums, next)}}, nil
}
