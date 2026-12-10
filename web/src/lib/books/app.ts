/**
 * Silo Books: the ebook-only app, an optional overlay on the full site. Its
 * pages are under /read/, with the slash: a web app manifest's scope matches
 * by prefix, and the full site's reader is at /reader/, which a scope of /read
 * would take in.
 */
export const BOOKS_APP_PATH = "/read";

/** The app's home, the start of its scope. */
export const BOOKS_APP_HOME = `${BOOKS_APP_PATH}/`;

/** The app's manifest, and the full site's, which index.html links. */
export const BOOKS_APP_MANIFEST = "/books.webmanifest";
const SITE_MANIFEST = "/site.webmanifest";
const BOOKS_APP_TOUCH_ICON = "/books-app-icon-192.png";
const BOOKS_APP_TITLE = "Silo Books";

/**
 * Links the app's manifest, home-screen icon and name in place of the site's,
 * or the site's again. The server writes the app's into the HTML of its pages
 * (internal/server/frontend.go), because Safari on iOS reads them before any
 * script runs; this keeps them right when the app is reached from the site,
 * or left for it, without a page load.
 */
export function linkBooksAppManifest(app: boolean): void {
  document
    .querySelector<HTMLLinkElement>('link[rel="manifest"]')
    ?.setAttribute("href", app ? BOOKS_APP_MANIFEST : SITE_MANIFEST);
  const appTitle = document.querySelector<HTMLMetaElement>(
    'meta[name="apple-mobile-web-app-title"]',
  );
  if (app) {
    if (appTitle) appTitle.content = BOOKS_APP_TITLE;
    else {
      const meta = document.createElement("meta");
      meta.name = "apple-mobile-web-app-title";
      meta.content = BOOKS_APP_TITLE;
      document.head.append(meta);
    }
  } else appTitle?.remove();
  const touchIcon = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
  if (!touchIcon) return;
  if (app) {
    touchIcon.dataset.siteHref ??= touchIcon.getAttribute("href") ?? "";
    touchIcon.setAttribute("href", BOOKS_APP_TOUCH_ICON);
  } else if (touchIcon.dataset.siteHref !== undefined) {
    touchIcon.setAttribute("href", touchIcon.dataset.siteHref);
    delete touchIcon.dataset.siteHref;
  }
}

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
