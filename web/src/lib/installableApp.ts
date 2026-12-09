/**
 * The apps a browser can install beside the full site: Silo Music and Silo
 * Books. Each has a path of its own and a manifest scoped to it, and the page
 * links that manifest, and the app's home-screen icon and name, in place of
 * the site's while the app is up. The server does the same in the HTML of the
 * app's pages (internal/server/frontend.go), because Safari on iOS reads them
 * before any script runs.
 */
export interface InstallableApp {
  /** The manifest the page links while the app is up. */
  manifest: string;
  /** The icon iOS puts on the home screen, which it takes before the manifest's. */
  touchIcon: string;
  /** The name iOS gives the home-screen app, which it takes before the manifest's. */
  title: string;
}

export const SITE_MANIFEST = "/site.webmanifest";

/** The manifest the page links now. */
export function linkedManifest(): string {
  return (
    document.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.getAttribute("href") ?? ""
  );
}

/**
 * Links `app`'s manifest, icon and name in place of the site's, or the site's
 * again when `app` is null. A browser installs what the page links, so the
 * page links the app's from the first script on a page loaded at the app's
 * path, before the browser looks, and for as long as the app's shell is
 * mounted.
 */
export function linkAppManifest(app: InstallableApp | null): void {
  document
    .querySelector<HTMLLinkElement>('link[rel="manifest"]')
    ?.setAttribute("href", app ? app.manifest : SITE_MANIFEST);
  const appTitle = document.querySelector<HTMLMetaElement>(
    'meta[name="apple-mobile-web-app-title"]',
  );
  if (app) {
    if (appTitle) appTitle.content = app.title;
    else {
      const meta = document.createElement("meta");
      meta.name = "apple-mobile-web-app-title";
      meta.content = app.title;
      document.head.append(meta);
    }
  } else appTitle?.remove();
  const touchIcon = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
  if (!touchIcon) return;
  if (app) {
    touchIcon.dataset.siteHref ??= touchIcon.getAttribute("href") ?? "";
    touchIcon.setAttribute("href", app.touchIcon);
  } else if (touchIcon.dataset.siteHref !== undefined) {
    touchIcon.setAttribute("href", touchIcon.dataset.siteHref);
    delete touchIcon.dataset.siteHref;
  }
}
