import { useInfiniteQuery } from "@tanstack/react-query";

import type { BrowseItem, QuerySort } from "@/api/types";
import { fetchCatalogPage } from "@/hooks/queries/catalog";
import type { BooksLibrarySort } from "@/lib/books/app";
import type { CatalogSearchState } from "@/pages/catalogSearchParams";
import { joinList } from "@/lib/appLocale";
import type { BookCardBook } from "./BookParts";

const PAGE_SIZE = 60;

/** The order each of the library's sorts reads in. */
const SORT_ORDER: Record<BooksLibrarySort, QuerySort["order"]> = {
  title: "asc",
  author: "asc",
  added_at: "desc",
  progress: "desc",
};

/** The authors of a book as one line, or undefined when it has none. */
function authorLine(authors: readonly string[] | undefined): string | undefined {
  if (!authors || authors.length === 0) return undefined;
  return joinList(authors);
}

/** A catalog card as a book. */
export function bookOfCard(item: BrowseItem): BookCardBook {
  return {
    content_id: item.content_id,
    title: item.title,
    subtitle: authorLine(item.authors),
    poster_url: item.poster_url,
    poster_thumbhash: item.poster_thumbhash,
    progress: item.sort_metrics?.progress_ratio,
    played: item.user_state?.played,
  };
}

/** Which books to read: a library's, those a search finds, or an author's. */
export interface BooksSelection {
  libraryId: number;
  sort: BooksLibrarySort;
  /** Titles matching this, best match first. */
  q?: string;
  /** The books this person is credited on, in `sort`'s order. */
  personId?: string;
}

/**
 * The ebooks of a library, a page at a time: all of them in `sort`'s order,
 * those `q` finds, best match first, or those of the person `personId`.
 */
export function useBooks({ libraryId, sort, q = "", personId }: BooksSelection) {
  const search = q.trim();
  const state: CatalogSearchState = {
    source: personId ? "person" : "query",
    person_id: personId,
    library_id: libraryId,
    q: search || undefined,
    explicit_sort: !search,
    query_definition: {
      library_ids: [libraryId],
      media_scope: "ebook",
      match: "all",
      groups: [],
      sort: search
        ? { field: "relevance", order: "desc" }
        : { field: sort, order: SORT_ORDER[sort] },
    },
  };
  return useInfiniteQuery({
    queryKey: ["books-app", "books", libraryId, personId ?? "", search ? "search" : sort, search],
    queryFn: ({ pageParam, signal }) =>
      fetchCatalogPage(state, PAGE_SIZE, 0, { signal }, false, undefined, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => (page.has_more ? page.next_cursor : undefined),
    enabled: libraryId > 0,
    staleTime: 60 * 1000,
  });
}
