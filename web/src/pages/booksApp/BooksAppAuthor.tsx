import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router";

import { getPerson } from "@/api/v2/people";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useT } from "@/i18n";
import BookList from "./BookList";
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
    <div className="grid gap-5 px-4 py-6 sm:px-6 lg:px-10">
      <h1 dir="auto" className="font-display min-h-9 text-2xl font-bold tracking-tight sm:text-3xl">
        {name}
      </h1>
      <BookList
        query={books}
        libraryId={libraryId}
        label={name}
        empty={t("web.books.app.library.empty")}
      />
    </div>
  );
}
