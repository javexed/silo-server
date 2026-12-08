package catalog

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Silo-Server/silo-server/internal/models"
)

// musicAlbumsPageCap bounds a page of albums.
const musicAlbumsPageCap = 500

// musicSingleMaxTracks is the most tracks an album without a release type in
// its tags may have and still be listed as a single.
const musicSingleMaxTracks = 3

// MusicAlbumSort is the order of an albums listing.
type MusicAlbumSort int

const (
	// MusicAlbumsByYear lists albums oldest first, those without a year last.
	MusicAlbumsByYear MusicAlbumSort = iota
	// MusicAlbumsByAdded lists albums by when they were cataloged, newest first.
	MusicAlbumsByAdded
	// MusicAlbumsByLastPlayed lists the albums the profile played, the one
	// played last first.
	MusicAlbumsByLastPlayed
	// MusicAlbumsByPlays lists the albums the profile played, the most played
	// first.
	MusicAlbumsByPlays
	// MusicAlbumsByTitle lists albums by title.
	MusicAlbumsByTitle
)

// MusicAlbumsQuery selects one page of music albums. The viewer's account and
// profile come from the access filter.
type MusicAlbumsQuery struct {
	Sort MusicAlbumSort
	// LibraryID keeps the albums of that library; 0 covers every library the
	// viewer may see.
	LibraryID int
	// ArtistID keeps the albums that name that person as an album artist,
	// first or not, and the albums of other album artists that have a track
	// by the person.
	ArtistID int64
	// ReleaseType, when set, keeps the albums of that release type: one of
	// the models.MusicRelease values a listing answers.
	ReleaseType string
	// Search keeps the albums whose title or album artist has it, ignoring
	// case.
	Search string
	// Plays reads the profile's plays of each album. The two played sorts
	// read them whatever it says.
	Plays bool
	// IdleFor, when positive, keeps the albums the profile played but not
	// within that long. Read by the two played sorts only.
	IdleFor time.Duration
	Limit   int
	After   *MusicAlbumCursor
}

// MusicAlbumCursor is the place of the last album of a page in its listing's
// order: the rank and key that listing sorts by, then the album.
type MusicAlbumCursor struct {
	Rank    int64  `json:"r"`
	Key     string `json:"k"`
	AlbumID string `json:"a"`
}

// MusicAlbum is one album of a music library as a listing shows it.
type MusicAlbum struct {
	ID    string
	Title string
	Year  int
	// Artist and ArtistID are the album artist; ArtistID is 0 without one.
	Artist     string
	ArtistID   int64
	TrackCount int
	// ReleaseType is one of the models.MusicRelease values: the type the
	// album's tags name, else a single for an album of up to three tracks
	// and an album otherwise.
	ReleaseType string
	// AppearsOn is true for an album of another album artist that a query by
	// artist lists because one of its tracks is by that artist.
	AppearsOn bool
	// PlayCount and LastPlayedAt are the profile's plays of the album's
	// tracks; zero unless the query read them.
	PlayCount    int
	LastPlayedAt *time.Time
	// PosterPath is the raw cover path; the API layer presigns it.
	PosterPath      string
	PosterThumbhash string
}

// MusicAlbumsResult is one page of albums.
type MusicAlbumsResult struct {
	Albums []MusicAlbum
	// Next is set when another page follows.
	Next *MusicAlbumCursor
}

// musicPlaysSQL counts a profile's plays by the column expr, which names a
// column of episodes e. A play is a watch-history row of a track: the music
// player records one for each track it played past the resume threshold.
func musicPlaysSQL(expr string, userArg, profileArg int) string {
	return fmt.Sprintf(`
		SELECT %s AS play_key, COUNT(*)::int AS play_count, MAX(h.watched_at) AS last_played_at
		FROM user_watch_history h
		JOIN episodes e ON e.content_id = h.media_item_id
		WHERE h.user_id = $%d AND h.profile_id = $%d
		GROUP BY 1`, expr, userArg, profileArg)
}

// ListMusicAlbums pages the music albums the viewer may see: a library's, an
// artist's discography, or the ones the profile played. An album is visible
// when its libraries and rating allow it, as for the album's own page.
func ListMusicAlbums(ctx context.Context, pool *pgxpool.Pool, q MusicAlbumsQuery, filter AccessFilter) (MusicAlbumsResult, error) {
	if pool == nil {
		return MusicAlbumsResult{}, errors.New("music albums: no database pool")
	}
	query, args, limit, ok := buildMusicAlbumsSQL(q, filter)
	result := MusicAlbumsResult{Albums: []MusicAlbum{}}
	if !ok {
		return result, nil
	}
	rows, err := pool.Query(ctx, query, args...)
	if err != nil {
		return MusicAlbumsResult{}, fmt.Errorf("querying music albums: %w", err)
	}
	type albumRow struct {
		MusicAlbum
		Rank int64
		Key  string
	}
	page, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (albumRow, error) {
		var r albumRow
		err := row.Scan(&r.ID, &r.Title, &r.Year, &r.Artist, &r.ArtistID, &r.TrackCount, &r.ReleaseType, &r.AppearsOn,
			&r.PlayCount, &r.LastPlayedAt, &r.PosterPath, &r.PosterThumbhash, &r.Rank, &r.Key)
		return r, err
	})
	if err != nil {
		return MusicAlbumsResult{}, fmt.Errorf("reading music albums: %w", err)
	}
	if len(page) > limit {
		// The row fetched past the page only says another page follows.
		page = page[:limit]
		last := page[limit-1]
		result.Next = &MusicAlbumCursor{Rank: last.Rank, Key: last.Key, AlbumID: last.ID}
	}
	for _, row := range page {
		result.Albums = append(result.Albums, row.MusicAlbum)
	}
	return result, nil
}

// musicAlbumTypeCondition keeps the items of type music_album; the music
// listings bind the type as $1.
const musicAlbumTypeCondition = "mi.type = $1"

// sqlFalse is the SQL literal a listing selects in place of a sign it does
// not read.
const sqlFalse = "false"

// musicTrackListedSQL holds for a track e that a library lists: a file of it
// is present there, as its library membership records. A track whose files
// are all missing is not counted or listed, as an episode without one is not
// browsed (EpisodeRepository.BrowseEpisodes), while the scanner keeps its
// rows through the grace period in case the file comes back.
func musicTrackListedSQL(e string) string {
	return "EXISTS (SELECT 1 FROM episode_libraries el_listed WHERE el_listed.episode_id = " + e + ".content_id)"
}

// musicAlbumTitleKeySQL is the folded title albums sort by.
const musicAlbumTitleKeySQL = `LOWER(COALESCE(NULLIF(BTRIM(mi.sort_title), ''), NULLIF(BTRIM(mi.title), ''), ''))`

// musicCreditedToSQL is true for an album that names the person bound at
// artistArg as an album artist, first or not: the albums listMusicArtists
// counts for that person. $2 is the album artist kind.
func musicCreditedToSQL(artistArg int) string {
	return fmt.Sprintf(`EXISTS (
		SELECT 1 FROM item_people ip_by
		WHERE ip_by.content_id = mi.content_id AND ip_by.kind = $2 AND ip_by.person_id = $%d)`, artistArg)
}

// musicAppearsOnSQL is true for an album that does not name the person bound
// at artistArg as an album artist and has a track by them. A track names its
// artist in text, so the person is matched by name.
func musicAppearsOnSQL(artistArg int) string {
	return fmt.Sprintf(`(NOT %[2]s AND EXISTS (
		SELECT 1 FROM episodes ae
		JOIN people ap ON ap.id = $%[1]d
		WHERE ae.series_id = mi.content_id AND LOWER(BTRIM(ae.artist)) = LOWER(BTRIM(ap.name))
		  AND %[3]s))`,
		artistArg, musicCreditedToSQL(artistArg), musicTrackListedSQL("ae"))
}

// musicAlbumSortSQL is the rank and key a listing sorts by ahead of the album
// ID. The played sorts read the plays join, pl.
func musicAlbumSortSQL(sort MusicAlbumSort) (rank, key string) {
	switch sort {
	case MusicAlbumsByAdded:
		return "-(EXTRACT(EPOCH FROM mi.created_at) * 1000000)::bigint", musicAlbumTitleKeySQL
	case MusicAlbumsByLastPlayed:
		return "-(EXTRACT(EPOCH FROM pl.last_played_at) * 1000000)::bigint", musicAlbumTitleKeySQL
	case MusicAlbumsByPlays:
		return "-pl.play_count::bigint", musicAlbumTitleKeySQL
	case MusicAlbumsByTitle:
		return "0::bigint", musicAlbumTitleKeySQL
	case MusicAlbumsByYear:
	}
	return "(CASE WHEN COALESCE(mi.year, 0) > 0 THEN mi.year ELSE 100000 END)::bigint", musicAlbumTitleKeySQL
}

// musicAlbumsSQL is the albums page query. Its verbs are, in order: the
// appears-on, play count and last-played expressions, the sort rank and key,
// the plays join, the conditions, the conditions over the albums read (the
// release type and the seek) and the limit's placeholder.
// $1 to $5 are the item type, the album artist kind, the single and album
// release types and the most tracks of an untagged single.
const musicAlbumsSQL = `
		WITH albums AS (
			SELECT
				mi.content_id AS album_id,
				mi.title,
				COALESCE(mi.year, 0) AS year,
				COALESCE(album_artist.name, '') AS artist,
				COALESCE(album_artist.id, 0) AS artist_id,
				tracks.track_count,
				CASE
					WHEN mi.album_release_type <> '' THEN mi.album_release_type
					WHEN tracks.track_count BETWEEN 1 AND $5 THEN $3
					ELSE $4
				END AS release_type,
				%s AS appears_on,
				%s AS play_count,
				%s AS last_played_at,
				COALESCE(mi.poster_path, '') AS poster_path,
				COALESCE(mi.poster_thumbhash, '') AS poster_thumbhash,
				%s AS sort_rank,
				%s AS sort_key
			FROM media_items mi
			LEFT JOIN LATERAL (
				SELECT p.id, BTRIM(p.name) AS name
				FROM item_people ip
				JOIN people p ON p.id = ip.person_id
				WHERE ip.content_id = mi.content_id AND ip.kind = $2
				ORDER BY ip.sort_order, ip.person_id
				LIMIT 1
			) album_artist ON true
			CROSS JOIN LATERAL (
				SELECT COUNT(*)::int AS track_count FROM episodes te
				WHERE te.series_id = mi.content_id
				  AND EXISTS (SELECT 1 FROM episode_libraries el_listed WHERE el_listed.episode_id = te.content_id)
			) tracks
			%s
			WHERE %s
		)
		SELECT album_id, title, year, artist, artist_id, track_count, release_type, appears_on,
		       play_count, last_played_at, poster_path, poster_thumbhash, sort_rank, sort_key
		FROM albums
		%s
		ORDER BY sort_rank, sort_key, album_id
		LIMIT $%d`

// buildMusicAlbumsSQL returns the page query, its arguments and the page
// size. ok is false when nothing can match: the viewer may see no library, or
// a played sort has no profile to read the plays of.
func buildMusicAlbumsSQL(q MusicAlbumsQuery, filter AccessFilter) (query string, args []any, limit int, ok bool) {
	limit = q.Limit
	if limit <= 0 || limit > musicAlbumsPageCap {
		limit = musicAlbumsPageCap
	}
	played := q.Sort == MusicAlbumsByLastPlayed || q.Sort == MusicAlbumsByPlays
	hasProfile := filter.UserID > 0 && filter.ProfileID != ""
	if played && !hasProfile {
		return "", nil, limit, false
	}

	args = []any{MusicAlbumItemType, int(models.PersonKindAlbumArtist), models.MusicReleaseSingle, models.MusicReleaseAlbum, musicSingleMaxTracks}
	argIdx := len(args) + 1
	bind := func(value any) int {
		args = append(args, value)
		argIdx++
		return argIdx - 1
	}
	// Loose tracks are not an album.
	conditions := []string{musicAlbumTypeCondition, notLooseTracksSQL("mi")}
	if !appendLibraryAudiobookAccessConditions("mi", 0, filter, &conditions, &args, &argIdx) {
		return "", nil, limit, false
	}
	if q.LibraryID > 0 {
		conditions = append(conditions, fmt.Sprintf(
			"EXISTS (SELECT 1 FROM media_item_libraries mil_in WHERE mil_in.content_id = mi.content_id AND mil_in.media_folder_id = $%d)",
			bind(q.LibraryID)))
	}

	appearsOn := sqlFalse
	if q.ArtistID > 0 {
		artistArg := bind(q.ArtistID)
		appearsOn = musicAppearsOnSQL(artistArg)
		conditions = append(conditions, fmt.Sprintf("(%s OR %s)", musicCreditedToSQL(artistArg), appearsOn))
	}

	playsJoin, playCount, lastPlayed := "", "0", "NULL::timestamptz"
	if hasProfile && (played || q.Plays) {
		join := "LEFT JOIN"
		if played {
			join = "JOIN"
		}
		playsJoin = fmt.Sprintf("%s (%s) pl ON pl.play_key = mi.content_id", join,
			musicPlaysSQL("e.series_id", bind(filter.UserID), bind(filter.ProfileID)))
		playCount, lastPlayed = "COALESCE(pl.play_count, 0)", "pl.last_played_at"
		if played && q.IdleFor > 0 {
			conditions = append(conditions, fmt.Sprintf("pl.last_played_at < NOW() - make_interval(secs => $%d)", bind(q.IdleFor.Seconds())))
		}
	}

	if search := strings.TrimSpace(q.Search); search != "" {
		// The album artist is the lateral join the page query reads.
		pattern := bind("%" + escapeLikeLiteral(search) + "%")
		conditions = append(conditions, fmt.Sprintf(
			"(mi.title ILIKE $%[1]d OR COALESCE(album_artist.name, '') ILIKE $%[1]d)", pattern))
	}

	rank, key := musicAlbumSortSQL(q.Sort)
	// The release type is worked out from the tracks read, so it and the
	// seek filter the albums once they are.
	var outer []string
	if q.ReleaseType != "" {
		outer = append(outer, fmt.Sprintf("release_type = $%d", bind(q.ReleaseType)))
	}
	if q.After != nil {
		outer = append(outer, fmt.Sprintf("(sort_rank, sort_key, album_id) > ($%d::bigint, $%d::text, $%d::text)",
			bind(q.After.Rank), bind(q.After.Key), bind(q.After.AlbumID)))
	}
	seek := ""
	if len(outer) > 0 {
		seek = "WHERE " + strings.Join(outer, " AND ")
	}

	query = fmt.Sprintf(musicAlbumsSQL,
		appearsOn, playCount, lastPlayed, rank, key, playsJoin, strings.Join(conditions, " AND "), seek, bind(limit+1))
	return query, args, limit, true
}
