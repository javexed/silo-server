/**
 * Silo Books' service worker, for the pages under /read/ only: it keeps the
 * app's own files so that books downloaded to this device open with no
 * connection. The books themselves are in IndexedDB (lib/books/offlineStore);
 * the API is never cached here.
 *
 * - Pages under /read/: the network first, the kept page when offline.
 * - /assets/*: hashed, never change; kept the first time they are fetched.
 * - The app's icons, manifest and fonts: kept, refreshed in the background.
 * The page tells it which assets it loaded before the worker took over
 * ({type: "keep", urls}), so those are kept too.
 */

const SHELL = "silo-books-shell-v1";
const ASSETS = "silo-books-assets-v1";
const STATIC = "silo-books-static-v1";
const CURRENT = [SHELL, ASSETS, STATIC];
const SHELL_KEY = "/read/";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith("silo-books-") && !CURRENT.includes(name))
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

function isStatic(pathname) {
  return (
    pathname === "/books.webmanifest" ||
    pathname.startsWith("/books-app-") ||
    pathname.startsWith("/fonts/") ||
    /\.(woff2?|ttf|otf)$/.test(pathname)
  );
}

async function keepShell(response) {
  if (response.ok && (response.headers.get("Content-Type") || "").includes("text/html")) {
    const cache = await caches.open(SHELL);
    await cache.put(SHELL_KEY, response);
  }
}

async function page(request) {
  try {
    const response = await fetch(request);
    void keepShell(response.clone());
    return response;
  } catch (error) {
    const kept = await caches.match(SHELL_KEY, { cacheName: SHELL });
    if (kept) return kept;
    throw error;
  }
}

async function asset(request) {
  const cache = await caches.open(ASSETS);
  const kept = await cache.match(request);
  if (kept) return kept;
  const response = await fetch(request);
  if (response.ok) void cache.put(request, response.clone());
  return response;
}

async function fresh(request) {
  const cache = await caches.open(STATIC);
  const kept = await cache.match(request);
  const update = fetch(request)
    .then((response) => {
      if (response.ok) void cache.put(request, response.clone());
      return response;
    })
    .catch(() => undefined);
  if (kept) return kept;
  const response = await update;
  if (response) return response;
  return Response.error();
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    if (url.pathname === "/read" || url.pathname.startsWith("/read/")) {
      event.respondWith(page(request));
    }
    return;
  }
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(asset(request));
  } else if (isStatic(url.pathname)) {
    event.respondWith(fresh(request));
  }
});

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type !== "keep" || !Array.isArray(data.urls)) return;
  event.waitUntil(
    (async () => {
      const assets = await caches.open(ASSETS);
      const statics = await caches.open(STATIC);
      for (const raw of data.urls.slice(0, 2000)) {
        let url;
        try {
          url = new URL(raw, self.location.origin);
        } catch {
          continue;
        }
        if (url.origin !== self.location.origin) continue;
        const target = url.pathname.startsWith("/assets/")
          ? assets
          : isStatic(url.pathname)
            ? statics
            : url.pathname === SHELL_KEY
              ? null
              : undefined;
        try {
          if (target === null) {
            await keepShell(await fetch(SHELL_KEY, { credentials: "same-origin" }));
          } else if (target && !(await target.match(url.pathname))) {
            const response = await fetch(url.pathname, { credentials: "same-origin" });
            if (response.ok) await target.put(url.pathname, response);
          }
        } catch {
          // Offline or gone: kept the next time it loads.
        }
      }
    })(),
  );
});
