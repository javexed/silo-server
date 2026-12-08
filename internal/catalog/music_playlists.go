package catalog

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Silo-Server/silo-server/internal/collectionutil"
	"github.com/Silo-Server/silo-server/internal/userstore"
)

// PlaylistCollectionType is user_personal_collections.collection_type for a
// playlist: a personal collection whose members are music tracks in an order
// its creator sets.
//
// A playlist's entries are user_personal_collection_items rows with the
// track in sub_item_id and the track's album in media_item_id, the shape
// migration 156 gave that table for entries finer than a whole title. Every
// read of whole-title members filters on an empty sub_item_id, so a playlist
// has no catalog items, and its tracks are read here.
//
// Audiobookshelf playlists use the same collection_type and are told apart
// by native = false; this file reads and writes native rows only.
const PlaylistCollectionType = "playlist"

// MaxPlaylistTracks is the most tracks a playlist holds. A playlist is read
// whole into a queue and kept in a browser, and an add appends without a
// bound of its own: albums can be added one after another.
const MaxPlaylistTracks = 10_000

// ErrPlaylistFull is an add that would take a playlist past MaxPlaylistTracks.
var ErrPlaylistFull = errors.New("the playlist is full")

// PlaylistTrackRef names a track to add to a playlist and the album it is on.
type PlaylistTrackRef struct {
	TrackID string
	AlbumID string
}

// lockPlaylist locks the account's native playlist row for a membership
// write, so concurrent writes of one playlist number positions one after the
// other, and none writes under a playlist that is gone.
func lockPlaylist(ctx context.Context, tx pgx.Tx, userID int, collectionID string) error {
	var found int
	err := tx.QueryRow(ctx, `
		SELECT 1 FROM user_personal_collections
		WHERE user_id = $1 AND id = $2 AND native AND collection_type = $3
		FOR UPDATE`, userID, collectionID, PlaylistCollectionType).Scan(&found)
	if errors.Is(err, pgx.ErrNoRows) {
		return userstore.ErrCollectionNotFound
	}
	if err != nil {
		return fmt.Errorf("locking playlist %s: %w", collectionID, err)
	}
	return nil
}

func touchPlaylist(ctx context.Context, tx pgx.Tx, userID int, collectionID string) error {
	if _, err := tx.Exec(ctx, `UPDATE user_personal_collections SET updated_at = now() WHERE user_id = $1 AND id = $2`, userID, collectionID); err != nil {
		return fmt.Errorf("touching playlist %s: %w", collectionID, err)
	}
	return nil
}

// AddPlaylistTracks appends tracks to the end of a playlist in the order
// given and answers how many it added. A track already on the playlist keeps
// its place and is not added again, so repeating a call adds nothing. An add
// that would take the playlist past MaxPlaylistTracks adds nothing and is
// ErrPlaylistFull.
func AddPlaylistTracks(ctx context.Context, pool *pgxpool.Pool, userID int, collectionID string, tracks []PlaylistTrackRef) (int, error) {
	if len(tracks) == 0 {
		return 0, nil
	}
	trackIDs := make([]string, 0, len(tracks))
	albumIDs := make([]string, 0, len(tracks))
	seen := make(map[string]struct{}, len(tracks))
	for _, track := range tracks {
		if _, dup := seen[track.TrackID]; dup || track.TrackID == "" {
			continue
		}
		seen[track.TrackID] = struct{}{}
		trackIDs = append(trackIDs, track.TrackID)
		albumIDs = append(albumIDs, track.AlbumID)
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		return 0, fmt.Errorf("beginning playlist add: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck // a no-op once the transaction has committed
	if err := lockPlaylist(ctx, tx, userID, collectionID); err != nil {
		return 0, err
	}
	// A track is one entry whatever album row it was added under, so the
	// check reads sub_item_id alone rather than relying on the primary key.
	tag, err := tx.Exec(ctx, `
		INSERT INTO user_personal_collection_items (user_id, collection_id, media_item_id, sub_item_id, position, added_at)
		SELECT $1, $2, added.album_id, added.track_id, tail.next + added.ord - 1, now()
		FROM unnest($3::text[], $4::text[]) WITH ORDINALITY AS added(track_id, album_id, ord)
		CROSS JOIN (
			SELECT COALESCE(MAX(position) + 1, 0) AS next
			FROM user_personal_collection_items
			WHERE user_id = $1 AND collection_id = $2 AND sub_item_id <> ''
		) tail
		WHERE NOT EXISTS (
			SELECT 1 FROM user_personal_collection_items held
			WHERE held.user_id = $1 AND held.collection_id = $2 AND held.sub_item_id = added.track_id
		)`, userID, collectionID, trackIDs, albumIDs)
	if err != nil {
		return 0, fmt.Errorf("adding playlist tracks: %w", err)
	}
	if tag.RowsAffected() > 0 {
		// Counted under the playlist's lock, after the add, which is rolled
		// back past the limit.
		var held int
		if err := tx.QueryRow(ctx, `
			SELECT count(*) FROM user_personal_collection_items
			WHERE user_id = $1 AND collection_id = $2 AND sub_item_id <> ''`, userID, collectionID).Scan(&held); err != nil {
			return 0, fmt.Errorf("counting playlist tracks: %w", err)
		}
		if held > MaxPlaylistTracks {
			return 0, ErrPlaylistFull
		}
		if err := touchPlaylist(ctx, tx, userID, collectionID); err != nil {
			return 0, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, fmt.Errorf("committing playlist add: %w", err)
	}
	return int(tag.RowsAffected()), nil
}

// RemovePlaylistTrack takes a track off a playlist. A track that is not on it
// changes nothing.
func RemovePlaylistTrack(ctx context.Context, pool *pgxpool.Pool, userID int, collectionID, trackID string) error {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("beginning playlist remove: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck // a no-op once the transaction has committed
	if err := lockPlaylist(ctx, tx, userID, collectionID); err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `
		DELETE FROM user_personal_collection_items
		WHERE user_id = $1 AND collection_id = $2 AND sub_item_id = $3 AND sub_item_id <> ''`,
		userID, collectionID, trackID)
	if err != nil {
		return fmt.Errorf("removing playlist track: %w", err)
	}
	if tag.RowsAffected() > 0 {
		if err := touchPlaylist(ctx, tx, userID, collectionID); err != nil {
			return err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("committing playlist remove: %w", err)
	}
	return nil
}

// ReorderPlaylistTracks puts the named tracks first, in the order given.
// Every ID must be a track of the playlist, named once; otherwise it answers
// collectionutil.ErrOrderedIDsMismatch and changes nothing. Tracks left
// unnamed follow in their current order: a viewer orders the tracks it can
// see, and the playlist may hold tracks of a library hidden from it.
func ReorderPlaylistTracks(ctx context.Context, pool *pgxpool.Pool, userID int, collectionID string, orderedTrackIDs []string) error {
	if collectionutil.HasDuplicateOrderedIDs(orderedTrackIDs) {
		return collectionutil.ErrOrderedIDsMismatch
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("beginning playlist reorder: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck // a no-op once the transaction has committed
	if err := lockPlaylist(ctx, tx, userID, collectionID); err != nil {
		return err
	}
	var named int
	if err := tx.QueryRow(ctx, `
		SELECT COUNT(*) FROM user_personal_collection_items
		WHERE user_id = $1 AND collection_id = $2 AND sub_item_id <> '' AND sub_item_id = ANY($3::text[])`,
		userID, collectionID, orderedTrackIDs).Scan(&named); err != nil {
		return fmt.Errorf("checking playlist order: %w", err)
	}
	if named != len(orderedTrackIDs) {
		return collectionutil.ErrOrderedIDsMismatch
	}
	if _, err := tx.Exec(ctx, `
		WITH placed AS (
			SELECT t.media_item_id, t.sub_item_id,
			       COALESCE(named.pos - 1,
			                $4 - 1 + ROW_NUMBER() OVER (PARTITION BY named.pos IS NULL ORDER BY t.position, t.sub_item_id)) AS new_position
			FROM user_personal_collection_items t
			LEFT JOIN unnest($3::text[]) WITH ORDINALITY AS named(track_id, pos) ON named.track_id = t.sub_item_id
			WHERE t.user_id = $1 AND t.collection_id = $2 AND t.sub_item_id <> ''
		)
		UPDATE user_personal_collection_items t
		SET position = placed.new_position
		FROM placed
		WHERE t.user_id = $1 AND t.collection_id = $2
		  AND t.media_item_id = placed.media_item_id AND t.sub_item_id = placed.sub_item_id
		  AND t.position IS DISTINCT FROM placed.new_position`,
		userID, collectionID, orderedTrackIDs, len(orderedTrackIDs)); err != nil {
		return fmt.Errorf("reordering playlist tracks: %w", err)
	}
	if err := touchPlaylist(ctx, tx, userID, collectionID); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("committing playlist reorder: %w", err)
	}
	return nil
}

// CountPlaylistTracks answers how many tracks of each playlist the viewer may
// see. A playlist with none is absent.
func CountPlaylistTracks(ctx context.Context, pool *pgxpool.Pool, userID int, collectionIDs []string, filter AccessFilter) (map[string]int, error) {
	counts := make(map[string]int, len(collectionIDs))
	if pool == nil || len(collectionIDs) == 0 {
		return counts, nil
	}
	args := []any{userID, collectionIDs, MusicAlbumItemType}
	argIdx := len(args) + 1
	conditions := []string{"pt.user_id = $1", "pt.collection_id = ANY($2::text[])", "pt.sub_item_id <> ''", "mi.type = $3"}
	if !appendLibraryAudiobookAccessConditions("mi", 0, filter, &conditions, &args, &argIdx) {
		return counts, nil
	}
	query := `
		SELECT pt.collection_id, COUNT(*)::int
		FROM user_personal_collection_items pt
		JOIN episodes e ON e.content_id = pt.sub_item_id
		JOIN media_items mi ON mi.content_id = e.series_id
		WHERE ` + strings.Join(conditions, " AND ") + `
		GROUP BY pt.collection_id`
	rows, err := pool.Query(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("counting playlist tracks: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var n int
		if err := rows.Scan(&id, &n); err != nil {
			return nil, fmt.Errorf("scanning playlist track count: %w", err)
		}
		counts[id] = n
	}
	return counts, rows.Err()
}
