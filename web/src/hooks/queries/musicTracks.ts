import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { toast } from "sonner";

import { fetchCollectionEditSnapshot } from "@/api/personalCollections";
import type { Collection } from "@/api/types";
import { requiredETag } from "@/api/v2/etag";
import { v2, v2ErrorText } from "@/api/v2/request";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { t } from "@/i18n";
import { PERSONAL_SCOPE } from "@/lib/collections/scope";
import { musicTrackFromV2, type MusicTrack } from "@/lib/music/tracks";
import { useCollections } from "./collections";
import { catalogKeys, collectionKeys } from "./keys";
import {
  PERSONAL_STATE_WRITE_TIMEOUT_MS,
  personalStateMutationOptions,
} from "./personalStateWrites";

/** The server's largest page. */
const TRACKS_PAGE_SIZE = 200;
/** How many tracks a search lists. */
const TRACK_SEARCH_LIMIT = 20;

/** Reads a tracks listing to its end: a queue plays the whole list. */
export async function readAllTracks(
  readPage: (cursor: string | undefined) => Promise<{
    items: Parameters<typeof musicTrackFromV2>[0][];
    page?: { has_more?: boolean; next_cursor?: string };
  }>,
): Promise<MusicTrack[]> {
  const tracks: MusicTrack[] = [];
  let cursor: string | undefined;
  do {
    const page = await readPage(cursor);
    for (const track of page.items) tracks.push(musicTrackFromV2(track));
    cursor = page.page?.has_more ? page.page.next_cursor : undefined;
  } while (cursor);
  return tracks;
}

/** The server takes at most this many track ids in one read. */
const TRACK_IDS_BATCH = 100;

/** The named tracks as the server has them now; the ones it no longer shows are left out. */
export async function fetchMusicTracksById(ids: readonly string[]): Promise<MusicTrack[]> {
  const tracks: MusicTrack[] = [];
  for (let start = 0; start < ids.length; start += TRACK_IDS_BATCH) {
    const page = await v2("GET /api/v2/catalog/music-tracks", {
      query: { track_ids: ids.slice(start, start + TRACK_IDS_BATCH), limit: TRACK_IDS_BATCH },
    });
    for (const track of page.items) tracks.push(musicTrackFromV2(track));
  }
  return tracks;
}

/** The acting profile's liked tracks, newest first. */
export function useLikedTracks({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: catalogKeys.likedTracks(),
    queryFn: ({ signal }) =>
      readAllTracks((cursor) =>
        v2("GET /api/v2/catalog/music-tracks", {
          query: { favorite: true, limit: TRACKS_PAGE_SIZE, cursor },
          signal,
        }),
      ),
    enabled,
    staleTime: 60_000,
  });
}

// One set per liked list, shared by every heart on the page.
const likedIdSets = new WeakMap<readonly MusicTrack[], ReadonlySet<string>>();
const NO_LIKED_IDS: ReadonlySet<string> = new Set();

/** The ids of the acting profile's liked tracks, for the hearts on track rows. */
export function useLikedTrackIds(): ReadonlySet<string> {
  const { data } = useLikedTracks();
  if (!data) return NO_LIKED_IDS;
  let ids = likedIdSets.get(data);
  if (!ids) {
    ids = new Set(data.map((track) => track.contentId));
    likedIdSets.set(data, ids);
  }
  return ids;
}

/** Likes or unlikes a track: a track is a favorite like any title. */
export function useToggleTrackLike() {
  const queryClient = useQueryClient();
  const key = catalogKeys.likedTracks();
  const setLiked = (track: MusicTrack, liked: boolean) =>
    queryClient.setQueryData<MusicTrack[]>(key, (current) => {
      if (!current) return current;
      const rest = current.filter((entry) => entry.contentId !== track.contentId);
      return liked ? [track, ...rest] : rest;
    });
  return useMutation({
    ...personalStateMutationOptions,
    mutationFn: ({ track, liked }: { track: MusicTrack; liked: boolean }) =>
      v2(liked ? "PUT /api/v2/favorites/{item_id}" : "DELETE /api/v2/favorites/{item_id}", {
        path: { item_id: track.contentId },
        timeoutMs: PERSONAL_STATE_WRITE_TIMEOUT_MS,
      }),
    onMutate: async ({ track, liked }) => {
      await queryClient.cancelQueries({ queryKey: key });
      setLiked(track, liked);
    },
    onError: (_error, { track, liked }) => {
      setLiked(track, !liked);
      toast.error(t("web.common.toast.favorites.updateFailed"));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}

/** Tracks whose title matches `search`, closest first. */
export function useMusicTrackSearch(search: string, { enabled = true } = {}) {
  const q = search.trim();
  return useQuery({
    queryKey: catalogKeys.musicTrackSearch(q),
    queryFn: ({ signal }) =>
      v2("GET /api/v2/catalog/music-tracks", {
        query: { q, limit: TRACK_SEARCH_LIMIT },
        signal,
      }).then((page) => page.items.map(musicTrackFromV2)),
    enabled: enabled && q !== "",
    staleTime: 60_000,
  });
}

/** How many songs the app's library reads at a time. */
const LIBRARY_TRACKS_PAGE_SIZE = 100;

/**
 * The songs of a music library a page at a time, by title: all of them, or
 * the singles filed without an album. With `search`, the songs whose title
 * matches, closest first.
 */
export function useMusicLibraryTracks(
  libraryId: number,
  view: "songs" | "singles",
  search: string,
  { enabled = true } = {},
) {
  const q = search.trim();
  return useInfiniteQuery({
    queryKey: catalogKeys.musicLibraryTracks(libraryId, view, q),
    queryFn: ({ pageParam, signal }: { pageParam: string; signal: AbortSignal }) =>
      v2("GET /api/v2/catalog/music-tracks", {
        query: {
          library_id: String(libraryId),
          loose: view === "singles" ? true : undefined,
          q: q || undefined,
          limit: LIBRARY_TRACKS_PAGE_SIZE,
          cursor: pageParam || undefined,
        },
        signal,
      }),
    initialPageParam: "",
    getNextPageParam: (lastPage) =>
      lastPage.page?.has_more && lastPage.page.next_cursor ? lastPage.page.next_cursor : undefined,
    enabled: enabled && libraryId > 0,
    staleTime: 60_000,
  });
}

export function isPlaylist(collection: Pick<Collection, "collection_type">): boolean {
  return collection.collection_type === "playlist";
}

/** The page of a playlist. */
export function buildPlaylistHref(id: string): string {
  return `/music/playlists/${encodeURIComponent(id)}`;
}

/** The acting profile's own playlists, in its order of collections. */
export function useOwnPlaylists() {
  const { profile } = useCurrentProfile();
  const collections = useCollections();
  const playlists = useMemo(
    () =>
      collections.data?.filter(
        (collection) => isPlaylist(collection) && collection.creator_profile_id === profile?.id,
      ),
    [collections.data, profile?.id],
  );
  return { ...collections, data: playlists };
}

/** A playlist's tracks, in playlist order. */
export function usePlaylistTracks(id: string | undefined) {
  return useQuery({
    queryKey: collectionKeys.tracks(id!),
    queryFn: ({ signal }) =>
      readAllTracks((cursor) =>
        v2("GET /api/v2/collections/{id}/tracks", {
          path: { id: id! },
          query: { limit: TRACKS_PAGE_SIZE, cursor },
          signal,
        }),
      ),
    enabled: !!id,
  });
}

/** What goes on a playlist: tracks in order, or an album's tracks. */
export type PlaylistAddition = { trackIds: string[] } | { albumId: string };

function additionBody(addition: PlaylistAddition) {
  return "albumId" in addition ? { album_id: addition.albumId } : { track_ids: addition.trackIds };
}

/** The server takes at most this many track ids in one add. */
const ADD_TRACKS_BATCH = 500;

async function addToPlaylist(id: string, addition: PlaylistAddition): Promise<number> {
  if ("albumId" in addition) {
    return (
      await v2("POST /api/v2/collections/{id}/tracks", {
        path: { id },
        body: additionBody(addition),
      })
    ).added;
  }
  let added = 0;
  for (let start = 0; start < addition.trackIds.length; start += ADD_TRACKS_BATCH) {
    const batch = { trackIds: addition.trackIds.slice(start, start + ADD_TRACKS_BATCH) };
    added += (
      await v2("POST /api/v2/collections/{id}/tracks", {
        path: { id },
        body: additionBody(batch),
      })
    ).added;
  }
  return added;
}

/**
 * Adds tracks to one of the profile's playlists, or to a new one named
 * `name`. Answers the playlist and how many tracks were not already on it.
 */
export function useAddToPlaylist() {
  const queryClient = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: async ({
      playlist,
      addition,
    }: {
      playlist: { id: string; name: string } | { name: string };
      addition: PlaylistAddition;
    }) => {
      const target =
        "id" in playlist
          ? playlist
          : await v2("POST /api/v2/collections", {
              body: { name: playlist.name, collection_type: "playlist" },
            });
      try {
        return {
          id: target.id,
          name: target.name,
          added: await addToPlaylist(target.id, addition),
        };
      } finally {
        void queryClient.invalidateQueries({ queryKey: collectionKeys.tracks(target.id) });
        void PERSONAL_SCOPE.invalidate(queryClient, target.id);
      }
    },
    onError: (error) => toast.error(v2ErrorText(error, t("web.music.playlist.addFailed"))),
  });
}

/** Takes a track off a playlist, at once in the list and then on the server. */
export function useRemovePlaylistTrack(id: string) {
  const queryClient = useQueryClient();
  const key = collectionKeys.tracks(id);
  return useMutation({
    retry: false,
    mutationFn: (trackId: string) =>
      v2("DELETE /api/v2/collections/{id}/tracks/{track_id}", {
        path: { id, track_id: trackId },
      }),
    onMutate: async (trackId) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<MusicTrack[]>(key);
      queryClient.setQueryData<MusicTrack[]>(key, (current) =>
        current?.filter((track) => track.contentId !== trackId),
      );
      return { previous };
    },
    onError: (error, _trackId, context) => {
      queryClient.setQueryData(key, context?.previous);
      toast.error(v2ErrorText(error, t("web.music.playlist.removeFailed")));
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: key });
      void PERSONAL_SCOPE.invalidate(queryClient, id);
    },
  });
}

/** Saves a playlist's new track order, shown at once. */
export function useReorderPlaylistTracks(id: string) {
  const queryClient = useQueryClient();
  const key = collectionKeys.tracks(id);
  return useMutation({
    retry: false,
    mutationFn: (orderedIds: string[]) =>
      v2("PUT /api/v2/collections/{id}/tracks/order", {
        path: { id },
        body: { ordered_ids: orderedIds },
      }),
    onMutate: async (orderedIds) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<MusicTrack[]>(key);
      if (previous) {
        const byId = new Map(previous.map((track) => [track.contentId, track]));
        queryClient.setQueryData<MusicTrack[]>(
          key,
          orderedIds.flatMap((trackId) => byId.get(trackId) ?? []),
        );
      }
      return { previous };
    },
    onError: (error, _orderedIds, context) => {
      queryClient.setQueryData(key, context?.previous);
      toast.error(v2ErrorText(error, t("web.music.playlist.reorderFailed")));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}

/** Renames a playlist. The collection is read first, so the write carries its current ETag. */
export function useRenamePlaylist(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: async (name: string) => {
      const { etag } = await fetchCollectionEditSnapshot(id);
      return v2("PATCH /api/v2/collections/{id}", {
        path: { id },
        headers: { "If-Match": requiredETag(etag) },
        body: { name },
      });
    },
    onSuccess: () => PERSONAL_SCOPE.invalidate(queryClient, id),
    onError: (error) => toast.error(v2ErrorText(error, t("web.music.playlist.renameFailed"))),
  });
}
