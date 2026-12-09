import { useId, type ReactNode } from "react";
import { Check } from "lucide-react";

import MediaCardArtwork from "@/components/MediaCardArtwork";
import ViewTransitionLink from "@/components/ViewTransitionLink";
import WatchProgressBar from "@/components/WatchProgressBar";
import { useT } from "@/i18n";
import { booksBookHref } from "@/lib/books/app";
import { cn } from "@/lib/utils";

/** What a book's card shows. */
export interface BookCardBook {
  content_id: string;
  title: string;
  /** The line under the title: its authors, or nothing. */
  subtitle?: string;
  poster_url?: string | null;
  poster_thumbhash?: string | null;
  /** How far the profile has read, 0 to 1, while it reads it. */
  progress?: number;
  /** The profile has finished it. */
  played?: boolean;
}

/** A book as a card: its cover, its title and its authors, leading to its page. */
export function BookCard({
  book,
  libraryId,
  className,
}: {
  book: BookCardBook;
  libraryId?: number;
  className?: string;
}) {
  const t = useT();
  const reading = !book.played && book.progress !== undefined && book.progress > 0;
  return (
    <ViewTransitionLink
      to={booksBookHref(book.content_id, libraryId)}
      className={cn("group/book grid min-w-0 content-start gap-0.5 rounded-lg", className)}
    >
      <span className="relative overflow-hidden rounded-lg transition-transform duration-(--duration-fast) group-hover/book:scale-[1.02]">
        <MediaCardArtwork
          src={book.poster_url}
          alt=""
          mediaType="ebook"
          thumbhash={book.poster_thumbhash}
          scrim="none"
        >
          {reading && <WatchProgressBar percent={book.progress! * 100} className="bottom-2.5" />}
          {book.played && (
            <span
              role="img"
              aria-label={t("web.books.app.finished")}
              className="bg-primary text-primary-foreground absolute end-2 top-2 z-10 flex size-6 items-center justify-center rounded-full shadow"
            >
              <Check aria-hidden="true" className="size-3.5" />
            </span>
          )}
        </MediaCardArtwork>
      </span>
      <span
        dir="auto"
        className="mt-2 line-clamp-2 text-sm leading-snug font-semibold tracking-tight"
      >
        {book.title}
      </span>
      {book.subtitle && (
        <span dir="auto" className="text-muted-foreground truncate text-xs">
          {book.subtitle}
        </span>
      )}
    </ViewTransitionLink>
  );
}

/** A titled row of books that scrolls sideways. `children` are its `<li>` items. */
export function BookShelf({
  title,
  action,
  children,
}: {
  title: string;
  /** A link at the end of the heading, e.g. to the whole list. */
  action?: { label: string; to: string };
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="grid min-w-0 gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={headingId} className="font-display text-xl font-bold tracking-tight">
          {title}
        </h2>
        {action && (
          <ViewTransitionLink
            to={action.to}
            className="text-muted-foreground hover:text-foreground -my-3 flex min-h-11 shrink-0 items-center text-sm font-semibold"
          >
            {action.label}
          </ViewTransitionLink>
        )}
      </div>
      {/* The negative margin and matching padding let a card's focus ring and
          hover growth show at the row's edges. */}
      <ul className="-mx-1 flex list-none gap-4 overflow-x-auto px-1 pt-1 pb-3 [scrollbar-width:thin] sm:gap-5">
        {children}
      </ul>
    </section>
  );
}

/** The width of one card of a shelf. */
export const BOOK_SHELF_CARD_CLASS = "w-32 shrink-0 sm:w-36 lg:w-40";

/** Books in a grid that fills the width. `children` are its `<li>` items. */
export function BookGrid({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <ul aria-label={label} className="books-app-grid list-none">
      {children}
    </ul>
  );
}
