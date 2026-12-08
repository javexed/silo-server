package apiv2

import (
	"context"
	"net/http"
	"strings"

	"github.com/Silo-Server/silo-server/internal/imagesize"
	"github.com/Silo-Server/silo-server/internal/ratelimit"

	catalogpkg "github.com/Silo-Server/silo-server/internal/catalog"
)

// The music radio: tracks of the library that follow a seed, for a client
// that plays on. The server keeps no radio: each call names its seeds, what
// is queued and what the listener skipped, and answers the next tracks.

// MusicGenresInput is the listMusicGenres query.
type MusicGenresInput struct {
	LibraryID ID `query:"library_id" doc:"Keeps the genres of tracks in this music library" example:"3"`
	LimitParam
}

// MusicGenre is a genre the tracks of music libraries carry.
type MusicGenre struct {
	Genre      string `json:"genre" doc:"The genre as a scan folds it from the files' tags: lower case, one spelling. The value seed.genre of queryMusicRadio takes" example:"folk"`
	TrackCount int    `json:"track_count" doc:"The tracks the viewer may see that carry it" example:"412"`
}

// MusicGenreCollection is the genres of music tracks.
type MusicGenreCollection struct {
	Collection[MusicGenre]
}

// MusicGenreCollectionOutput is the listMusicGenres response.
type MusicGenreCollectionOutput struct {
	Body MusicGenreCollection
}

// MusicRadioSeed names what a radio starts from. One member is set.
type MusicRadioSeed struct {
	TrackIDs []ID   `json:"track_ids,omitempty" maxItems:"20" nullable:"false" doc:"Tracks: the track a radio was started from, or the last few tracks played when a queue ran out"`
	AlbumID  *ID    `json:"album_id,omitempty" nullable:"false" doc:"A music album; its tracks are the seeds"`
	ArtistID *ID    `json:"artist_id,omitempty" nullable:"false" doc:"A person id; the tracks of the albums credited to this album artist are the seeds"`
	Genre    string `json:"genre,omitempty" maxLength:"100" doc:"A genre as listMusicGenres answers it; tracks that carry it are the seeds" example:"folk"`
}

// MusicRadioRequest is the queryMusicRadio body.
type MusicRadioRequest struct {
	Seed            MusicRadioSeed `json:"seed"`
	LibraryID       *ID            `json:"library_id,omitempty" nullable:"false" doc:"Keeps the radio to one music library"`
	ExcludeTrackIDs []ID           `json:"exclude_track_ids,omitempty" maxItems:"2000" nullable:"false" doc:"Tracks never answered: what the client has queued, played or not"`
	SkippedTrackIDs []ID           `json:"skipped_track_ids,omitempty" maxItems:"200" nullable:"false" doc:"Tracks the listener skipped within their first half minute in this session; tracks by their artists and in their genres are answered later"`
	AfterTrackIDs   []ID           `json:"after_track_ids,omitempty" maxItems:"5" nullable:"false" doc:"The last tracks of the queue, oldest first, so that the answer does not go on with an artist who just had two in a row"`
	Limit           int            `json:"limit,omitempty" minimum:"1" maximum:"100" default:"25" doc:"How many tracks to answer; default 25"`
}

// MusicRadioInput is the queryMusicRadio request.
type MusicRadioInput struct {
	ArtworkQuery
	Body MusicRadioRequest
}

const (
	opQueryMusicRadio      = "queryMusicRadio"
	opListMusicGenres      = "listMusicGenres"
	musicRadioDefaultLimit = 25
)

func registerMusicRadio(reg *Registry) {
	radio := humaOp(http.MethodPost, Prefix+"/catalog/music-radio", opQueryMusicRadio, "catalog",
		"Answer tracks of the music libraries to play after a seed track, album, artist or genre, best follow-up first. A read: nothing is stored, and repeating it answers another selection. The acting profile's plays and likes weigh in, except for an API key whose scopes lack watch:read, which gets a radio that does not read them.")
	radio.DefaultStatus = http.StatusOK
	operation := viewerOperation(radio)
	operation.RetrySafety = RetrySafetyNaturalIdempotent
	// Each answer is a ranked read of the libraries.
	operation.RateLimitBucket = ratelimit.MusicRadioBucket
	Register(reg, operation, reg.queryMusicRadio)
	Register(reg, viewerOperation(humaOp(http.MethodGet, Prefix+"/catalog/music-genres", opListMusicGenres, "catalog",
		"List the genres of the tracks of music libraries, the one with the most tracks first: what a genre radio can start from.")),
		reg.listMusicGenres)
}

func (reg *Registry) listMusicGenres(ctx context.Context, in *MusicGenresInput) (*MusicGenreCollectionOutput, error) {
	svc, p := reg.catalogBrowse()
	if p != nil {
		return nil, p
	}
	viewer, p := reg.itemViewer(ctx, imagesize.Request{}, "", "")
	if p != nil {
		return nil, p
	}
	libraryID := 0
	if in.LibraryID != "" {
		if libraryID, p = in.LibraryID.positive("query.library_id"); p != nil {
			return nil, p
		}
	}
	listed, err := svc.MusicGenres(ctx, viewer, libraryID, in.Limit)
	if err != nil {
		return nil, catalogProblem(err, "query.library_id")
	}
	genres := make([]MusicGenre, 0, len(listed))
	for _, g := range listed {
		genres = append(genres, MusicGenre{Genre: g.Genre, TrackCount: g.TrackCount})
	}
	return &MusicGenreCollectionOutput{Body: MusicGenreCollection{Collection: Paginated(genres, "")}}, nil
}

func (reg *Registry) queryMusicRadio(ctx context.Context, in *MusicRadioInput) (*MusicTrackCollectionOutput, error) {
	svc, p := reg.catalogBrowse()
	if p != nil {
		return nil, p
	}
	body := in.Body
	query := catalogpkg.MusicRadioQuery{
		SeedTrackIDs:    stringsOfIDs(body.Seed.TrackIDs),
		ExcludeTrackIDs: stringsOfIDs(body.ExcludeTrackIDs),
		SkippedTrackIDs: stringsOfIDs(body.SkippedTrackIDs),
		AfterTrackIDs:   stringsOfIDs(body.AfterTrackIDs),
		Limit:           body.Limit,
		// A profile's plays and likes are watch state: a key that may read
		// the catalog but not them gets a radio that does not know them, as
		// listMusicAlbums answers it albums without plays.
		WithoutHistory: !favoriteTracksAllowed(ctx),
	}
	if query.Limit == 0 {
		query.Limit = musicRadioDefaultLimit
	}
	seeds := 0
	if len(query.SeedTrackIDs) > 0 {
		seeds++
	}
	if body.Seed.AlbumID != nil {
		query.SeedAlbumID = string(*body.Seed.AlbumID)
		seeds++
	}
	if body.Seed.ArtistID != nil {
		artistID, p := body.Seed.ArtistID.positive64("body.seed.artist_id")
		if p != nil {
			return nil, p
		}
		query.SeedArtistID = artistID
		seeds++
	}
	if genre := strings.ToLower(strings.TrimSpace(body.Seed.Genre)); genre != "" {
		query.SeedGenre = genre
		seeds++
	}
	if seeds != 1 {
		return nil, NewProblem(TypeValidationFailed, "The request did not pass validation; see errors.").
			WithErrors(ProblemError{Location: "body.seed", Code: codeInvalid, Detail: "name track_ids, album_id, artist_id or genre, and only one of them"})
	}
	if body.LibraryID != nil {
		libraryID, p := body.LibraryID.positive("body.library_id")
		if p != nil {
			return nil, p
		}
		query.LibraryID = libraryID
	}
	viewer, p := reg.itemViewer(ctx, in.Artwork(), "", "")
	if p != nil {
		return nil, p
	}
	view, err := svc.MusicRadio(ctx, viewer, query)
	if err != nil {
		return nil, catalogProblem(err, "body.seed")
	}
	tracks := make([]MusicTrack, 0, len(view.Tracks))
	for _, t := range view.Tracks {
		tracks = append(tracks, musicTrackOf(t))
	}
	return &MusicTrackCollectionOutput{Body: MusicTrackCollection{Collection: Paginated(tracks, "")}}, nil
}
