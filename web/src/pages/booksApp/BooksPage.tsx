import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, X } from "lucide-react";
import { useNavigate } from "react-router";

import { useT } from "@/i18n";
import { BOOKS_APP_HOME } from "@/lib/books/app";
import { hasEarlierEntry } from "@/lib/navigationHistory";
import { cn } from "@/lib/utils";
import { useBookSheet } from "./bookSheet";

/**
 * A page of Silo Books as an iOS screen: a bar along the top that turns
 * translucent once the page scrolls under it, with a small title that takes
 * over once the page's own title has scrolled away: a large title on the
 * tabs' first pages, the page's own heading on a page opened from another,
 * which has a way back.
 */
export default function BooksPage({
  title,
  large = false,
  back,
  trailing,
  accessory,
  children,
  className,
}: {
  title: string;
  /** A large title under the bar, as the first page of a tab has. */
  large?: boolean;
  /** A way back, for a page opened from another: where to go when there is no page behind. */
  back?: string;
  /** Buttons at the end of the bar (and of the large title's row). */
  trailing?: ReactNode;
  /** Something under the large title that scrolls with it, e.g. a search field. */
  accessory?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const t = useT();
  const navigate = useNavigate();
  // In a book's sheet: closed with a button at the end of the bar, not left with a way back.
  const sheet = useBookSheet();
  const sheetScroller = sheet?.scroller ?? null;
  const inSheet = sheet !== null;
  const sentinelRef = useRef<HTMLDivElement>(null);
  // The page has scrolled under the bar; with a large title, the title has gone under it.
  const [under, setUnder] = useState(false);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => setUnder(entry ? !entry.isIntersecting : false),
      // The bar's height: the sentinel counts as gone once it is behind the bar.
      {
        root: sheetScroller,
        rootMargin: inSheet ? "-44px 0px 0px 0px" : "-56px 0px 0px 0px",
        threshold: 0,
      },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [inSheet, sheetScroller]);

  const goBack = () => {
    if (hasEarlierEntry()) void navigate(-1);
    else void navigate(back ?? BOOKS_APP_HOME, { replace: true });
  };

  return (
    <div className={cn("books-page", className)}>
      <div className={cn("books-nav", under && "is-under")}>
        <div className="books-nav-row">
          <div className="books-nav-side">
            {back !== undefined && !sheet && (
              <button
                type="button"
                onClick={goBack}
                className="books-nav-back"
                aria-label={t("web.books.app.reader.back")}
              >
                <ChevronLeft aria-hidden="true" className="size-7 rtl:rotate-180" />
              </button>
            )}
          </div>
          {/* The page's heading is its h1; this is its echo, once the page's own title has scrolled under the bar. */}
          <p dir="auto" aria-hidden="true" className={cn("books-nav-title", !under && "opacity-0")}>
            {title}
          </p>
          <div className="books-nav-side justify-end">
            {!large && trailing}
            {sheet && (
              <button
                type="button"
                onClick={sheet.close}
                className="books-nav-close"
                aria-label={t("web.ui.close")}
              >
                <X aria-hidden="true" className="size-4" />
              </button>
            )}
          </div>
        </div>
      </div>
      {large ? (
        <>
          <div className="books-large-title">
            <h1 dir="auto">{title}</h1>
            {/* A wide window has these in its header. */}
            {trailing && <div className="lg:hidden">{trailing}</div>}
          </div>
          <div ref={sentinelRef} aria-hidden="true" className="h-px" />
          {accessory && <div className="px-4 pb-2 sm:px-6 lg:px-10">{accessory}</div>}
        </>
      ) : (
        <>
          <h1 className="sr-only">{title}</h1>
          <div ref={sentinelRef} aria-hidden="true" className="h-px" />
        </>
      )}
      {children}
    </div>
  );
}
