package catalog

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Silo-Server/silo-server/internal/models"
)

// musicTracksPageCap bounds a page of tracks.
const musicTracksPageCap = 500

// MusicTrackSource is what a tracks listing reads.
type MusicTrackSource int

const (
	// MusicTracksAll lists every track by title, or the tracks whose title
	// matches MusicTracksQuery.Search, closest title first.
	MusicTracksAll MusicTrackSource = iota
	// MusicTracksFavorites lists the profile's favorite tracks, newest first.
	MusicTracksFavorites
	// MusicTracksPlaylist lists the tracks of the playlist
	// MusicTracksQuery.CollectionID, in playlist order.
	MusicTracksPlaylist
	// MusicTracksAlbum lists the tracks of the album MusicTracksQuery.AlbumID,
	// in disc and track order.
	MusicTracksAlbum
	// MusicTracksPlayed lists the tracks the profile played, the most played
	// first.
	MusicTracksPlayed
)

// MusicTracksQuery selects one page of music tracks. The viewer's account and
// profile come from the access filter.
type MusicTracksQuery struct {
	Source MusicTrackSource
	// Search keeps the tracks whose title has every word of it, the last one
	// as a prefix. Read by MusicTracksAll only.
	Search string
	// LibraryID keeps the tracks of albums in that library; 0 covers every
	// library the viewer may see.
	LibraryID    int
	CollectionID string
	AlbumID      string
	// ArtistID keeps the tracks of albums credited to that person as album
	// artist. MusicTracksAll then lists them album by album, oldest album
	// first, in disc and track order.
	ArtistID int64
	// Loose keeps only the loose tracks: those filed without an album.
	Loose bool
	// TrackIDs, when not nil, keeps only these tracks.
	TrackIDs []string
	Limit    int
	After    *MusicTrackCursor
}

// MusicTrackCursor is the place of the last track of a page in its listing's
// order: the rank and key that listing sorts by, then the track.
type MusicTrackCursor struct {
	Rank    int64  `json:"r"`
	Key     string `json:"k"`
	TrackID string `json:"t"`
}

// MusicTrack is one track of a music album as a player queues it.
type MusicTrack struct {
	ID    string
	Title string
	// Artist is the track's own artist, or the album artist when its file
	// names none.
	Artist     string
	AlbumID    string
	AlbumTitle string
	// LibraryID is the library of the file the track plays; 0 without one.
	LibraryID   int
	DiscNumber  int
	TrackNumber int
	// FileID is the first file of the track the viewer may play; 0 when
	// there is none.
	FileID          int64
	DurationSeconds int
	// PosterPath is the album's raw cover path; the API layer presigns it.
	PosterPath      string
	PosterThumbhash string
	// PlayCount is the profile's plays of the track; read by
	// MusicTracksPlayed only.
	PlayCount int
	// Loose is true for a track filed without an album. AlbumID then names
	// the item that holds the loose tracks of its folder, and AlbumTitle the
	// folder: neither is an album to show.
	Loose bool
}

// MusicTracksResult is one page of tracks.
type MusicTracksResult struct {
	Tracks []MusicTrack
	// Next is set when another page follows.
	Next *MusicTrackCursor
}

// ListMusicTracks pages the tracks of music albums the viewer may see. A track
// is visible when its album is: the album's libraries and rating decide, as
// they do for the album's own page.
func ListMusicTracks(ctx context.Context, pool *pgxpool.Pool, q MusicTracksQuery, filter AccessFilter) (MusicTracksResult, error) {
	if pool == nil {
		return MusicTracksResult{}, errors.New("music tracks: no database pool")
	}
	query, args, limit, ok := buildMusicTracksSQL(q, filter)
	result := MusicTracksResult{Tracks: []MusicTrack{}}
	if !ok {
		return result, nil
	}
	rows, err := pool.Query(ctx, query, args...)
	if err != nil {
		return MusicTracksResult{}, fmt.Errorf("querying music tracks: %w", err)
	}
	type trackRow struct {
		MusicTrack
		Rank int64
		Key  string
	}
	page, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (trackRow, error) {
		var r trackRow
		err := row.Scan(&r.ID, &r.Title, &r.Artist, &r.AlbumID, &r.AlbumTitle, &r.LibraryID, &r.DiscNumber, &r.TrackNumber,
			&r.FileID, &r.DurationSeconds, &r.PosterPath, &r.PosterThumbhash, &r.PlayCount, &r.Loose, &r.Rank, &r.Key)
		return r, err
	})
	if err != nil {
		return MusicTracksResult{}, fmt.Errorf("reading music tracks: %w", err)
	}
	if len(page) > limit {
		// The row fetched past the page only says another page follows.
		page = page[:limit]
		last := page[limit-1]
		result.Next = &MusicTrackCursor{Rank: last.Rank, Key: last.Key, TrackID: last.ID}
	}
	for _, row := range page {
		result.Tracks = append(result.Tracks, row.MusicTrack)
	}
	return result, nil
}

// musicTrackTitleKeySQL is the folded title tracks sort by.
const musicTrackTitleKeySQL = `LOWER(COALESCE(NULLIF(BTRIM(e.sort_title), ''), NULLIF(BTRIM(e.title), ''), ''))`

// musicTrackSearchQuery turns what the user typed into a to_tsquery('simple')
// expression over a track's normalized title: every word must be there, the
// last one as a prefix. A lone word shorter than the catalog's prefix minimum
// matches whole words only, as it does in catalog search.
func musicTrackSearchQuery(input string) string {
	if prefix := buildTitlePrefixTsQuery(input); prefix != "" {
		return prefix
	}
	return strings.Join(strings.Fields(normalizeTitleForComparison(input)), " & ")
}

// musicTrackSource is how one MusicTrackSource reads tracks: the join that
// selects them, extra conditions, and the rank and key the listing sorts by
// ahead of the track ID.
type musicTrackSource struct {
	join       string
	conditions []string
	rank       string
	key        string
	// playCount is the SQL of the profile's plays of a track, when the
	// source reads them.
	playCount string
}

// musicTrackNoKey is the sort key of a listing its rank alone orders.
const musicTrackNoKey = "''::text"

// musicTrackSourceSQL renders q's source, binding its arguments. ok is false
// when a search has no words to match.
func musicTrackSourceSQL(q MusicTracksQuery, filter AccessFilter, bind func(any) int) (source musicTrackSource, ok bool) {
	switch q.Source {
	case MusicTracksFavorites:
		return musicTrackSource{
			join: fmt.Sprintf("JOIN user_favorites uf ON uf.user_id = $%d AND uf.profile_id = $%d AND uf.media_item_id = e.content_id",
				bind(filter.UserID), bind(filter.ProfileID)),
			rank: "-(EXTRACT(EPOCH FROM uf.added_at) * 1000000)::bigint", key: musicTrackNoKey,
		}, true
	case MusicTracksPlaylist:
		return musicTrackSource{
			join: fmt.Sprintf("JOIN user_personal_collection_items pt ON pt.user_id = $%d AND pt.collection_id = $%d AND pt.sub_item_id = e.content_id",
				bind(filter.UserID), bind(q.CollectionID)),
			rank: "pt.position::bigint", key: musicTrackNoKey,
		}, true
	case MusicTracksAlbum:
		return musicTrackSource{
			conditions: []string{fmt.Sprintf("e.series_id = $%d", bind(q.AlbumID))},
			rank:       "(e.season_number::bigint * 100000 + e.episode_number)", key: musicTrackNoKey,
		}, true
	case MusicTracksPlayed:
		if filter.UserID <= 0 || filter.ProfileID == "" {
			return source, false
		}
		return musicTrackSource{
			join: fmt.Sprintf("JOIN (%s) tp ON tp.play_key = e.content_id",
				musicPlaysSQL("e.content_id", bind(filter.UserID), bind(filter.ProfileID))),
			rank: "-tp.play_count::bigint", key: musicTrackTitleKeySQL, playCount: "tp.play_count",
		}, true
	}
	source = musicTrackSource{rank: "0::bigint", key: musicTrackTitleKeySQL}
	if strings.TrimSpace(q.Search) == "" {
		if q.ArtistID > 0 {
			// An artist's tracks play album by album.
			source.rank = "(CASE WHEN COALESCE(mi.year, 0) > 0 THEN mi.year ELSE 100000 END)::bigint"
			source.key = "mi.content_id || '/' || LPAD(e.season_number::text, 6, '0') || LPAD(e.episode_number::text, 6, '0')"
		}
		return source, true
	}
	tsQuery := musicTrackSearchQuery(q.Search)
	if tsQuery == "" {
		return source, false
	}
	source.conditions = []string{fmt.Sprintf(
		"e.content_id IN (SELECT ece.episode_id FROM episode_catalog_entries ece WHERE ece.search_title_vector @@ to_tsquery('simple', $%d))",
		bind(tsQuery))}
	// Every hit has all the words, so the shortest title is the closest.
	source.rank = "CHAR_LENGTH(" + musicTrackTitleKeySQL + ")::bigint"
	return source, true
}

// musicTrackFilterConditions are the conditions of a query's library,
// artist, loose and track id filters.
func musicTrackFilterConditions(q MusicTracksQuery, bind func(any) int) []string {
	var conditions []string
	if q.LibraryID > 0 {
		conditions = append(conditions, fmt.Sprintf(
			"EXISTS (SELECT 1 FROM media_item_libraries mil_in WHERE mil_in.content_id = mi.content_id AND mil_in.media_folder_id = $%d)",
			bind(q.LibraryID)))
	}
	if q.ArtistID > 0 {
		conditions = append(conditions, fmt.Sprintf(
			"EXISTS (SELECT 1 FROM item_people ip_by WHERE ip_by.content_id = mi.content_id AND ip_by.kind = $2 AND ip_by.person_id = $%d)",
			bind(q.ArtistID)))
	}
	if q.Loose {
		conditions = append(conditions, "NOT "+notLooseTracksSQL("mi"))
	}
	if q.TrackIDs != nil {
		conditions = append(conditions, fmt.Sprintf("e.content_id = ANY($%d::text[])", bind(q.TrackIDs)))
	}
	return conditions
}

// buildMusicTracksSQL returns the page query, its arguments and the page
// size. ok is false when nothing can match: the viewer may see no library, or
// a search has no words.
func buildMusicTracksSQL(q MusicTracksQuery, filter AccessFilter) (query string, args []any, limit int, ok bool) {
	limit = q.Limit
	if limit <= 0 || limit > musicTracksPageCap {
		limit = musicTracksPageCap
	}
	args = []any{MusicAlbumItemType, int(models.PersonKindAlbumArtist)}
	argIdx := len(args) + 1
	bind := func(value any) int {
		args = append(args, value)
		argIdx++
		return argIdx - 1
	}
	conditions := []string{musicAlbumTypeCondition}
	if !appendLibraryAudiobookAccessConditions("mi", 0, filter, &conditions, &args, &argIdx) {
		return "", nil, limit, false
	}
	conditions = append(conditions, musicTrackFilterConditions(q, bind)...)

	source, ok := musicTrackSourceSQL(q, filter, bind)
	if !ok {
		return "", nil, limit, false
	}
	conditions = append(conditions, source.conditions...)
	// A favorite or a playlist keeps its tracks in place, a missing one
	// without a file to play; the catalog's own listings leave it out.
	if q.Source != MusicTracksFavorites && q.Source != MusicTracksPlaylist {
		conditions = append(conditions, musicTrackListedSQL("e"))
	}
	playCount := "0"
	if source.playCount != "" {
		playCount = source.playCount
	}

	fileConditions := []string{"mf.episode_id = e.content_id", playableFileExists}
	fileConditions = append(fileConditions, mediaFileAccessConditions("mf", filter, bind)...)

	seek := ""
	if q.After != nil {
		seek = fmt.Sprintf("WHERE (sort_rank, sort_key, track_id) > ($%d::bigint, $%d::text, $%d::text)",
			bind(q.After.Rank), bind(q.After.Key), bind(q.After.TrackID))
	}

	query = fmt.Sprintf(`
		WITH tracks AS (
			SELECT
				e.content_id AS track_id,
				COALESCE(e.title, '') AS title,
				COALESCE(NULLIF(BTRIM(e.artist), ''), album_artist.name, '') AS artist,
				mi.content_id AS album_id,
				mi.title AS album_title,
				COALESCE(file.media_folder_id, 0) AS library_id,
				e.season_number,
				e.episode_number,
				COALESCE(file.id, 0) AS file_id,
				COALESCE(file.duration, 0)::int AS duration_seconds,
				COALESCE(mi.poster_path, '') AS poster_path,
				COALESCE(mi.poster_thumbhash, '') AS poster_thumbhash,
				%s AS play_count,
				NOT `+notLooseTracksSQL("mi")+` AS loose,
				%s AS sort_rank,
				%s AS sort_key
			FROM episodes e
			JOIN media_items mi ON mi.content_id = e.series_id
			%s
			LEFT JOIN LATERAL (
				SELECT mf.id, mf.duration, mf.media_folder_id
				FROM media_files mf
				WHERE %s
				ORDER BY mf.id
				LIMIT 1
			) file ON true
			LEFT JOIN LATERAL (
				SELECT p.name
				FROM item_people ip
				JOIN people p ON p.id = ip.person_id
				WHERE ip.content_id = mi.content_id AND ip.kind = $2
				ORDER BY ip.sort_order, ip.person_id
				LIMIT 1
			) album_artist ON true
			WHERE %s
		)
		SELECT track_id, title, artist, album_id, album_title, library_id, season_number, episode_number,
		       file_id, duration_seconds, poster_path, poster_thumbhash, play_count, loose, sort_rank, sort_key
		FROM tracks
		%s
		ORDER BY sort_rank, sort_key, track_id
		LIMIT $%d`,
		playCount, source.rank, source.key, source.join, strings.Join(fileConditions, " AND "), strings.Join(conditions, " AND "), seek, bind(limit+1))
	return query, args, limit, true
}
