package musicsimilar

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func sortSimilarArtists(similar []SimilarArtist) {
	slices.SortStableFunc(similar, func(a, b SimilarArtist) int {
		switch {
		case a.Score > b.Score:
			return -1
		case a.Score < b.Score:
			return 1
		default:
			return strings.Compare(a.MBID, b.MBID)
		}
	})
}

// PostgresStore is the Store in the server's database.
type PostgresStore struct {
	pool *pgxpool.Pool
}

// NewPostgresStore returns the store.
func NewPostgresStore(pool *pgxpool.Pool) *PostgresStore {
	return &PostgresStore{pool: pool}
}

// DueArtists implements Store. The artists are the ones tracks name now, so
// an artist whose tracks left the library is not asked about again.
func (s *PostgresStore) DueArtists(ctx context.Context, before time.Time, limit int) ([]string, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT named.artist_mbid
		FROM (SELECT DISTINCT artist_mbid FROM episodes WHERE artist_mbid <> '') named
		LEFT JOIN music_similar_artist_fetches f ON f.artist_mbid = named.artist_mbid
		WHERE f.artist_mbid IS NULL OR f.fetched_at < $1
		ORDER BY f.fetched_at NULLS FIRST, named.artist_mbid
		LIMIT $2`, before, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// Save implements Store. A failed fetch keeps the similar artists the store
// already has for the artist.
func (s *PostgresStore) Save(ctx context.Context, artistMBID string, similar []SimilarArtist, succeeded bool) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(context.WithoutCancel(ctx)) }()
	if _, err := tx.Exec(ctx, `
		INSERT INTO music_similar_artist_fetches (artist_mbid, fetched_at, succeeded) VALUES ($1, now(), $2)
		ON CONFLICT (artist_mbid) DO UPDATE SET fetched_at = EXCLUDED.fetched_at, succeeded = EXCLUDED.succeeded`,
		artistMBID, succeeded); err != nil {
		return fmt.Errorf("record fetch: %w", err)
	}
	if succeeded {
		if _, err := tx.Exec(ctx, `DELETE FROM music_similar_artists WHERE artist_mbid = $1`, artistMBID); err != nil {
			return fmt.Errorf("clear similar artists: %w", err)
		}
		mbids := make([]string, 0, len(similar))
		scores := make([]float32, 0, len(similar))
		for _, artist := range similar {
			mbids = append(mbids, artist.MBID)
			scores = append(scores, float32(artist.Score))
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO music_similar_artists (artist_mbid, similar_mbid, score)
			SELECT $1, named.mbid, named.score FROM unnest($2::text[], $3::real[]) AS named(mbid, score)
			ON CONFLICT (artist_mbid, similar_mbid) DO UPDATE SET score = EXCLUDED.score`,
			artistMBID, mbids, scores); err != nil {
			return fmt.Errorf("store similar artists: %w", err)
		}
	}
	return tx.Commit(ctx)
}
