import { createContext, useContext } from "react";
import { useLocation, type Location } from "react-router";

/**
 * A book's page opened from a shelf rises as a sheet over it, as in Apple
 * Books. The link carries the page it was followed from; the app keeps that
 * page up under the sheet. A book's page reached any other way (a link from
 * elsewhere, the reader's way back) is a page of its own.
 */
export type BookSheetState = {
  /** The page under the sheet. */
  booksSheetOver: Location;
  /** The page under the sheet keeps its scroll (useScrollRestoration). */
  preserveScroll: true;
};

/** The page a book's sheet is over, if this location is one. */
export function bookSheetOver(location: Location): Location | null {
  const over = (location.state as Partial<BookSheetState> | null)?.booksSheetOver;
  return over && typeof over.pathname === "string" ? over : null;
}

/**
 * The state a link to a book's page carries from here: over this page, or,
 * from a sheet, over the page the sheet is over (the sheet shows the other
 * book).
 */
export function useBookLinkState(): BookSheetState {
  const location = useLocation();
  return { booksSheetOver: bookSheetOver(location) ?? location, preserveScroll: true };
}

/** Inside a book's sheet: how to close it, and the element its page scrolls in. */
export const BookSheetContext = createContext<{
  close: () => void;
  scroller: HTMLElement | null;
} | null>(null);

export function useBookSheet() {
  return useContext(BookSheetContext);
}
