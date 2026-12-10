import { UserRound } from "lucide-react";
import { Link, useSearchParams } from "react-router";

import { usePersonSearch } from "@/hooks/queries/personSearch";
import { useDebounce } from "@/hooks/useDebounce";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useT } from "@/i18n";
import { booksAuthorHref } from "@/lib/books/app";
import BookList from "./BookList";
import { useBooks } from "./booksQueries";
import { useBooksAppLibraryId } from "./booksLibraryChoice";
import BooksAppSearchBox from "./BooksAppSearchBox";
import BooksPage from "./BooksPage";

/** How many authors a search shows. */
const AUTHOR_LIMIT = 8;

/** The app's search: the authors whose names, and the books whose titles, match what is typed. */
export default function BooksAppSearch() {
  const t = useT();
  const title = t("web.books.app.nav.search");
  useDocumentTitle(title);
  const libraryId = useBooksAppLibraryId();
  const [searchParams] = useSearchParams();
  const q = useDebounce((searchParams.get("q") ?? "").trim(), 250);
  const books = useBooks({ libraryId: q ? libraryId : 0, sort: "title", q });
  const authors = usePersonSearch(q, AUTHOR_LIMIT, q !== "", "ebook");
  const authorHits = authors.data ?? [];

  return (
    <BooksPage
      title={title}
      large
      // A wide window has the box in its header.
      accessory={<BooksAppSearchBox className="lg:hidden" />}
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 px-4 pt-2 pb-8 sm:px-6 lg:px-10">
        {q === "" ? (
          <p className="text-muted-foreground text-sm">{t("web.books.app.search.hint")}</p>
        ) : (
          <>
            {authorHits.length > 0 && (
              <section aria-label={t("web.books.app.search.authors")} className="grid gap-3">
                <h2 className="text-[1.375rem] font-bold tracking-tight">
                  {t("web.books.app.search.authors")}
                </h2>
                <ul className="flex list-none flex-wrap gap-2">
                  {authorHits.map((person) => (
                    <li key={person.id}>
                      <Link
                        to={booksAuthorHref(String(person.id))}
                        className="border-border hover:bg-accent flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-medium"
                      >
                        <UserRound aria-hidden="true" className="text-muted-foreground size-4" />
                        <span dir="auto">{person.name}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section aria-label={t("web.books.app.search.books")} className="grid gap-3">
              {authorHits.length > 0 && (
                <h2 className="text-[1.375rem] font-bold tracking-tight">
                  {t("web.books.app.search.books")}
                </h2>
              )}
              <BookList
                query={books}
                libraryId={libraryId}
                label={t("web.books.app.search.books")}
                empty={
                  authorHits.length > 0
                    ? t("web.books.app.search.noTitleMatch", { query: q })
                    : t("web.books.app.search.noMatch", { query: q })
                }
              />
            </section>
          </>
        )}
      </div>
    </BooksPage>
  );
}
