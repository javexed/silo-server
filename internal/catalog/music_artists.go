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

// MusicAlbumItemType is media_items.type for an album of a music library.
const MusicAlbumItemType = "music_album"

// MusicArtistSortCount orders artists by album count, most first. Any other
// sort orders them by name.
const MusicArtistSortCount = "count"

// MusicArtistSortPlays keeps the artists whose albums the profile played and
// orders them by those plays, most first.
const MusicArtistSortPlays = "plays"

// The artists listings bind the library as $1 and the item type as $2, and
// keep the albums of that type in that library.
const (
	musicArtistsTypeCondition    = "mi.type = $2"
	musicArtistsLibraryCondition = "mil.media_folder_id = $1"
)

// musicArtistsPageCap bounds a page of artists.
const musicArtistsPageCap = 200

// MusicArtistsQuery selects one page of a music library's album artists.
type MusicArtistsQuery struct {
	LibraryID int
	// SearchPrefix keeps the artists whose name starts with it, ignoring case.
	SearchPrefix string
	// Sort is "name" (default), MusicArtistSortCount or MusicArtistSortPlays.
	Sort         string
	Limit        int
	IncludeTotal bool
	// Similar, when positive, reads up to that many similar artists of the
	// library for each artist of the page.
	Similar int
	After   *MusicArtistCursor
}

// MusicArtistCursor is the place of the last artist of a page in the sorted
// list: its album count (read by the count sort only), its plays (read by the
// plays sort only), folded name and ID.
type MusicArtistCursor struct {
	AlbumCount int    `json:"album_count"`
	PlayCount  int    `json:"play_count,omitempty"`
	NameKey    string `json:"name_key"`
	PersonID   int64  `json:"person_id"`
}

// MusicArtist is an album artist of a music library with the albums the
// viewer may see.
type MusicArtist struct {
	PersonID int64
	Name     string
	// AlbumCount is 0 for an artist the library has only loose tracks of.
	AlbumCount int
	// PosterPaths holds up to four raw album cover paths, in album title
	// order; the API layer presigns them.
	PosterPaths []string
	// PlayCount is the profile's plays of tracks on the artist's albums;
	// read by the plays sort only.
	PlayCount int
	// Similar are other album artists of the library like this one, the
	// closest first; read when the query asked for them.
	Similar []MusicSimilarArtist
}

// MusicArtistsResult is one page of artists.
type MusicArtistsResult struct {
	Artists []MusicArtist
	// Next is set when another page follows.
	Next *MusicArtistCursor
	// Total counts every artist the query matches, when it asked for it.
	Total      int
	TotalExact bool
}

// ListMusicArtists pages the album artists of a music library: the people an
// album of the library is credited to as album artist, each with the number
// of its albums the viewer may see and covers for a stack. An artist's albums
// are the person's credits, which the catalog's person source lists.
//
// The list is computed from the library's albums on every call. An album has
// one album artist, so the grouping reads one credit row per album.
func ListMusicArtists(ctx context.Context, pool *pgxpool.Pool, q MusicArtistsQuery, filter AccessFilter) (MusicArtistsResult, error) {
	if pool == nil {
		return MusicArtistsResult{}, errors.New("music artists: no database pool")
	}
	query, args, limit, ok, err := buildMusicArtistsSQL(q, filter)
	if err != nil {
		return MusicArtistsResult{}, err
	}
	result := MusicArtistsResult{Artists: []MusicArtist{}, TotalExact: q.IncludeTotal}
	if !ok {
		return result, nil
	}
	rows, err := pool.Query(ctx, query, args...)
	if err != nil {
		return MusicArtistsResult{}, fmt.Errorf("querying music artists: %w", err)
	}
	type artistRow struct {
		PersonID    int64
		Name        string
		NameKey     string
		AlbumCount  int
		PosterPaths []string
		PlayCount   int
		Total       int
	}
	page, err := pgx.CollectRows(rows, pgx.RowToStructByPos[artistRow])
	if err != nil {
		return MusicArtistsResult{}, fmt.Errorf("reading music artists: %w", err)
	}
	if len(page) > limit {
		// The row fetched past the page only says another page follows.
		page = page[:limit]
		last := page[limit-1]
		result.Next = &MusicArtistCursor{AlbumCount: last.AlbumCount, PlayCount: last.PlayCount, NameKey: last.NameKey, PersonID: last.PersonID}
	}
	for _, row := range page {
		result.Total = row.Total
		result.Artists = append(result.Artists, MusicArtist{
			PersonID: row.PersonID, Name: row.Name, AlbumCount: row.AlbumCount, PosterPaths: row.PosterPaths, PlayCount: row.PlayCount,
		})
	}
	if !q.IncludeTotal {
		result.Total = len(result.Artists)
		if result.Next != nil {
			result.Total++
		}
	}
	if q.Similar > 0 {
		ids := make([]int64, 0, len(result.Artists))
		for _, artist := range result.Artists {
			ids = append(ids, artist.PersonID)
		}
		similar, err := musicSimilarArtists(ctx, pool, q.LibraryID, ids, q.Similar, filter)
		if err != nil {
			return MusicArtistsResult{}, err
		}
		for i := range result.Artists {
			result.Artists[i].Similar = similar[result.Artists[i].PersonID]
		}
	}
	return result, nil
}

// buildMusicArtistsSQL returns the page query, its arguments and the page
// size. ok is false when the viewer may see no library, so there is nothing
// to query.
func buildMusicArtistsSQL(q MusicArtistsQuery, filter AccessFilter) (query string, args []any, limit int, ok bool, err error) {
	if q.LibraryID <= 0 {
		return "", nil, 0, false, errors.New("music artists: library id is required")
	}
	limit = q.Limit
	if limit <= 0 || limit > musicArtistsPageCap {
		limit = musicArtistsPageCap
	}

	args = []any{q.LibraryID, MusicAlbumItemType, int(models.PersonKindAlbumArtist)}
	argIdx := len(args) + 1
	conditions := []string{musicArtistsTypeCondition, musicArtistsLibraryCondition}
	if !appendLibraryAudiobookAccessConditions("mi", q.LibraryID, filter, &conditions, &args, &argIdx) {
		return "", nil, limit, false, nil
	}

	if prefix := audiobookGroupSearchPattern(q.SearchPrefix); prefix != "" {
		conditions = append(conditions, fmt.Sprintf(`LOWER(BTRIM(p.name)) LIKE $%d ESCAPE '\'`, argIdx))
		args = append(args, prefix)
		argIdx++
	}

	order := "name_key, person_id"
	seek := ""
	sortBy := strings.ToLower(strings.TrimSpace(q.Sort))
	byCount, byPlays := sortBy == MusicArtistSortCount, sortBy == MusicArtistSortPlays
	if byCount {
		order = "album_count DESC, name_key, person_id"
	}
	playsJoin, playCount, having := "", "0", ""
	if byPlays {
		if filter.UserID <= 0 || filter.ProfileID == "" {
			return "", nil, limit, false, nil
		}
		order = "play_count DESC, name_key, person_id"
		// Every album counts toward album_count, played or not.
		playsJoin = fmt.Sprintf("LEFT JOIN (%s) pl ON pl.play_key = mi.content_id", musicPlaysSQL("e.series_id", argIdx, argIdx+1))
		args = append(args, filter.UserID, filter.ProfileID)
		argIdx += 2
		playCount = "COALESCE(SUM(pl.play_count), 0)::int"
		having = "HAVING COALESCE(SUM(pl.play_count), 0) > 0"
	}
	if q.After != nil {
		nameArg, idArg := argIdx, argIdx+1
		args = append(args, q.After.NameKey, q.After.PersonID)
		argIdx += 2
		seek = fmt.Sprintf("WHERE (name_key, person_id) > ($%d, $%d)", nameArg, idArg)
		if byPlays {
			seek = fmt.Sprintf("WHERE play_count < $%[3]d OR (play_count = $%[3]d AND (name_key, person_id) > ($%[1]d, $%[2]d))",
				nameArg, idArg, argIdx)
			args = append(args, q.After.PlayCount)
			argIdx++
		}
		if byCount {
			seek = fmt.Sprintf("WHERE album_count < $%[3]d OR (album_count = $%[3]d AND (name_key, person_id) > ($%[1]d, $%[2]d))",
				nameArg, idArg, argIdx)
			args = append(args, q.After.AlbumCount)
			argIdx++
		}
	}
	total := "0"
	if q.IncludeTotal {
		total = "(SELECT COUNT(*) FROM artists)::int"
	}

	query = fmt.Sprintf(`
		WITH artists AS (
			SELECT
				p.id AS person_id,
				BTRIM(p.name) AS name,
				LOWER(BTRIM(p.name)) AS name_key,
				(COUNT(*) FILTER (WHERE `+notLooseTracksSQL("mi")+`))::int AS album_count,
				COALESCE((array_agg(mi.poster_path ORDER BY COALESCE(NULLIF(mi.sort_title, ''), mi.title), mi.content_id)
					FILTER (WHERE NULLIF(mi.poster_path, '') IS NOT NULL AND `+notLooseTracksSQL("mi")+`))[1:4], '{}'::text[]) AS poster_paths,
				%s AS play_count
			FROM media_items mi
			JOIN media_item_libraries mil ON mil.content_id = mi.content_id
			JOIN item_people ip ON ip.content_id = mi.content_id AND ip.kind = $3
			JOIN people p ON p.id = ip.person_id
			%s
			WHERE %s
			GROUP BY p.id
			%s
		)
		SELECT person_id, name, name_key, album_count, poster_paths, play_count, %s
		FROM artists
		%s
		ORDER BY %s
		LIMIT $%d`,
		playCount, playsJoin, strings.Join(conditions, " AND "), having, total, seek, order, argIdx)
	args = append(args, limit+1)
	return query, args, limit, true, nil
}
