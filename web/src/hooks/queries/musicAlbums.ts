import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { v2 } from "@/api/v2/request";
import type { MusicAlbum } from "@/lib/music/albums";
import { musicTrackFromV2, type MusicTrack } from "@/lib/music/tracks";
import { useMusicPlaybackController } from "@/pages/music/player/musicPlaybackContext";
import { catalogKeys } from "./keys";
import { readAllTracks } from "./musicTracks";

/** The server's largest page. */
const PAGE_SIZE = 200;
/** How many albums or artists a row of the Listen now page shows. */
const SHELF_LIMIT = 20;
/** Rediscover lists albums not played for this long. */
const REDISCOVER_IDLE_DAYS = 56;
/** How many tracks Popular with you lists. */
const TOP_TRACKS_LIMIT = 5;

const PLAYS_STALE_MS = 30_000;

export type MusicAlbumShelf = "played" | "added" | "rediscover";

const SHELF_QUERY: Record<
  MusicAlbumShelf,
  { sort: "-played" | "-added" | "-plays"; idle_days?: number }
> = {
  played: { sort: "-played" },
  added: { sort: "-added" },
  rediscover: { sort: "-plays", idle_days: REDISCOVER_IDLE_DAYS },
};

/** One row of a music library's Listen now page. */
export function useMusicAlbumShelf(shelf: MusicAlbumShelf, libraryId: number) {
  return useQuery({
    queryKey: catalogKeys.musicAlbums(shelf, libraryId),
    queryFn: ({ signal }) =>
      v2("GET /api/v2/catalog/music-albums", {
        query: { library_id: String(libraryId), limit: SHELF_LIMIT, ...SHELF_QUERY[shelf] },
        signal,
      }).then((page) => page.items),
    enabled: libraryId > 0,
    staleTime: PLAYS_STALE_MS,
  });
}

/**
 * An artist's discography, oldest album first: their own albums and the ones
 * they appear on, each with the profile's plays. Read to its end, since the
 * page counts and groups all of it.
 */
export function useMusicArtistAlbums(personId: string | undefined, libraryId?: number) {
  return useQuery({
    queryKey: catalogKeys.musicArtistAlbums(personId ?? "", libraryId),
    queryFn: async ({ signal }) => {
      const albums: MusicAlbum[] = [];
      let cursor: string | undefined;
      do {
        const page = await v2("GET /api/v2/catalog/music-albums", {
          query: {
            artist_id: personId!,
            library_id: libraryId ? String(libraryId) : undefined,
            limit: PAGE_SIZE,
            cursor,
          },
          signal,
        });
        albums.push(...page.items);
        cursor = page.page?.has_more ? page.page.next_cursor : undefined;
      } while (cursor);
      return albums;
    },
    enabled: !!personId,
    staleTime: PLAYS_STALE_MS,
  });
}

/** The artists whose albums the profile played most in a library. */
export function useMusicTopArtists(libraryId: number) {
  return useQuery({
    queryKey: catalogKeys.musicTopArtists(libraryId),
    queryFn: ({ signal }) =>
      v2("GET /api/v2/catalog/music-artists", {
        query: {
          library_id: String(libraryId),
          sort: "plays",
          limit: SHELF_LIMIT,
          skip_total: true,
        },
        signal,
      }).then((page) => page.items),
    enabled: libraryId > 0,
    staleTime: PLAYS_STALE_MS,
  });
}

/** A track with the profile's plays of it. */
export interface PlayedMusicTrack {
  track: MusicTrack;
  playCount: number;
}

/** The tracks of an artist's albums the profile played most. */
export function useMusicArtistTopTracks(personId: string | undefined, libraryId?: number) {
  return useQuery({
    queryKey: catalogKeys.musicArtistTopTracks(personId ?? "", libraryId),
    queryFn: ({ signal }) =>
      v2("GET /api/v2/catalog/music-tracks", {
        query: {
          artist_id: personId!,
          library_id: libraryId ? String(libraryId) : undefined,
          sort: "-plays",
          limit: TOP_TRACKS_LIMIT,
        },
        signal,
      }).then((page) =>
        page.items.map(
          (track): PlayedMusicTrack => ({
            track: musicTrackFromV2(track),
            playCount: track.play_count ?? 0,
          }),
        ),
      ),
    enabled: !!personId,
    staleTime: PLAYS_STALE_MS,
  });
}

/** An artist's loose tracks: the singles filed without an album, by title. */
export function useMusicArtistLooseTracks(personId: string | undefined, libraryId?: number) {
  return useQuery({
    queryKey: catalogKeys.musicArtistLooseTracks(personId ?? "", libraryId),
    queryFn: ({ signal }) =>
      readAllTracks((cursor) =>
        v2("GET /api/v2/catalog/music-tracks", {
          query: {
            artist_id: personId!,
            library_id: libraryId ? String(libraryId) : undefined,
            loose: true,
            limit: PAGE_SIZE,
            cursor,
          },
          signal,
        }),
      ),
    enabled: !!personId,
    staleTime: 60_000,
  });
}

/** Every track of an artist's albums, album by album, as Play and Shuffle queue them. */
export function fetchMusicArtistTracks(
  personId: string,
  libraryId?: number,
): Promise<MusicTrack[]> {
  return readAllTracks((cursor) =>
    v2("GET /api/v2/catalog/music-tracks", {
      query: {
        artist_id: personId,
        library_id: libraryId ? String(libraryId) : undefined,
        limit: PAGE_SIZE,
        cursor,
      },
    }),
  );
}

/**
 * Marks the listings that read the profile's plays stale when the player
 * moves on from a track: the server records a play as the track ends. Mounted
 * by the pages that show plays.
 */
export function useRefreshMusicPlays() {
  const queryClient = useQueryClient();
  const trackId = useMusicPlaybackController()?.currentTrack?.contentId ?? null;
  const previous = useRef(trackId);
  useEffect(() => {
    if (previous.current === trackId) return;
    const hadTrack = previous.current !== null;
    previous.current = trackId;
    if (hadTrack) void queryClient.invalidateQueries({ queryKey: catalogKeys.allMusicPlays });
  }, [queryClient, trackId]);
}
