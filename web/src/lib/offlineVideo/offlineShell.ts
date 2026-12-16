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

async function keepLoadedFiles(registration: ServiceWorkerRegistration): Promise<void> {
  await loadOfflineScreens().catch(() => undefined);
  const timeout = new Promise<null>((resolve) =>
    window.setTimeout(() => resolve(null), READY_WAIT_MS),
  );
  const ready = await Promise.race([navigator.serviceWorker.ready.catch(() => null), timeout]);
  const worker = ready?.active ?? registration.active;
  worker?.postMessage({ type: "keep", urls: loadedFiles() });
}

/** Starts keeping the app's files (on the first download). */
export async function keepAppOffline(): Promise<void> {
  if (!offlineShellAvailable()) return;
  // The resource list keeps 250 entries by default; the app loads more.
  performance.setResourceTimingBufferSize?.(2000);
  const registration = await navigator.serviceWorker.register(WORKER);
  await keepLoadedFiles(registration);
}

/**
 * At each start of the app, when it keeps its files already: hand the worker
 * what this version loaded, so a new release is kept too.
 */
export async function refreshAppOffline(): Promise<void> {
  if (!offlineShellAvailable()) return;
  const registration = await navigator.serviceWorker.getRegistration(HOME);
  if (!registration) return;
  performance.setResourceTimingBufferSize?.(2000);
  await keepLoadedFiles(registration);
}
