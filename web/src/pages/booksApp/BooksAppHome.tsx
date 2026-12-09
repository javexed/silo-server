import { useQueries } from "@tanstack/react-query";

import type { ResolvedSection, SectionItem } from "@/api/types";
import { loadErrorDescription } from "@/components/loadErrorDescription";
import PageUnavailable from "@/components/PageUnavailable";
import { Skeleton } from "@/components/ui/skeleton";
import { sectionKeys } from "@/hooks/queries/keys";
import { fetchLibrarySectionItems, useLibraryLayout } from "@/hooks/queries/sections";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useT } from "@/i18n";
import { booksAppHref } from "@/lib/books/app";
import { useSectionTitle } from "@/lib/sectionTitle";
import { BOOK_SHELF_CARD_CLASS, BookCard, BookShelf, type BookCardBook } from "./BookParts";
import { useBooksAppLibraryId } from "./booksLibraryChoice";

const SECTION_STALE_TIME = 5 * 60 * 1000;

/** A row's card as a book: a Continue Reading card carries the share read as its position. */
function bookOf(item: SectionItem): BookCardBook {
  const read =
    item.position_seconds !== undefined && item.duration_seconds
      ? item.position_seconds / item.duration_seconds
      : undefined;
  return {
    content_id: item.content_id,
    title: item.title,
    poster_url: item.poster_url,
    poster_thumbhash: item.poster_thumbhash,
    progress: read,
    played: item.user_state?.played,
  };
}

function SectionShelf({ section, libraryId }: { section: ResolvedSection; libraryId: number }) {
  const sectionTitle = useSectionTitle();
  const t = useT();
  const books = section.items.filter((item) => item.type === "ebook");
  if (books.length === 0) return null;
  const continuing = section.section_type === "continue_watching";
  return (
    <BookShelf
      title={sectionTitle(section)}
      action={
        continuing
          ? undefined
          : { label: t("web.books.app.home.seeAll"), to: booksAppHref("library") }
      }
    >
      {books.map((item) => (
        <li key={item.content_id} className={BOOK_SHELF_CARD_CLASS}>
          <BookCard book={bookOf(item)} libraryId={libraryId} />
        </li>
      ))}
    </BookShelf>
  );
}

function HomeSkeleton() {
  return (
    <div className="grid gap-8" aria-hidden="true">
      {[0, 1].map((row) => (
        <div key={row} className="grid gap-3">
          <Skeleton className="h-6 w-48" />
          <div className="flex gap-4 overflow-hidden">
            {[0, 1, 2, 3, 4].map((card) => (
              <Skeleton key={card} className={`${BOOK_SHELF_CARD_CLASS} aspect-2/3 rounded-lg`} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * The app's home: the ebook library's own rows, as its page in the full site
 * has them (Continue Reading, Recently Added, and whatever the administrator
 * or the profile put there), as shelves of books.
 */
export default function BooksAppHome() {
  const t = useT();
  useDocumentTitle(t("web.books.app.name"));
  const libraryId = useBooksAppLibraryId();
  const layout = useLibraryLayout(libraryId);
  const rows = layout.data?.sections ?? [];
  const sections = useQueries({
    queries: rows.map((row) => ({
      queryKey: sectionKeys.libraryItems(libraryId, row.id),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        fetchLibrarySectionItems(libraryId, row.id, { signal }),
      staleTime: SECTION_STALE_TIME,
      // Where the profile stopped reading changes while the app is away in
      // the reader, so the row it is in is read again on every visit.
      refetchOnMount: row.section_type === "continue_watching" ? ("always" as const) : true,
    })),
  });

  if (layout.isError && !layout.data) {
    return (
      <div className="px-4 py-6 sm:px-6 lg:px-10">
        <PageUnavailable
          title={t("web.books.app.home.loadFailed")}
          description={loadErrorDescription(layout.error)}
          onRetry={() => void layout.refetch()}
          retrying={layout.isFetching}
        />
      </div>
    );
  }

  const loaded = sections.flatMap((query) => (query.data ? [query.data.section] : []));
  const waiting = layout.isPending || (loaded.length === 0 && sections.some((q) => q.isPending));
  const empty =
    !waiting && loaded.every((section) => section.items.every((item) => item.type !== "ebook"));

  return (
    <div className="grid gap-8 px-4 py-6 sm:px-6 lg:px-10">
      <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">
        {t("web.books.app.home.title")}
      </h1>
      {waiting ? (
        <HomeSkeleton />
      ) : empty ? (
        <p className="text-muted-foreground">{t("web.books.app.home.empty")}</p>
      ) : (
        loaded.map((section) => (
          <SectionShelf key={section.id} section={section} libraryId={libraryId} />
        ))
      )}
    </div>
  );
}
