import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router";

import { getPerson } from "@/api/v2/people";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useT } from "@/i18n";
import { booksAppHref } from "@/lib/books/app";
import BookList from "./BookList";
import BooksPage from "./BooksPage";
import { useBooks } from "./booksQueries";
import { useBooksAppLibraryId } from "./booksLibraryChoice";

/** An author's page in the app: their name and the books of the library they wrote. */
export default function BooksAppAuthor() {
  const t = useT();
  const { id = "" } = useParams<{ id: string }>();
  const libraryId = useBooksAppLibraryId();
  const person = useQuery({
    queryKey: ["books-app", "person", id],
    queryFn: ({ signal }) => getPerson(id, { signal, prefetch: true }),
    enabled: id !== "",
    staleTime: 10 * 60 * 1000,
  });
  const name = person.data?.name ?? "";
  useDocumentTitle(name || t("web.books.app.name"));
  const books = useBooks({ libraryId, sort: "title", personId: id });

  return (
    <BooksPage title={name} back={booksAppHref("search")}>
      <div className="grid gap-4 px-4 pt-1 pb-8 sm:px-6 lg:px-10">
        <p
          dir="auto"
          aria-hidden="true"
          className="min-h-9 text-[1.75rem] font-bold tracking-tight"
        >
          {name}
        </p>
        <BookList
          query={books}
          libraryId={libraryId}
          label={name}
          empty={t("web.books.app.library.empty")}
        />
      </div>
    </BooksPage>
  );
}
