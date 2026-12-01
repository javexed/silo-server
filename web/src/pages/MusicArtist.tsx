import { useMemo } from "react";
import { useParams, useSearchParams } from "react-router";

import { isNotFoundProblem } from "@/api/v2/request";
import { createEmptyQueryDefinition } from "@/api/types";
import ItemGrid from "@/components/ItemGrid";
import { loadErrorDescription } from "@/components/loadErrorDescription";
import PageBack from "@/components/PageBack";
import PageUnavailable from "@/components/PageUnavailable";
import { parseOptionalLibraryId } from "@/components/sidebarItemNavigation";
import { Skeleton } from "@/components/ui/skeleton";
import { useCatalogWindow } from "@/hooks/queries/catalog";
import { useMusicArtist } from "@/hooks/queries/music";
import { useCatalogVisibleRange } from "@/hooks/useCatalogVisibleRange";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useT } from "@/i18n";
import { hasArabicScript } from "@/lib/direction";
import { getInitials } from "@/lib/text";
import type { CatalogSearchState } from "@/pages/catalogSearchParams";

const PAGE_SIZE = 60;

/** An album artist's page: their name and the albums credited to them. */
export default function MusicArtist() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const libraryId = parseOptionalLibraryId(searchParams.get("libraryId"));
  const t = useT();
  const { data: cachedArtist, isLoading, isFetching, error, refetch } = useMusicArtist(id);
  // A 404 outranks a cached artist, as on a person's page.
  const notFound = isNotFoundProblem(error);
  const artist = notFound ? undefined : cachedArtist;

  useDocumentTitle(
    notFound
      ? t("web.music.artist.notFoundTitle")
      : (artist?.name ?? t("web.music.artist.fallbackTitle")),
  );

  const catalogState: CatalogSearchState = useMemo(
    () => ({
      source: "person",
      person_id: id,
      library_id: libraryId,
      // Opened from a search there is no library to scope to, and the person
      // may be credited on other kinds of title (an audiobook they narrate).
      type_override: "music",
      query_definition: {
        ...createEmptyQueryDefinition(),
        sort: { field: "year" as const, order: "desc" as const },
      },
    }),
    [id, libraryId],
  );
  const [visibleRange, handleVisibleRangeChange] = useCatalogVisibleRange(
    `${id}:${libraryId ?? ""}`,
    PAGE_SIZE,
  );
  const albums = useCatalogWindow(catalogState, { limit: PAGE_SIZE, visibleRange, enabled: !!id });
  const totalAlbums = albums.data?.totalItems ?? 0;

  if (isLoading) {
    return (
      <div className="page-shell pt-8 sm:pt-10" aria-busy="true">
        <span className="sr-only">{t("web.music.artist.loading")}</span>
        <div className="mt-10 flex items-center gap-5 sm:mt-12">
          <Skeleton className="size-24 rounded-full sm:size-32" />
          <Skeleton className="h-9 w-56 rounded" />
        </div>
      </div>
    );
  }

  if (!artist) {
    if (error && !notFound) {
      return (
        <PageUnavailable
          title={t("web.music.artist.loadFailedTitle")}
          description={loadErrorDescription(error)}
          onRetry={() => void refetch()}
          retrying={isFetching}
        />
      );
    }
    return (
      <PageUnavailable
        title={t("web.music.artist.unavailableTitle")}
        description={t("web.music.artist.unavailableBody")}
      />
    );
  }

  return (
    <div>
      <section className="page-shell relative pt-8 pb-6 sm:pt-10 sm:pb-8">
        <PageBack to={libraryId ? `/library/${libraryId}?tab=library&type=artists` : "/"} />
        <div className="mt-10 flex items-center gap-5 sm:mt-12 sm:gap-6">
          <div className="bg-surface text-muted-foreground flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-full text-3xl font-semibold sm:size-32">
            {artist.photo_url ? (
              <img src={artist.photo_url} alt="" className="h-full w-full object-cover" />
            ) : (
              <span aria-hidden="true">{getInitials(artist.name)}</span>
            )}
          </div>
          <div className="min-w-0">
            <p className="hero-eyebrow">{t("web.music.artist.eyebrow")}</p>
            <h1
              dir="auto"
              className="text-2xl font-semibold tracking-tight text-balance sm:text-4xl"
              data-cursive={hasArabicScript(artist.name) || undefined}
            >
              {artist.name}
            </h1>
            {totalAlbums > 0 && (
              <p className="text-muted-foreground mt-1 text-sm">
                {t("web.music.artists.albumCount", { count: totalAlbums })}
              </p>
            )}
          </div>
        </div>
      </section>

      <section className="page-shell pb-10" aria-labelledby="music-artist-albums">
        <h2 id="music-artist-albums" className="mb-4 text-lg font-semibold">
          {t("web.music.artist.albumsHeading")}
        </h2>
        {albums.isError && totalAlbums === 0 ? (
          <PageUnavailable
            title={t("web.music.artist.albumsLoadFailed")}
            description={loadErrorDescription(albums.error)}
            onRetry={() => void albums.refetch()}
          />
        ) : (
          <ItemGrid
            totalItems={totalAlbums}
            knownItems={albums.data?.knownItems}
            pages={albums.data?.pages ?? new Map()}
            pageSize={PAGE_SIZE}
            libraryId={libraryId}
            loading={albums.isLoading}
            onVisibleRangeChange={handleVisibleRangeChange}
            posterAspect="square"
            emptyState={
              <p className="text-muted-foreground py-10 text-center text-sm">
                {t("web.music.artist.noAlbums")}
              </p>
            }
          />
        )}
      </section>
    </div>
  );
}
