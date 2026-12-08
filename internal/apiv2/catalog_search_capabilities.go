package apiv2

import (
	"context"
	"net/http"
	"time"

	catalogpkg "github.com/Silo-Server/silo-server/internal/catalog"
)

type CatalogSearchCapabilities struct {
	Capability
	PeopleMediaScope      bool   `json:"people_media_scope,omitzero" doc:"People search accepts media_scope and filters credits by viewer access"`
	FacetValueSearch      bool   `json:"facet_value_search,omitzero" doc:"searchCatalogFacet accepts library_ids and answers values and values_has_more: ranked values with title counts that match word starts, and the most common values for an empty q"`
	PersonPrefetch        bool   `json:"person_prefetch,omitzero" doc:"Person reads accept prefetch=true for speculative reads that do not queue a provider refresh"`
	VideoWithEpisodes     bool   `json:"video_with_episodes_scope,omitzero" doc:"listCatalogItems and queryCatalogItems accept type=video_with_episodes on the query source (text search over movies, series, and episodes), and listPeople accepts it as media_scope"`
	ExtendedQueryRules    bool   `json:"extended_query_rules,omitzero" doc:"Rule groups in catalog queries, sections, and Smart collections accept the title, decade, runtime, rating_tmdb, rating_rt_critic, rating_rt_audience, latest_episode_added, and last_air_date fields, the not_contains, begins_with, and ends_with operators on title, and not_in_last on date fields"`
	ShowTitleRules        bool   `json:"show_title_rules,omitzero" doc:"Rule groups accept show_title to compare an episode parent show title using the text operators; non-episode rows do not match"`
	LetterIndex           bool   `json:"letter_index,omitzero" doc:"queryCatalogLetters answers how many titles of a title-ordered query-source browse file under each letter and where each letter's first title sits, for an alphabetical jump bar"`
	BoxSets               bool   `json:"box_sets,omitzero" doc:"searchCatalogBoxSets, getCatalogBoxSet and getCatalogItemBoxSet answer; listUserLibraries reports which libraries have box sets on"`
	MusicScope            bool   `json:"music_scope,omitzero" doc:"listCatalogItems and queryCatalogItems accept type=music (the albums of music libraries), and listPeople accepts it as media_scope, where it finds album artists"`
	MusicTracks           bool   `json:"music_tracks,omitzero" doc:"listMusicTracks pages the tracks of music albums: by title, those matching q, or the acting profile's favorite tracks"`
	MusicPlays            bool   `json:"music_plays,omitzero" doc:"listMusicAlbums pages the albums of music libraries with each album's release type and the acting profile's plays, an artist's discography by artist_id, and the albums the profile played by sort; listMusicArtists accepts sort=plays, and listMusicTracks artist_id and sort=-plays"`
	MusicLooseTracks      bool   `json:"music_loose_tracks,omitzero" doc:"Music tracks whose files name no album are kept out of every listing of albums and titles; listMusicTracks marks them loose and lists them with loose=true"`
	MusicRadio            bool   `json:"music_radio,omitzero" doc:"queryMusicRadio answers tracks that follow a seed track, album or artist: a radio, and what plays on when a queue ends"`
	MusicBrowse           bool   `json:"music_browse,omitzero" doc:"What a music app's library and radio pages read: listMusicAlbums accepts sort=title, release_type and q; listMusicArtists accepts similar; listMusicGenres answers; listMusicTracks accepts track_ids; and queryMusicRadio accepts seed.genre and plays an artist's own tracks in that artist's radio"`
	MusicLyrics           bool   `json:"music_lyrics,omitzero" doc:"getMusicTrackLyrics answers a music track's lyrics line by line, with times when they are synced"`
	MusicRemote           bool   `json:"music_remote,omitzero" doc:"sendMusicRemoteMessage relays messages between the acting profile's music clients on the music_remote events channel: a screen that plays and the clients that control it. False in demo mode for a caller that is not an administrator, whom sendMusicRemoteMessage refuses"`
	ItemCollections       bool   `json:"item_collections,omitzero" doc:"listCatalogItemCollections answers the collections a title's page lists under \"Also in\""`
	Provider              string `json:"provider,omitempty" enum:"postgres,meilisearch"`
	ResultWindowLimit     int    `json:"result_window_limit,omitzero" doc:"Maximum candidates in a Meilisearch ranked window; absent for PostgreSQL live queries"`
	SessionTTLSeconds     int    `json:"session_ttl_seconds,omitzero" doc:"Fixed Meilisearch ranking-session lifetime; requests do not extend it"`
	MaxSessionsPerAccount int    `json:"max_sessions_per_account,omitzero" doc:"Oldest ranking sessions expire when this retention bound is exceeded"`
}

type CatalogSearchCapabilitiesOutput struct {
	Status       int
	ETag         string `header:"ETag"`
	CacheControl string `header:"Cache-Control"`
	Body         CatalogSearchCapabilities
}

func registerCatalogSearchCapabilities(reg *Registry) {
	op := Operation{Operation: humaOp(http.MethodGet, Prefix+"/catalog/search/capabilities", "getCatalogSearchCapabilities", "catalog", "Search continuation provider, result window, and session lifetime."), Class: ClassProfileScoped, ServiceBacked: true}
	// A search index result window this build cannot page is 501 capability_unsupported.
	op.Errors = append(op.Errors, http.StatusNotImplemented)
	Register(reg, op,
		func(ctx context.Context, _ *CapabilityInput) (*CatalogSearchCapabilitiesOutput, error) {
			service, ok := reg.deps.CatalogBrowse.(interface {
				SearchContinuationCapabilities(context.Context) (catalogpkg.SearchContinuationCapabilities, error)
			})
			if !ok {
				return &CatalogSearchCapabilitiesOutput{Body: CatalogSearchCapabilities{Capability: Capability{State: StateNotConfigured}}}, nil
			}
			ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
			defer cancel()
			result, err := service.SearchContinuationCapabilities(ctx)
			if err != nil {
				return nil, catalogProblem(err, "query.source")
			}
			return &CatalogSearchCapabilitiesOutput{Body: CatalogSearchCapabilities{
				Capability: Capability{State: StateAvailable}, Provider: result.Provider,
				PeopleMediaScope:   reg.deps.People != nil && reg.deps.CatalogAccess != nil,
				PersonPrefetch:     reg.deps.People != nil,
				FacetValueSearch:   true,
				VideoWithEpisodes:  true,
				MusicScope:         true,
				MusicTracks:        true,
				MusicPlays:         true,
				MusicLooseTracks:   true,
				MusicRadio:         true,
				MusicBrowse:        true,
				MusicLyrics:        true,
				MusicRemote:        reg.deps.MusicRemote != nil && demoAllows(ctx, reg.deps.DemoSettings),
				ExtendedQueryRules: true,
				ShowTitleRules:     true,
				LetterIndex:        true,
				BoxSets:            reg.deps.BoxSets != nil,
				ItemCollections:    reg.deps.ItemCollections != nil && reg.deps.CatalogAccess != nil,
				ResultWindowLimit:  result.ResultWindowLimit, SessionTTLSeconds: result.SessionTTLSeconds, MaxSessionsPerAccount: result.MaxSessionsPerAccount,
			}}, nil
		})
}
