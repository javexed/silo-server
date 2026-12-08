package handlers

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"net/http"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Silo-Server/silo-server/internal/catalog"
	"github.com/Silo-Server/silo-server/internal/collectionutil"
	"github.com/Silo-Server/silo-server/internal/userstore"
)

// playlistAddPageSize is how many of an album's tracks one read fetches when
// the album is added to a playlist.
const playlistAddPageSize = 500

// playlist checks that the profile may read, or with mutate change, the
// collection and that it is a playlist, and answers it with the pool its
// tracks are stored in. Playlist tracks live in Postgres beside the catalog;
// an account whose store keeps collections elsewhere has no playlists.
func (h *CollectionHandler) playlist(ctx context.Context, userID int, profileID, id string, mutate bool) (*userstore.Collection, *pgxpool.Pool, error) {
	if id == "" {
		return nil, nil, apiError(http.StatusBadRequest, "bad_request", "Collection ID is required")
	}
	store, collection, err := h.personalCollectionStore(ctx, userID, profileID, id, mutate)
	if err != nil {
		return nil, nil, err
	}
	if !h.playlistsSupported(store) {
		return nil, nil, apiError(http.StatusNotImplemented, "unsupported", "The acting account does not support playlists")
	}
	if collection.CollectionType != catalog.PlaylistCollectionType {
		return nil, nil, apiError(http.StatusConflict, "collection_not_playlist", "Only a playlist holds tracks")
	}
	return collection, h.Executor.Pool, nil
}

func (h *CollectionHandler) playlistsSupported(store userstore.UserStore) bool {
	return userstore.HasCatalogSQLState(store) && h.Executor != nil && h.Executor.Pool != nil
}

// PlaylistsSupported reports whether the acting account can keep playlists.
func (h *CollectionHandler) PlaylistsSupported(ctx context.Context, userID int) bool {
	store, err := h.storeProvider.ForUser(ctx, userID)
	return err == nil && h.playlistsSupported(store)
}

// playlistTrackCounts answers, for each playlist among collections, how many
// of its tracks profileID sees: a playlist has no whole-title members, so the
// member counts of the other collection types read it as empty. Another
// profile's shared playlist is counted under its owner's access too. A
// playlist whose count cannot be read is absent.
func (h *CollectionHandler) playlistTrackCounts(ctx context.Context, store userstore.UserStore, userID int, profileID string, collections []userstore.Collection) map[string]int {
	counts := map[string]int{}
	if !h.playlistsSupported(store) {
		return counts
	}
	byOwner := map[string][]string{}
	for _, c := range collections {
		if c.CollectionType == catalog.PlaylistCollectionType {
			byOwner[c.CreatorProfileID] = append(byOwner[c.CreatorProfileID], c.ID)
		}
	}
	for owner, ids := range byOwner {
		filter, err := catalog.PersonalCollectionFilter(ctx, h.CollectionOwners, AccessFilterFromContext(ctx, ""), userID, profileID, owner)
		if err != nil {
			continue
		}
		owned, err := catalog.CountPlaylistTracks(ctx, h.Executor.Pool, userID, ids, filter)
		if err != nil {
			slog.WarnContext(ctx, "counting playlist tracks failed", "component", "collections", "error", err)
			continue
		}
		maps.Copy(counts, owned)
	}
	return counts
}

// PlaylistTrackAccess answers the access a playlist's tracks are read under
// by the profile: its own, limited further to the owner's when another
// profile shares the playlist, as a shared collection's items are.
func (h *CollectionHandler) PlaylistTrackAccess(ctx context.Context, userID int, profileID, id string, viewer catalog.AccessFilter) (catalog.AccessFilter, error) {
	collection, _, err := h.playlist(ctx, userID, profileID, id, false)
	if err != nil {
		return catalog.AccessFilter{}, err
	}
	filter, err := catalog.PersonalCollectionFilter(ctx, h.CollectionOwners, viewer, userID, profileID, collection.CreatorProfileID)
	if err != nil {
		slog.WarnContext(ctx, "resolving playlist owner access failed", "component", "collections", "collection_id", id, "error", err)
		return catalog.AccessFilter{}, apiError(http.StatusNotFound, "not_found", "Collection not found")
	}
	return filter, nil
}

// AddPlaylistTracks appends tracks to the end of the creator's playlist and
// answers how many it added: the tracks named, in that order, then the
// tracks of albumID in disc and track order. Every one must be a track the
// profile may see. A track already on the playlist stays where it is.
func (h *CollectionHandler) AddPlaylistTracks(ctx context.Context, userID int, profileID, id string, trackIDs []string, albumID string, access catalog.AccessFilter) (int, error) {
	_, pool, err := h.playlist(ctx, userID, profileID, id, true)
	if err != nil {
		return 0, err
	}
	if len(trackIDs) == 0 && albumID == "" {
		return 0, fieldError("track_ids", "Name at least one track, or an album")
	}
	var refs []catalog.PlaylistTrackRef
	if len(trackIDs) > 0 {
		found, err := catalog.ListMusicTracks(ctx, pool, catalog.MusicTracksQuery{TrackIDs: trackIDs, Limit: len(trackIDs)}, access)
		if err != nil {
			return 0, playlistReadError(ctx, id, err)
		}
		albums := make(map[string]string, len(found.Tracks))
		for _, track := range found.Tracks {
			albums[track.ID] = track.AlbumID
		}
		for _, trackID := range trackIDs {
			album, ok := albums[trackID]
			if !ok {
				return 0, fieldError("track_ids", "Track not found: "+trackID)
			}
			refs = append(refs, catalog.PlaylistTrackRef{TrackID: trackID, AlbumID: album})
		}
	}
	if albumID != "" {
		query := catalog.MusicTracksQuery{Source: catalog.MusicTracksAlbum, AlbumID: albumID, Limit: playlistAddPageSize}
		albumTracks := 0
		for {
			page, err := catalog.ListMusicTracks(ctx, pool, query, access)
			if err != nil {
				return 0, playlistReadError(ctx, id, err)
			}
			for _, track := range page.Tracks {
				refs = append(refs, catalog.PlaylistTrackRef{TrackID: track.ID, AlbumID: track.AlbumID})
			}
			albumTracks += len(page.Tracks)
			if page.Next == nil {
				break
			}
			query.After = page.Next
		}
		if albumTracks == 0 {
			return 0, fieldError("album_id", "Album not found")
		}
	}
	added, err := catalog.AddPlaylistTracks(ctx, pool, userID, id, refs)
	if err != nil {
		return 0, playlistWriteError(ctx, id, err)
	}
	return added, nil
}

// RemovePlaylistTrack takes a track off the creator's playlist; a track that
// is not on it succeeds and changes nothing.
func (h *CollectionHandler) RemovePlaylistTrack(ctx context.Context, userID int, profileID, id, trackID string) error {
	_, pool, err := h.playlist(ctx, userID, profileID, id, true)
	if err != nil {
		return err
	}
	if err := catalog.RemovePlaylistTrack(ctx, pool, userID, id, trackID); err != nil {
		return playlistWriteError(ctx, id, err)
	}
	return nil
}

// ReorderPlaylistTracks puts the named tracks of the creator's playlist
// first, in the order given.
func (h *CollectionHandler) ReorderPlaylistTracks(ctx context.Context, userID int, profileID, id string, orderedTrackIDs []string) error {
	_, pool, err := h.playlist(ctx, userID, profileID, id, true)
	if err != nil {
		return err
	}
	if err := catalog.ReorderPlaylistTracks(ctx, pool, userID, id, orderedTrackIDs); err != nil {
		if errors.Is(err, collectionutil.ErrOrderedIDsMismatch) {
			return fieldError("ordered_ids", "ordered_ids must name tracks of the playlist, each once")
		}
		return playlistWriteError(ctx, id, err)
	}
	return nil
}

func playlistReadError(ctx context.Context, id string, err error) error {
	if errors.Is(err, context.Canceled) {
		return err
	}
	slog.ErrorContext(ctx, "reading tracks for a playlist failed", "component", "collections", "collection_id", id, "error", err)
	return apiError(http.StatusInternalServerError, "internal_error", "Failed to read tracks")
}

func playlistWriteError(ctx context.Context, id string, err error) error {
	if errors.Is(err, userstore.ErrCollectionNotFound) {
		return apiError(http.StatusNotFound, "not_found", "Collection not found")
	}
	if errors.Is(err, catalog.ErrPlaylistFull) {
		return fieldError("track_ids", fmt.Sprintf("A playlist holds at most %d tracks", catalog.MaxPlaylistTracks))
	}
	if errors.Is(err, context.Canceled) {
		return err
	}
	slog.ErrorContext(ctx, "changing a playlist failed", "component", "collections", "collection_id", id, "error", err)
	return apiError(http.StatusInternalServerError, "internal_error", "Failed to change the playlist")
}
