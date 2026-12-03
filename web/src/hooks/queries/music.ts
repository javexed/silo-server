import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { getPerson } from "@/api/v2/people";
import type { components } from "@/api/v2/schema";
import { v2 } from "@/api/v2/request";
import type { MusicDisc } from "@/lib/music/tracks";
import { fetchCatalogSeasonEpisodes, useCatalogSeriesSeasons } from "./catalogRead";
import { catalogKeys } from "./keys";

export type MusicArtist = components["schemas"]["MusicArtist"];
export type MusicArtistSort = "name" | "count" | "plays";

const ARTISTS_PAGE_SIZE = 60;

/** The album artists of a music library, a page at a time. */
export function useMusicArtists(libraryId: number, sort: MusicArtistSort, searchPrefix = "") {
  const search = searchPrefix.trim();
  return useInfiniteQuery({
    queryKey: catalogKeys.musicArtists(libraryId, sort, search),
    queryFn: ({ pageParam, signal }: { pageParam: string; signal: AbortSignal }) =>
      v2("GET /api/v2/catalog/music-artists", {
        query: {
          library_id: String(libraryId),
          sort,
          limit: ARTISTS_PAGE_SIZE,
          cursor: pageParam || undefined,
          skip_total: pageParam === "" ? undefined : true,
          q: search || undefined,
        },
        signal,
      }),
    initialPageParam: "",
    getNextPageParam: (lastPage) =>
      lastPage.page?.has_more && lastPage.page.next_cursor ? lastPage.page.next_cursor : undefined,
    enabled: libraryId > 0,
    staleTime: 60_000,
  });
}

/**
 * An album artist by person id. Read as a prefetch: a plain person read counts
 * as a view and queues a refresh from the movie and series providers, which
 * know nothing of a musician and could match a namesake.
 */
export function useMusicArtist(personId: string | undefined) {
  return useQuery({
    queryKey: catalogKeys.musicArtist(personId!),
    queryFn: ({ signal }) => getPerson(personId!, { signal, prefetch: true }),
    enabled: !!personId,
  });
}

/**
 * An album's tracks by disc. The server lists an album's discs as seasons and
 * a disc's tracks as its episodes, so this reads the discs, then each disc.
 */
export function useMusicAlbumDiscs(albumId: string, libraryId?: number) {
  const seasons = useCatalogSeriesSeasons(albumId, libraryId);
  const discNumbers = useMemo(
    () => (seasons.data?.seasons ?? []).map((season) => season.season_number),
    [seasons.data],
  );
  const discs = useQueries({
    queries: discNumbers.map((disc) => ({
      queryKey: catalogKeys.seasonEpisodes(albumId, disc, libraryId),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        fetchCatalogSeasonEpisodes(albumId, disc, libraryId, { signal }),
    })),
    combine: (results) => ({
      // Every disc or none: a partial album would play and number wrongly.
      data: results.every((result) => result.data)
        ? results.map(
            (result, index): MusicDisc => ({
              number: discNumbers[index]!,
              tracks: result.data!.episodes,
            }),
          )
        : undefined,
      isError: results.some((result) => result.isError),
      error: results.find((result) => result.error)?.error ?? null,
      isFetching: results.some((result) => result.isFetching),
      refetch: () => void Promise.all(results.map((result) => result.refetch())),
    }),
  });

  return {
    discs: seasons.data ? discs.data : undefined,
    isLoading: !seasons.isError && !discs.isError && (!seasons.data || !discs.data),
    isError: seasons.isError || discs.isError,
    error: seasons.error ?? discs.error,
    isFetching: seasons.isFetching || discs.isFetching,
    refetch: () => {
      if (seasons.isError) void seasons.refetch();
      else discs.refetch();
    },
  };
}
