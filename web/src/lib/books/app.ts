import type { InstallableApp } from "@/lib/installableApp";

/**
 * Silo Books: the ebook-only app. Its pages are under /read/, with the
 * slash: a web app manifest's scope matches by prefix, and the full site's
 * reader is at /reader/, which a scope of /read would take in.
 */
export const BOOKS_APP_PATH = "/read";

/** The app's home, the start of its scope. */
export const BOOKS_APP_HOME = `${BOOKS_APP_PATH}/`;

/** The app's manifest. */
export const BOOKS_APP_MANIFEST = "/books.webmanifest";

/** What the page links while the app is up (see linkAppManifest). */
export const BOOKS_APP: InstallableApp = {
  manifest: BOOKS_APP_MANIFEST,
  touchIcon: "/books-app-icon-192.png",
  title: "Silo Books",
};

export function isBooksAppPath(pathname: string): boolean {
  return pathname === BOOKS_APP_PATH || pathname.startsWith(BOOKS_APP_HOME);
}

/** A page of the app: `path` is relative to its home, "" for the home. */
export function booksAppHref(path = ""): string {
  return `${BOOKS_APP_HOME}${path}`;
}

function withLibrary(href: string, libraryId: number | undefined, extra?: Record<string, string>) {
  const search = new URLSearchParams(extra);
  if (libraryId) search.set("libraryId", String(libraryId));
  const query = search.toString();
  return query ? `${href}?${query}` : href;
}

/** A book's page in the app. */
export function booksBookHref(contentId: string, libraryId?: number): string {
  return withLibrary(booksAppHref(`books/${encodeURIComponent(contentId)}`), libraryId);
}

/** An author's page in the app: the books they are credited on. */
export function booksAuthorHref(personId: string): string {
  return booksAppHref(`authors/${encodeURIComponent(personId)}`);
}

/**
 * The reader for a book, inside the app: the full site's reader, which comes
 * back to the book's page in the app when closed.
 */
export function booksReadHref(contentId: string, libraryId?: number): string {
  return withLibrary(booksAppHref(`books/${encodeURIComponent(contentId)}/read`), libraryId, {
    backTo: booksBookHref(contentId, libraryId),
  });
}

/** The orders the library can be put in. */
export const BOOKS_LIBRARY_SORTS = ["title", "author", "added_at", "progress"] as const;
export type BooksLibrarySort = (typeof BOOKS_LIBRARY_SORTS)[number];

export function isBooksLibrarySort(value: string | null): value is BooksLibrarySort {
  return (BOOKS_LIBRARY_SORTS as readonly string[]).includes(value ?? "");
}
