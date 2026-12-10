import { useEffect, useMemo } from "react";
import { BookOpen, Trash2, WifiOff } from "lucide-react";
import { Link } from "react-router";

import { useT } from "@/i18n";
import { formatLocale } from "@/lib/appLocale";
import { booksAppHref, booksReadHref } from "@/lib/books/app";
import type { DownloadedBookSummary } from "@/lib/books/offlineStore";
import BooksPage from "../BooksPage";
import { removeDownload, useDownloadedBooks } from "./downloads";

function Cover({ book }: { book: DownloadedBookSummary }) {
  const url = useMemo(() => (book.cover ? URL.createObjectURL(book.cover) : null), [book.cover]);
  useEffect(() => () => (url ? URL.revokeObjectURL(url) : undefined), [url]);
  return (
    <span className="books-cover w-12 shrink-0">
      {url ? (
        <img src={url} alt="" className="aspect-[2/3] w-full object-cover" />
      ) : (
        <span className="bg-muted flex aspect-[2/3] w-full items-center justify-center">
          <BookOpen aria-hidden="true" className="text-muted-foreground size-5" />
        </span>
      )}
    </span>
  );
}

/**
 * The books downloaded to this device, newest first: a tap reads one, with or
 * without a connection. Offline this is the whole app.
 */
export default function BooksDownloads({ offline = false }: { offline?: boolean }) {
  const t = useT();
  const books = useDownloadedBooks();
  const size = new Intl.NumberFormat(formatLocale(), {
    style: "unit",
    unit: "megabyte",
    maximumFractionDigits: 1,
  });
  return (
    <BooksPage
      title={t("web.books.app.offline.downloaded")}
      large={offline}
      back={offline ? undefined : booksAppHref("library")}
      trailing={
        offline ? (
          <span className="text-muted-foreground flex items-center gap-1.5 text-sm">
            <WifiOff aria-hidden="true" className="size-4" />
            {t("web.books.app.offline.offline")}
          </span>
        ) : undefined
      }
    >
      <div className="px-4 pb-8 sm:px-6 lg:px-10">
        {books && books.length === 0 && (
          <p className="text-muted-foreground py-10 text-center text-sm">
            {t("web.books.app.offline.none")}
          </p>
        )}
        <ul className="grid list-none">
          {books?.map((book) => (
            <li key={book.key} className="border-border flex items-center gap-3 border-b py-3">
              <Link
                to={booksReadHref(book.contentId)}
                className="flex min-w-0 flex-1 items-center gap-3"
              >
                <Cover book={book} />
                <span className="grid min-w-0 gap-0.5">
                  <span dir="auto" className="line-clamp-2 text-[0.9375rem] font-medium">
                    {book.title}
                  </span>
                  {book.authors.length > 0 && (
                    <span dir="auto" className="text-muted-foreground truncate text-sm">
                      {book.authors.join(", ")}
                    </span>
                  )}
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {size.format(book.size / 1_000_000)}
                  </span>
                </span>
              </Link>
              <button
                type="button"
                onClick={() => void removeDownload(book.contentId)}
                aria-label={t("web.books.app.offline.removeBook", { title: book.title })}
                className="text-muted-foreground hover:text-foreground flex size-11 shrink-0 items-center justify-center rounded-full"
              >
                <Trash2 aria-hidden="true" className="size-5" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </BooksPage>
  );
}
