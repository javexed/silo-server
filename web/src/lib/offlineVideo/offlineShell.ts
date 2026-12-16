// Keeps the web app's own files on this device once something is downloaded,
// so the Downloaded screen opens with no connection: public/sw.js keeps the
// page and the scripts it is told about (see docs/architecture/web-offline-downloads.md).

const WORKER = "/sw.js";
const HOME = "/";

/** Whether the app can start with no connection: a service worker needs a secure page. */
export function offlineShellAvailable(): boolean {
  return typeof window !== "undefined" && window.isSecureContext && "serviceWorker" in navigator;
}

/** The app's files this page has loaded: its scripts, styles, fonts and icons. */
function loadedFiles(): string[] {
  const urls = new Set<string>([HOME]);
  const add = (raw: string | null | undefined) => {
    if (!raw) return;
    try {
      const url = new URL(raw, location.href);
      if (url.origin === location.origin) urls.add(url.pathname);
    } catch {
      // not a URL
    }
  };
  for (const entry of performance.getEntriesByType("resource")) add(entry.name);
  for (const el of document.querySelectorAll<HTMLScriptElement>("script[src]")) add(el.src);
  for (const el of document.querySelectorAll<HTMLLinkElement>("link[href]")) add(el.href);
  return [...urls].filter(
    (path) =>
      path === HOME ||
      path.startsWith("/assets/") ||
      path === "/site.webmanifest" ||
      /\.(woff2?|ttf|otf)$/.test(path),
  );
}

/** The screens used offline; loading them puts their scripts in the list above. */
function loadOfflineScreens(): Promise<unknown> {
  return Promise.all([
    import("@/pages/downloaded/OfflineApp"),
    import("@/pages/downloaded/Downloaded"),
    import("@/pages/downloaded/DownloadedPlayer"),
  ]);
}

/** How long to wait for a new worker to start before telling it what to keep. */
const READY_WAIT_MS = 10_000;

/**
 * The registration's own running worker. Not navigator.serviceWorker.ready:
 * on a Silo Books page that is the Books worker (scope /read/), which would
 * take this list for its own.
 */
async function activeWorker(
  registration: ServiceWorkerRegistration,
): Promise<ServiceWorker | null> {
  if (registration.active) return registration.active;
  const starting = registration.installing ?? registration.waiting;
  if (!starting) return null;
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(registration.active), READY_WAIT_MS);
    starting.addEventListener("statechange", () => {
      if (starting.state !== "activated") return;
      window.clearTimeout(timer);
      resolve(registration.active ?? starting);
    });
  });
}

/** `start` turns keeping on; without it the worker only refreshes what it already keeps. */
async function keepLoadedFiles(registration: ServiceWorkerRegistration, start: boolean) {
  await loadOfflineScreens().catch(() => undefined);
  const worker = await activeWorker(registration);
  worker?.postMessage({ type: "keep", start, urls: loadedFiles() });
}

/** Starts keeping the app's files (on the first download). */
export async function keepAppOffline(): Promise<void> {
  if (!offlineShellAvailable()) return;
  const registration = await navigator.serviceWorker.register(WORKER);
  await keepLoadedFiles(registration, true);
}

/**
 * At each start of the app, when it keeps its files already: hand the worker
 * what this version loaded, so a new release is kept too.
 */
export async function refreshAppOffline(): Promise<void> {
  if (!offlineShellAvailable()) return;
  const registration = await navigator.serviceWorker.getRegistration(HOME);
  // getRegistration matches by scope; only the app's own worker (scope /) counts.
  if (!registration || new URL(registration.scope).pathname !== HOME) return;
  await keepLoadedFiles(registration, false);
}

/**
 * The browser lists only 250 loaded files unless asked for more, and the app
 * loads more than that (artwork) before the first download: called at start-up
 * so the scripts the offline screens need are still in the list then.
 */
export function listLoadedFilesEarly() {
  performance.setResourceTimingBufferSize?.(5000);
}
