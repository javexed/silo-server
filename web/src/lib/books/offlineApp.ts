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

/**
 * The registration's own running worker. Not navigator.serviceWorker.ready,
 * which can be the app's main worker (scope /) and would take the list for
 * its own.
 */
async function activeWorker(registration: ServiceWorkerRegistration): Promise<ServiceWorker | null> {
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

async function keepLoadedFiles(registration: ServiceWorkerRegistration): Promise<void> {
  const worker = await activeWorker(registration);
  worker?.postMessage({ type: "keep", urls: loadedFiles() });
}

/** Starts keeping the app's files (on the first download). */
export async function keepBooksAppOffline(): Promise<void> {
  if (!offlineAppAvailable()) return;
  // The resource list is lengthened at start-up (main.tsx).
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
  // getRegistration falls back to the app's main worker (scope /) when Books
  // has none: that one isn't Books' to refresh.
  if (!registration || new URL(registration.scope).pathname !== BOOKS_APP_HOME) return;
  await registration.update().catch(() => undefined);
  await keepLoadedFiles(registration);
}
