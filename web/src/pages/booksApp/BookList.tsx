import { useCallback } from "react";

import { loadErrorDescription } from "@/components/loadErrorDescription";
import PageUnavailable from "@/components/PageUnavailable";
import { Skeleton } from "@/components/ui/skeleton";
import { useIntersectionObserver } from "@/hooks/useIntersectionObserver";
import { useT } from "@/i18n";
import { BookCard, BookGrid } from "./BookParts";
import { bookOfCard, type useBooks } from "./booksQueries";

/** The books a query found, in a grid that reads the next page as it is scrolled to. */
export default function BookList({
  query,
  libraryId,
  label,
  empty,
}: {
  query: ReturnType<typeof useBooks>;
  libraryId: number;
  label: string;
  /** What to say when there are none. */
  empty: string;
}) {
  const t = useT();
  const {
    data,
    error,
    isError,
    isPending,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    refetch,
  } = query;
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [fetchNextPage, hasNextPage, isFetchingNextPage]);
  const sentinelRef = useIntersectionObserver({ onIntersect: loadMore, enabled: !!hasNextPage });

  if (isError && !data) {
    return (
      <PageUnavailable
        title={t("web.books.app.library.loadFailed")}
        description={loadErrorDescription(error)}
        onRetry={() => void refetch()}
        retrying={query.isFetching}
      />
    );
  }
  if (isPending) {
    return (
      <div className="books-app-grid" aria-hidden="true">
        {Array.from({ length: 12 }, (_, index) => (
          <Skeleton key={index} className="aspect-2/3 rounded-lg" />
        ))}
      </div>
    );
  }
  const books = data?.pages.flatMap((page) => page.items) ?? [];
  if (books.length === 0) return <p className="text-muted-foreground py-8">{empty}</p>;
  return (
    <>
      <BookGrid label={label}>
        {books.map((item) => (
          <li key={item.content_id}>
            <BookCard book={bookOfCard(item)} libraryId={libraryId} />
          </li>
        ))}
      </BookGrid>
      {hasNextPage && <div ref={sentinelRef} className="h-px" />}
    </>
  );
}
