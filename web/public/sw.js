/**
 * Silo service worker: displays Web Push notifications and routes clicks.
 * Payloads arrive end-to-end encrypted (RFC 8291); by the time the push
 * event fires the browser has decrypted them for us.
 *
 * Once a title is downloaded for offline viewing, it also keeps the app's own
 * files, so the Downloaded screen opens with no connection (see
 * docs/architecture/web-offline-downloads.md). Until then nothing is kept and
 * every request goes to the network as before. The API is never cached; the
 * downloads themselves live in the origin private file system.
 *
 * - Pages: the network first, the kept page when offline.
 * - /assets/*: hashed, never change; kept the first time they are fetched.
 * - The page tells it which files it loaded ({type: "keep", urls}).
 */

const SHELL = "silo-shell-v1";
const ASSETS = "silo-assets-v1";
const STATIC = "silo-static-v1";
const CURRENT = [SHELL, ASSETS, STATIC];
const SHELL_KEY = "/";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter(
            (name) =>
              (name.startsWith("silo-shell-") ||
                name.startsWith("silo-assets-") ||
                name.startsWith("silo-static-")) &&
              !CURRENT.includes(name),
          )
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

/** Whether the app's files are being kept (something was downloaded). */
function keeping() {
  return caches.has(SHELL);
}

function isStatic(pathname) {
  return pathname === "/site.webmanifest" || /\.(woff2?|ttf|otf)$/.test(pathname);
}

async function keepShell(response) {
  if (response.ok && (response.headers.get("Content-Type") || "").includes("text/html")) {
    const cache = await caches.open(SHELL);
    await cache.put(SHELL_KEY, response);
  }
}

/** How long a page may take before the kept one is used. */
const PAGE_WAIT_MS = 4000;

async function page(request) {
  if (!(await keeping())) return fetch(request);
  const keptPage = () => caches.match(SHELL_KEY, { cacheName: SHELL });
  const network = fetch(request);
  // A server that is down but still connects can leave a page hanging, or
  // answer with an error page: the kept page opens the downloads instead.
  const slow = new Promise((resolve) => setTimeout(() => resolve("slow"), PAGE_WAIT_MS));
  try {
    const first = await Promise.race([network, slow]);
    if (first === "slow") {
      const kept = await keptPage();
      if (kept) return kept;
    }
    const response = await network;
    if (response.ok) {
      void keepShell(response.clone());
      return response;
    }
    if (response.status >= 500) return (await keptPage()) || response;
    return response;
  } catch (error) {
    const kept = await keptPage();
    if (kept) return kept;
    throw error;
  }
}

async function kept(request, cacheName) {
  if (!(await keeping())) return fetch(request);
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) void cache.put(request, response.clone());
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    if (!url.pathname.startsWith("/api/")) event.respondWith(page(request));
    return;
  }
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(kept(request, ASSETS));
  } else if (isStatic(url.pathname)) {
    event.respondWith(kept(request, STATIC));
  }
});

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type !== "keep" || !Array.isArray(data.urls)) return;
  event.waitUntil(
    (async () => {
      // Only a first download starts keeping; other pages (Silo Books on a
      // device without its own worker yet) only refresh what is kept.
      if (data.start !== true && !(await keeping())) return;
      await fetch(SHELL_KEY, { credentials: "same-origin" })
        .then(keepShell)
        .catch(() => {});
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
            : undefined;
        if (!target || (await target.match(url.pathname))) continue;
        try {
          const response = await fetch(url.pathname, { credentials: "same-origin" });
          if (response.ok) await target.put(url.pathname, response);
        } catch {
          // Offline or gone: kept the next time it loads.
        }
      }
    })(),
  );
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = data.title || "Silo";
  const options = {
    body: data.body || "",
    icon: data.icon || "/web-app-icon-192.png",
    badge: "/web-app-icon-192.png",
    tag: data.tag || undefined,
    data: { url: data.url || "/notifications" },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // Notifications navigate same-origin only: payload data is server-built,
  // but a notification surface must never become an open redirect.
  const rawUrl = (event.notification.data && event.notification.data.url) || "/notifications";
  let url = "/notifications";
  try {
    const parsed = new URL(rawUrl, self.location.origin);
    if (parsed.origin === self.location.origin) {
      url = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
  } catch {
    // keep the safe default
  }
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ("focus" in client) {
          if ("navigate" in client) {
            client.navigate(url);
          }
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
