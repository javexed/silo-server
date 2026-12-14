import { useId } from "react";
import { useQueries } from "@tanstack/react-query";
import { BookOpen } from "lucide-react";
import { Link } from "react-router";

import type { ResolvedSection, SectionItem } from "@/api/types";
import { loadErrorDescription } from "@/components/loadErrorDescription";
import MediaCardArtwork from "@/components/MediaCardArtwork";
import PageUnavailable from "@/components/PageUnavailable";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { sectionKeys } from "@/hooks/queries/keys";
import { fetchLibrarySectionItems, useLibraryLayout } from "@/hooks/queries/sections";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useT } from "@/i18n";
import { formatLocale } from "@/lib/appLocale";
import { booksAppHref, booksBookHref, booksReadHref } from "@/lib/books/app";
import { useSectionTitle } from "@/lib/sectionTitle";
import { BOOK_SHELF_CARD_CLASS, BookCard, BookShelf, type BookCardBook } from "./BookParts";
import { useBookLinkState } from "./bookSheet";
import { BooksAccountButton } from "./BooksAccount";
import BooksPage from "./BooksPage";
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

/** The books of a row; the first book of Continue Reading is the page's Reading Now card instead. */
function shelfBooks(section: ResolvedSection): SectionItem[] {
  const books = section.items.filter((item) => item.type === "ebook");
  return section.section_type === "continue_watching" ? books.slice(1) : books;
}

function SectionShelf({ section, libraryId }: { section: ResolvedSection; libraryId: number }) {
  const sectionTitle = useSectionTitle();
  const t = useT();
  const books = shelfBooks(section);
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

/**
 * The book the profile is reading, large at the top of the page, with how
 * far it has got and the button that opens it where it stopped, as Apple
 * Books' Reading Now has it.
 */
function ReadingNow({
  item,
  title,
  libraryId,
}: {
  item: SectionItem;
  title: string;
  libraryId: number;
}) {
  const t = useT();
  const headingId = useId();
  const sheetState = useBookLinkState();
  const book = bookOf(item);
  const read = book.progress ?? 0;
  const percent = new Intl.NumberFormat(formatLocale(), { style: "percent" }).format(read);
  return (
    <section aria-labelledby={headingId} className="px-4 sm:px-6 lg:px-10">
      <div className="books-hero">
        <Link
          to={booksBookHref(item.content_id, libraryId)}
          state={sheetState}
          className="books-cover w-28 shrink-0 sm:w-32"
          tabIndex={-1}
          aria-hidden="true"
        >
          <MediaCardArtwork
            src={item.poster_url}
            alt=""
            mediaType="ebook"
            thumbhash={item.poster_thumbhash}
            scrim="none"
            priority
          />
        </Link>
        <div className="grid min-w-0 content-center gap-2">
          <p className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
            {title}
          </p>
          <h2 id={headingId} dir="auto" className="line-clamp-3 text-lg leading-snug font-bold">
            <Link to={booksBookHref(item.content_id, libraryId)} state={sheetState}>
              {item.title}
            </Link>
          </h2>
          <div
            className="bg-foreground/15 h-1 overflow-hidden rounded-full"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(read * 100)}
            aria-valuetext={percent}
          >
            <div className="bg-primary h-full rounded-full" style={{ width: `${read * 100}%` }} />
          </div>
          <Button asChild className="mt-1 min-h-11 justify-self-start rounded-full px-5">
            <Link to={booksReadHref(item.content_id, libraryId)}>
              <BookOpen aria-hidden="true" className="size-4" />
              {t("web.books.app.book.continue", { percent })}
            </Link>
          </Button>
        </div>
      </div>
    </section>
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
  const sectionTitle = useSectionTitle();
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

  const loaded = sections.flatMap((query) => (query.data ? [query.data.section] : []));
  const waiting = layout.isPending || (loaded.length === 0 && sections.some((q) => q.isPending));
  const empty =
    !waiting && loaded.every((section) => section.items.every((item) => item.type !== "ebook"));
  const continuing = loaded.find((section) => section.section_type === "continue_watching");
  const current = continuing?.items.find((item) => item.type === "ebook");

  return (
    <BooksPage title={t("web.books.app.home.title")} large trailing={<BooksAccountButton />}>
      {layout.isError && !layout.data ? (
        <div className="px-4 py-6 sm:px-6 lg:px-10">
          <PageUnavailable
            title={t("web.books.app.home.loadFailed")}
            description={loadErrorDescription(layout.error)}
            onRetry={() => void layout.refetch()}
            retrying={layout.isFetching}
          />
        </div>
      ) : waiting ? (
        <div className="px-4 py-4 sm:px-6 lg:px-10">
          <HomeSkeleton />
        </div>
      ) : empty ? (
        <p className="text-muted-foreground px-4 py-4 sm:px-6 lg:px-10">
          {t("web.books.app.home.empty")}
        </p>
      ) : (
        <div className="grid gap-9 pt-3 pb-8">
          {continuing && current && (
            <ReadingNow item={current} title={sectionTitle(continuing)} libraryId={libraryId} />
          )}
          {loaded.map((section) => (
            <SectionShelf key={section.id} section={section} libraryId={libraryId} />
          ))}
        </div>
      )}
    </BooksPage>
  );
}
