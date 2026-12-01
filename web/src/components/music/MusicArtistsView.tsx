import { useCallback, useMemo, useState } from "react";
import { loadErrorDescription } from "@/components/loadErrorDescription";
import PageUnavailable from "@/components/PageUnavailable";
import ViewTransitionLink from "@/components/ViewTransitionLink";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useMusicArtists, type MusicArtist, type MusicArtistSort } from "@/hooks/queries/music";
import { useDebounce } from "@/hooks/useDebounce";
import { useIntersectionObserver } from "@/hooks/useIntersectionObserver";
import { useUICustomization } from "@/hooks/useUICustomization";
import { useT } from "@/i18n";
import { buildMusicArtistHref } from "@/lib/music/tracks";
import { getInitials } from "@/lib/text";
import { cardGridClasses } from "@/lib/uiCustomization";

/**
 * An artist's tile: up to four of their album covers in a square. A cover that
 * fails to load is dropped, and with none left the tile shows initials.
 */
function ArtistCovers({ artist }: { artist: MusicArtist }) {
  // Failed URLs, not a count: a refetch with re-signed URLs tries each again.
  const [failedUrls, setFailedUrls] = useState<ReadonlySet<string>>(() => new Set());
  const covers = artist.poster_urls.filter((url) => !failedUrls.has(url)).slice(0, 4);
  // Two or three covers would leave a hole in a two-by-two square.
  const shown = covers.length >= 4 ? covers : covers.slice(0, 1);
  if (shown.length === 0) {
    return (
      <div
        aria-hidden="true"
        className="bg-surface-raised text-muted-foreground flex aspect-square w-full items-center justify-center rounded-full text-2xl font-semibold"
      >
        {getInitials(artist.name)}
      </div>
    );
  }
  return (
    <div
      className={`bg-surface-raised grid aspect-square w-full overflow-hidden rounded-full ${
        shown.length === 1 ? "grid-cols-1" : "grid-cols-2"
      }`}
    >
      {shown.map((url) => (
        <img
          key={url}
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrls((failed) => new Set(failed).add(url))}
          className="bg-muted h-full w-full object-cover"
        />
      ))}
    </div>
  );
}

/** The Artists tab of a music library: its album artists, each linking to their albums. */
export default function MusicArtistsView({ libraryId }: { libraryId: number }) {
  const t = useT();
  const { cardPresentation } = useUICustomization();
  const gridClasses = cardGridClasses(cardPresentation.poster_size);
  const [sort, setSort] = useState<MusicArtistSort>("name");
  const [filter, setFilter] = useState("");
  const debouncedFilter = useDebounce(filter.trim(), 250);
  const {
    data,
    error,
    fetchNextPage,
    hasNextPage,
    isError,
    isFetching,
    isFetchingNextPage,
    isLoading,
    refetch,
  } = useMusicArtists(libraryId, sort, debouncedFilter);

  const artists = useMemo(() => data?.pages.flatMap((page) => page.items) ?? [], [data?.pages]);
  const firstPage = data?.pages[0];
  // A failed read with nothing loaded is not an empty library. Artists that
  // did load stay on screen when a later refetch fails.
  const failedWithNothingLoaded = isError && artists.length === 0;
  const loadNextPage = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [fetchNextPage, hasNextPage, isFetchingNextPage]);
  const sentinelRef = useIntersectionObserver({
    onIntersect: loadNextPage,
    enabled: Boolean(hasNextPage) && !isFetchingNextPage,
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Input
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder={t("web.music.artists.searchPlaceholder")}
          aria-label={t("web.music.artists.searchPlaceholder")}
          className="w-full max-w-xs"
        />
        <Select value={sort} onValueChange={(value) => setSort(value as MusicArtistSort)}>
          <SelectTrigger className="w-[160px]" aria-label={t("web.music.artists.sortLabel")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="name">{t("web.music.artists.sortName")}</SelectItem>
            <SelectItem value="count">{t("web.music.artists.sortCount")}</SelectItem>
          </SelectContent>
        </Select>
        {firstPage?.total_exact && (
          <span className="text-muted-foreground ms-auto text-sm">
            {t("web.music.artists.count", { count: firstPage.total })}
          </span>
        )}
      </div>

      {isLoading && artists.length === 0 ? (
        <div className={gridClasses}>
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={i}>
              <Skeleton className="aspect-square w-full rounded-full" />
              <Skeleton className="mx-auto mt-2 h-4 w-3/4 rounded" />
            </div>
          ))}
        </div>
      ) : failedWithNothingLoaded ? (
        <PageUnavailable
          title={t("web.music.artists.loadFailed")}
          description={loadErrorDescription(error)}
          onRetry={() => void refetch()}
          retrying={isFetching}
        />
      ) : artists.length === 0 ? (
        <p className="text-muted-foreground py-10 text-center text-sm">
          {filter ? t("web.music.artists.noMatch", { filter }) : t("web.music.artists.empty")}
        </p>
      ) : (
        <>
          <ul className={`${gridClasses} gap-y-6`}>
            {artists.map((artist) => (
              <li key={artist.person_id} className="min-w-0">
                <ViewTransitionLink
                  to={buildMusicArtistHref(artist.person_id, libraryId)}
                  className="group/artist grid content-start gap-0.5 rounded-xl text-center"
                >
                  <span className="transition-transform duration-(--duration-fast) group-hover/artist:scale-[1.03]">
                    <ArtistCovers artist={artist} />
                  </span>
                  <span
                    dir="auto"
                    className="mt-2 truncate px-0.5 text-sm font-semibold tracking-tight"
                  >
                    {artist.name}
                  </span>
                  <span className="text-muted-foreground truncate px-0.5 text-xs">
                    {t("web.music.artists.albumCount", { count: artist.album_count })}
                  </span>
                </ViewTransitionLink>
              </li>
            ))}
          </ul>
          <div ref={sentinelRef} className="h-8">
            {isFetchingNextPage ? <Skeleton className="mx-auto h-3 w-28 rounded" /> : null}
          </div>
        </>
      )}
    </div>
  );
}
