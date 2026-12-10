import { lazy, Suspense } from "react";
import { BookOpen } from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router";

import type { AudiobookRelatedItem } from "@/api/types";
import { loadErrorDescription } from "@/components/loadErrorDescription";
import MediaCardArtwork from "@/components/MediaCardArtwork";
import PageUnavailable from "@/components/PageUnavailable";
import { parseOptionalLibraryId } from "@/components/sidebarItemNavigation";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useCatalogItemDetail } from "@/hooks/queries/catalogRead";
import { useEbookReaderProgress } from "@/hooks/queries/ebookReaderProgress";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useT } from "@/i18n";
import { formatLocale } from "@/lib/appLocale";
import { booksAppHref, booksAuthorHref, booksReadHref } from "@/lib/books/app";
import { BOOK_SHELF_CARD_CLASS, BookCard, BookShelf } from "./BookParts";
import BooksPage from "./BooksPage";
import { useBooksAppLibraryId } from "./booksLibraryChoice";

// Loaded apart, so that opening a book's page does not wait for the reader's engine.
const DownloadButton = lazy(() => import("./offline/DownloadButton"));

function RelatedShelf({
  title,
  books,
  libraryId,
}: {
  title: string;
  books: readonly AudiobookRelatedItem[] | undefined;
  libraryId: number;
}) {
  if (!books || books.length === 0) return null;
  return (
    <BookShelf title={title}>
      {books.map((book) => (
        <li key={book.content_id} className={BOOK_SHELF_CARD_CLASS}>
          <BookCard
            book={{
              content_id: book.content_id,
              title: book.title,
              poster_url: book.poster_url,
              poster_thumbhash: book.poster_thumbhash,
              progress: book.progress_ratio,
              played: book.played,
            }}
            libraryId={libraryId}
          />
        </li>
      ))}
    </BookShelf>
  );
}

function BookSkeleton() {
  return (
    <div className="grid gap-6 sm:grid-cols-[12rem_minmax(0,1fr)]" aria-hidden="true">
      <Skeleton className="aspect-2/3 w-40 rounded-lg sm:w-48" />
      <div className="grid content-start gap-3">
        <Skeleton className="h-8 w-3/4" />
        <Skeleton className="h-5 w-1/3" />
        <Skeleton className="h-11 w-44" />
        <Skeleton className="h-24 w-full" />
      </div>
    </div>
  );
}

/**
 * A book's page in the app: its cover, title, authors and series, the button
 * that opens it where the profile stopped, its description, and the other
 * books of its series and by its authors.
 */
export default function BooksAppBook() {
  const t = useT();
  const { id = "" } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const appLibraryId = useBooksAppLibraryId();
  const libraryId = parseOptionalLibraryId(searchParams.get("libraryId")) ?? appLibraryId;
  const detail = useCatalogItemDetail(id, libraryId || undefined);
  const progress = useEbookReaderProgress(id);
  const item = detail.data;
  useDocumentTitle(item?.title ?? t("web.books.app.name"));

  const back = booksAppHref("library");
  if (detail.isError && !item) {
    return (
      <BooksPage title={t("web.books.app.name")} back={back}>
        <div className="px-4 py-6 sm:px-6 lg:px-10">
          <PageUnavailable
            title={t("web.books.app.book.loadFailed")}
            description={loadErrorDescription(detail.error)}
            onRetry={() => void detail.refetch()}
            retrying={detail.isFetching}
          />
        </div>
      </BooksPage>
    );
  }
  if (!item) {
    return (
      <BooksPage title={t("web.books.app.name")} back={back}>
        <div className="px-4 py-6 sm:px-6 lg:px-10">
          <BookSkeleton />
        </div>
      </BooksPage>
    );
  }

  const ebook = item.ebook;
  const authors = ebook?.authors.map((author) => author.name) ?? [];
  const series = ebook?.series;
  const seriesIndex = series?.entries.find((entry) => entry.content_id === id)?.series_index;
  const read = progress.data?.progress;
  const played = item.user_state?.played === true;
  const started = !played && read !== undefined && read > 0;
  const percent = started
    ? new Intl.NumberFormat(formatLocale(), { style: "percent" }).format(read)
    : "";
  const facts = [
    item.year ? String(item.year) : "",
    ebook?.publisher ?? "",
    item.genres.slice(0, 3).join(" · "),
  ].filter(Boolean);
  const readable = (item.versions?.length ?? 0) > 0;
  const otherSeriesBooks = series?.entries.filter((entry) => entry.content_id !== id);

  return (
    <BooksPage title={item.title} back={back}>
      <div className="grid gap-10 pt-2 pb-8">
        <div className="books-book-head px-4 sm:px-6 lg:px-10">
          <div className="books-cover books-book-cover">
            <MediaCardArtwork
              src={item.poster_url}
              alt=""
              mediaType="ebook"
              thumbhash={item.poster_thumbhash}
              scrim="none"
              priority
            />
          </div>
          <div className="books-book-info grid min-w-0 content-start gap-2">
            <p
              dir="auto"
              aria-hidden="true"
              className="text-2xl leading-tight font-bold tracking-tight sm:text-3xl"
            >
              {item.title}
            </p>
            {ebook && ebook.authors.length > 0 && (
              <p className="books-book-authors flex flex-wrap gap-x-3 text-[1.0625rem]">
                {ebook.authors.map((author) =>
                  author.person_id ? (
                    <Link
                      key={author.person_id}
                      to={booksAuthorHref(author.person_id)}
                      dir="auto"
                      className="text-primary"
                    >
                      {author.name}
                    </Link>
                  ) : (
                    <span key={author.name} dir="auto">
                      {author.name}
                    </span>
                  ),
                )}
              </p>
            )}
            {series?.name && (
              <p dir="auto" className="text-muted-foreground text-sm">
                {seriesIndex !== undefined
                  ? t("web.books.app.book.seriesNumber", {
                      series: series.name,
                      number: String(seriesIndex),
                    })
                  : series.name}
              </p>
            )}
            {readable ? (
              <Button
                asChild
                size="lg"
                className="books-book-action mt-3 min-h-12 rounded-full text-base"
              >
                <Link to={booksReadHref(id, libraryId || undefined)}>
                  <BookOpen aria-hidden="true" className="size-5" />
                  {played
                    ? t("web.books.app.book.readAgain")
                    : started
                      ? t("web.books.app.book.continue", { percent })
                      : t("web.books.app.book.read")}
                </Link>
              </Button>
            ) : (
              <p className="text-muted-foreground pt-2 text-sm">{t("web.books.app.book.noFile")}</p>
            )}
            {readable && (
              <Suspense fallback={null}>
                <DownloadButton
                  book={{
                    contentId: id,
                    title: item.title,
                    authors,
                    posterUrl: item.poster_url,
                  }}
                  versions={item.versions ?? []}
                />
              </Suspense>
            )}
          </div>
        </div>

        {(item.overview || facts.length > 0) && (
          <div className="grid max-w-3xl gap-3 px-4 sm:px-6 lg:px-10">
            {item.overview && (
              <p
                dir="auto"
                className="text-foreground/90 text-[0.9375rem] leading-relaxed whitespace-pre-line"
              >
                {item.overview}
              </p>
            )}
            {facts.length > 0 && (
              <p dir="auto" className="text-muted-foreground text-sm">
                {facts.join(" · ")}
              </p>
            )}
          </div>
        )}

        <RelatedShelf
          title={
            series?.name
              ? t("web.books.app.book.inSeries", { series: series.name })
              : t("web.books.app.book.inSeriesUnnamed")
          }
          books={otherSeriesBooks}
          libraryId={libraryId}
        />
        <RelatedShelf
          title={
            authors.length > 0
              ? t("web.books.app.book.moreBy", { author: authors[0]! })
              : t("web.books.app.book.moreByUnnamed")
          }
          books={ebook?.related.also_by_author}
          libraryId={libraryId}
        />
        <RelatedShelf
          title={t("web.books.app.book.similar")}
          books={ebook?.related.similar}
          libraryId={libraryId}
        />
      </div>
    </BooksPage>
  );
}
