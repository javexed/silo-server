import { useSyncExternalStore } from "react";
import { useSearchParams } from "react-router";

import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useT, type MessageKey } from "@/i18n";
import { BOOKS_LIBRARY_SORTS, isBooksLibrarySort, type BooksLibrarySort } from "@/lib/books/app";
import { storage } from "@/utils/storage";
import BookList from "./BookList";
import { BooksAccountButton } from "./BooksAccount";
import BooksPage from "./BooksPage";
import { useBooks } from "./booksQueries";
import { useBooksAppLibraryId } from "./booksLibraryChoice";

const SORT_LABELS: Record<BooksLibrarySort, MessageKey> = {
  title: "web.books.app.library.sort.title",
  author: "web.books.app.library.sort.author",
  added_at: "web.books.app.library.sort.added",
  progress: "web.books.app.library.sort.progress",
};

const sortListeners = new Set<() => void>();

/** The order last chosen in this browser; title order until one is. */
function useSavedSort(): BooksLibrarySort {
  const saved = useSyncExternalStore(
    (listener) => {
      sortListeners.add(listener);
      return () => sortListeners.delete(listener);
    },
    () => storage.get(storage.KEYS.BOOKS_APP_LIBRARY_SORT),
  );
  return isBooksLibrarySort(saved) ? saved : "title";
}

function saveSort(sort: BooksLibrarySort) {
  storage.set(storage.KEYS.BOOKS_APP_LIBRARY_SORT, sort);
  for (const listener of sortListeners) listener();
}

/** Every book of the library, in the order chosen. */
export default function BooksAppLibrary() {
  const t = useT();
  useDocumentTitle(t("web.books.app.nav.library"));
  const libraryId = useBooksAppLibraryId();
  const [searchParams, setSearchParams] = useSearchParams();
  const saved = useSavedSort();
  const asked = searchParams.get("sort");
  const sort = isBooksLibrarySort(asked) ? asked : saved;
  const query = useBooks({ libraryId, sort });

  const choose = (next: BooksLibrarySort) => {
    saveSort(next);
    setSearchParams(
      (params) => {
        params.delete("sort");
        return params;
      },
      { replace: true },
    );
  };

  return (
    <BooksPage title={t("web.books.app.nav.library")} large trailing={<BooksAccountButton />}>
      <div className="grid gap-4 px-4 pt-1 pb-8 sm:px-6 lg:px-10">
        <div
          role="radiogroup"
          aria-label={t("web.books.app.library.sortBy")}
          className="books-segments"
        >
          {BOOKS_LIBRARY_SORTS.map((entry) => (
            <button
              key={entry}
              type="button"
              role="radio"
              aria-checked={entry === sort}
              onClick={() => choose(entry)}
              className="books-segment"
            >
              {t(SORT_LABELS[entry])}
            </button>
          ))}
        </div>
        <BookList
          query={query}
          libraryId={libraryId}
          label={t("web.books.app.nav.library")}
          empty={t("web.books.app.library.empty")}
        />
      </div>
    </BooksPage>
  );
}
