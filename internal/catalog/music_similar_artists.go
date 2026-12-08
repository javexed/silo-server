package catalog

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Silo-Server/silo-server/internal/models"
)

// musicSimilarArtistsCap bounds the similar artists read for one artist.
const musicSimilarArtistsCap = 5

// musicCompilationArtistKey is the folded name compilations are filed under.
// It is an album artist, and like no artist.
const musicCompilationArtistKey = "various artists"

// MusicSimilarArtist is an album artist of the library that is like another.
type MusicSimilarArtist struct {
	PersonID int64
	Name     string
}

// musicSimilarArtists reads, for each of the album artists named, up to limit
// other album artists of the library that are like them: first the ones the
// kept similar-artists data names for the artist's MusicBrainz ID, the most
// similar first, then the ones whose tracks are mostly of the artist's main
// genre, the artist with the most tracks first. An artist is known by the
// MusicBrainz ID and the genre most of the tracks on their albums carry. Only
// albums the viewer may see are read, so no artist is named that the viewer
// could not list.
func musicSimilarArtists(ctx context.Context, pool *pgxpool.Pool, libraryID int, artists []int64, limit int, filter AccessFilter) (map[int64][]MusicSimilarArtist, error) {
	similar := map[int64][]MusicSimilarArtist{}
	if len(artists) == 0 || limit <= 0 {
		return similar, nil
	}
	limit = min(limit, musicSimilarArtistsCap)
	args := []any{libraryID, MusicAlbumItemType, int(models.PersonKindAlbumArtist)}
	argIdx := len(args) + 1
	conditions := []string{musicArtistsTypeCondition, musicArtistsLibraryCondition}
	if !appendLibraryAudiobookAccessConditions("mi", libraryID, filter, &conditions, &args, &argIdx) {
		return similar, nil
	}
	conditions = append(conditions, fmt.Sprintf("LOWER(BTRIM(p.name)) <> $%d", argIdx))
	args = append(args, musicCompilationArtistKey, artists, limit)
	artistsArg, limitArg := argIdx+1, argIdx+2

	rows, err := pool.Query(ctx, fmt.Sprintf(`
		WITH scoped AS (
			SELECT ip.person_id, e.artist_mbid, e.genres
			FROM media_items mi
			JOIN media_item_libraries mil ON mil.content_id = mi.content_id
			JOIN item_people ip ON ip.content_id = mi.content_id AND ip.kind = $3
			JOIN people p ON p.id = ip.person_id
			JOIN episodes e ON e.series_id = mi.content_id
			WHERE %[1]s
		),
		person_mbid AS (
			SELECT person_id, mode() WITHIN GROUP (ORDER BY artist_mbid) AS mbid
			FROM scoped WHERE artist_mbid <> '' GROUP BY person_id
		),
		person_genre AS (
			SELECT s.person_id, mode() WITHIN GROUP (ORDER BY g.genre) AS genre, COUNT(*) AS tracks
			FROM scoped s CROSS JOIN LATERAL unnest(s.genres) AS g(genre)
			GROUP BY s.person_id
		),
		pairs AS (
			SELECT a.person_id, b.person_id AS similar_id, 0 AS source, sa.score::float8 AS weight
			FROM person_mbid a
			JOIN music_similar_artists sa ON sa.artist_mbid = a.mbid
			JOIN person_mbid b ON b.mbid = sa.similar_mbid
			WHERE a.person_id = ANY($%[2]d::bigint[]) AND b.person_id <> a.person_id
			UNION ALL
			SELECT a.person_id, b.person_id, 1, b.tracks::float8
			FROM person_genre a
			JOIN person_genre b ON b.genre = a.genre
			WHERE a.person_id = ANY($%[2]d::bigint[]) AND b.person_id <> a.person_id
		),
		best AS (
			SELECT DISTINCT ON (person_id, similar_id) person_id, similar_id, source, weight
			FROM pairs
			ORDER BY person_id, similar_id, source, weight DESC
		),
		ranked AS (
			SELECT person_id, similar_id,
			       ROW_NUMBER() OVER (PARTITION BY person_id ORDER BY source, weight DESC, similar_id) AS place
			FROM best
		)
		SELECT r.person_id, r.similar_id, BTRIM(p.name)
		FROM ranked r
		JOIN people p ON p.id = r.similar_id
		WHERE r.place <= $%[3]d
		ORDER BY r.person_id, r.place`,
		strings.Join(conditions, " AND "), artistsArg, limitArg), args...)
	if err != nil {
		return nil, fmt.Errorf("querying similar music artists: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var personID int64
		var like MusicSimilarArtist
		if err := rows.Scan(&personID, &like.PersonID, &like.Name); err != nil {
			return nil, fmt.Errorf("reading similar music artists: %w", err)
		}
		similar[personID] = append(similar[personID], like)
	}
	return similar, rows.Err()
}

// musicGenresPageCap bounds a list of genres.
const musicGenresPageCap = 200

// MusicGenre is a genre the tracks of music libraries carry.
type MusicGenre struct {
	Genre      string
	TrackCount int
}

// ListMusicGenres lists the genres of the tracks the viewer may see, the one
// with the most tracks first: the genres a scan read from the files' tags and
// folded to one spelling. libraryID 0 covers every library the viewer may see.
func ListMusicGenres(ctx context.Context, pool *pgxpool.Pool, libraryID, limit int, filter AccessFilter) ([]MusicGenre, error) {
	genres := []MusicGenre{}
	if pool == nil {
		return nil, errors.New("music genres: no database pool")
	}
	if limit <= 0 || limit > musicGenresPageCap {
		limit = musicGenresPageCap
	}
	args := []any{MusicAlbumItemType}
	argIdx := len(args) + 1
	conditions := []string{musicAlbumTypeCondition, musicTrackListedSQL("e")}
	if !appendLibraryAudiobookAccessConditions("mi", 0, filter, &conditions, &args, &argIdx) {
		return genres, nil
	}
	if libraryID > 0 {
		conditions = append(conditions, fmt.Sprintf(
			"EXISTS (SELECT 1 FROM media_item_libraries mil_in WHERE mil_in.content_id = mi.content_id AND mil_in.media_folder_id = $%d)", argIdx))
		args = append(args, libraryID)
		argIdx++
	}
	args = append(args, limit)
	rows, err := pool.Query(ctx, fmt.Sprintf(`
		SELECT g.genre, COUNT(*)::int AS track_count
		FROM episodes e
		JOIN media_items mi ON mi.content_id = e.series_id
		CROSS JOIN LATERAL unnest(e.genres) AS g(genre)
		WHERE %s
		GROUP BY g.genre
		ORDER BY track_count DESC, g.genre
		LIMIT $%d`, strings.Join(conditions, " AND "), argIdx), args...)
	if err != nil {
		return nil, fmt.Errorf("querying music genres: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var genre MusicGenre
		if err := rows.Scan(&genre.Genre, &genre.TrackCount); err != nil {
			return nil, fmt.Errorf("reading music genres: %w", err)
		}
		genres = append(genres, genre)
	}
	return genres, rows.Err()
}
