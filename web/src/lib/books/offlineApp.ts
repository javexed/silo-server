// Keeps Silo Books' own files on this device, so that downloaded books open
// with no connection: registers public/books-sw.js for /read/ and tells it
// which files the app has loaded.

import { BOOKS_APP_HOME } from "./app";

const WORKER = "/books-sw.js";

/**
 * Whether the app can start with no connection here: it needs a service
 * worker, which browsers only allow on a secure page (HTTPS or localhost).
 */
export function offlineAppAvailable(): boolean {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    "serviceWorker" in navigator &&
    typeof indexedDB !== "undefined"
  );
}

/** The app's files this page has loaded: its scripts, styles, fonts and icons. */
function loadedFiles(): string[] {
  const urls = new Set<string>([BOOKS_APP_HOME]);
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
      path === BOOKS_APP_HOME ||
      path.startsWith("/assets/") ||
      path.startsWith("/books-app-") ||
      path === "/books.webmanifest" ||
      /\.(woff2?|ttf|otf)$/.test(path),
  );
}

/** How long to wait for a new worker to start before telling it what to keep. */
const READY_WAIT_MS = 10_000;

async function keepLoadedFiles(registration: ServiceWorkerRegistration): Promise<void> {
  const timeout = new Promise<null>((resolve) =>
    window.setTimeout(() => resolve(null), READY_WAIT_MS),
  );
  const ready = await Promise.race([navigator.serviceWorker.ready.catch(() => null), timeout]);
  const worker = ready?.active ?? registration.active;
  worker?.postMessage({ type: "keep", urls: loadedFiles() });
}

/** Starts keeping the app's files (on the first download). */
export async function keepBooksAppOffline(): Promise<void> {
  if (!offlineAppAvailable()) return;
  // The resource list keeps 250 entries by default; the app loads more.
  performance.setResourceTimingBufferSize?.(2000);
  const registration = await navigator.serviceWorker.register(WORKER, { scope: BOOKS_APP_HOME });
  await keepLoadedFiles(registration);
}

/**
 * At each start of the app, when it keeps its files already: hand the worker
 * what this version loaded, so a new release is kept too.
 */
export async function refreshBooksAppOffline(): Promise<void> {
  if (!offlineAppAvailable()) return;
  const registration = await navigator.serviceWorker.getRegistration(BOOKS_APP_HOME);
  if (!registration) return;
  performance.setResourceTimingBufferSize?.(2000);
  await registration.update().catch(() => undefined);
  await keepLoadedFiles(registration);
}
