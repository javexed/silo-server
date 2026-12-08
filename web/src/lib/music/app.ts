/**
 * Silo Music: the music-only app. It has a path of its own, which no page of
 * the full site is under, so that a web app manifest scoped to it installs
 * the app by itself. (The full site's music pages are under /music, /item and
 * /library; an app there would share its scope with them.)
 */
export const MUSIC_APP_PATH = "/listen";

/** The app's manifest, and the full site's, which index.html links. */
export const MUSIC_APP_MANIFEST = "/music.webmanifest";
const SITE_MANIFEST = "/site.webmanifest";
const MUSIC_APP_TOUCH_ICON = "/music-app-icon-192.png";

/** The manifest the page links now. */
export function linkedManifest(): string {
  return (
    document.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.getAttribute("href") ?? ""
  );
}

/**
 * Links the app's manifest in place of the site's, or the site's again. A
 * browser installs what the page links, so the page links the app's while the
 * app is up: from the first script on a page loaded at the app's path, before
 * the browser looks, and for as long as the app's shell is mounted.
 */
export function linkMusicAppManifest(app: boolean): void {
  document
    .querySelector<HTMLLinkElement>('link[rel="manifest"]')
    ?.setAttribute("href", app ? MUSIC_APP_MANIFEST : SITE_MANIFEST);
  // iOS names a home-screen app from this before the manifest. The server puts
  // it in the app's pages (internal/server/frontend.go); the full site has none.
  const appTitle = document.querySelector<HTMLMetaElement>(
    'meta[name="apple-mobile-web-app-title"]',
  );
  if (app && !appTitle) {
    const meta = document.createElement("meta");
    meta.name = "apple-mobile-web-app-title";
    meta.content = "Silo Music";
    document.head.append(meta);
  } else if (!app) appTitle?.remove();
  // iOS takes a home-screen icon from this link before the manifest's icons.
  const touchIcon = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
  if (!touchIcon) return;
  if (app) {
    touchIcon.dataset.siteHref ??= touchIcon.getAttribute("href") ?? "";
    touchIcon.setAttribute("href", MUSIC_APP_TOUCH_ICON);
  } else if (touchIcon.dataset.siteHref !== undefined) {
    touchIcon.setAttribute("href", touchIcon.dataset.siteHref);
    delete touchIcon.dataset.siteHref;
  }
}

/** The tabs of the app's library, in the order they are offered. */
export const MUSIC_LIBRARY_TABS = [
  "playlists",
  "albums",
  "artists",
  "songs",
  "liked",
  "singles",
] as const;
export type MusicLibraryTab = (typeof MUSIC_LIBRARY_TABS)[number];

/** The app's television frame: the same music for a screen across the room. */
export const MUSIC_TV_PATH = `${MUSIC_APP_PATH}/tv`;

export function isMusicTvPath(pathname: string): boolean {
  return pathname === MUSIC_TV_PATH || pathname.startsWith(`${MUSIC_TV_PATH}/`);
}

/** A screen of the television frame: `path` is relative to it, "" for now playing. */
export function musicTvHref(path = ""): string {
  return path ? `${MUSIC_TV_PATH}/${path}` : MUSIC_TV_PATH;
}

export function isMusicAppPath(pathname: string): boolean {
  return pathname === MUSIC_APP_PATH || pathname.startsWith(`${MUSIC_APP_PATH}/`);
}

/** A page of the app: `path` is relative to it, "" for its home. */
export function musicAppHref(path = ""): string {
  return path ? `${MUSIC_APP_PATH}/${path}` : MUSIC_APP_PATH;
}

/** A tab of the app's library. */
export function musicAppLibraryHref(tab: MusicLibraryTab): string {
  return `${musicAppHref("library")}?tab=${tab}`;
}

function withSearch(path: string, search: URLSearchParams): string {
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

/**
 * The app's page for a link the music components build for the full site: an
 * album, an artist, a playlist, Liked songs, or a music library's pages. The
 * pages a music page goes back to (Home, Collections, Favorites) become the
 * app's home and library. Any other link is left as it is.
 */
export function toMusicAppHref(href: string): string {
  if (!href.startsWith("/") || isMusicAppPath(href.split(/[?#]/)[0]!)) return href;
  const [pathAndSearch = "", hash = ""] = href.split("#");
  const [pathname = "", query = ""] = pathAndSearch.split("?");
  const search = new URLSearchParams(query);
  const suffix = hash ? `#${hash}` : "";
  const segments = pathname.split("/").filter(Boolean);

  if (pathname === "/") return musicAppHref();
  if (pathname === "/collections") return musicAppLibraryHref("playlists");
  if (pathname === "/catalog" && search.get("source") === "favorites") {
    return musicAppLibraryHref("liked");
  }
  if (pathname === "/music/liked") return musicAppHref("liked") + suffix;
  if (segments.length === 3 && segments[0] === "music") {
    if (segments[1] === "artists" || segments[1] === "playlists") {
      return withSearch(musicAppHref(`${segments[1]}/${segments[2]}`), search) + suffix;
    }
  }
  if (segments.length === 2 && segments[0] === "item") {
    return withSearch(musicAppHref(`albums/${segments[1]}`), search) + suffix;
  }
  if (segments.length === 2 && segments[0] === "library") {
    if (search.get("tab") !== "library") return musicAppHref();
    return musicAppLibraryHref(search.get("type") === "artists" ? "artists" : "albums");
  }
  return href;
}

/** Marks the app's search boxes, so that `/` can find the one that shows. */
export const MUSIC_APP_SEARCH_ATTRIBUTE = "data-music-app-search";

/** The search box that is on screen, if any: the header's, or the Search page's on a phone. */
export function visibleMusicAppSearchBox(): HTMLInputElement | null {
  const boxes = document.querySelectorAll<HTMLInputElement>(`[${MUSIC_APP_SEARCH_ATTRIBUTE}]`);
  return Array.from(boxes).find((box) => box.offsetParent !== null) ?? null;
}
