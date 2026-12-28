// Passo Service Worker: an offline page and notifications.
// It never keeps the app's own HTML: a stored page points at the files of one build, and
// after a release it would open a blank or outdated app. Without network a navigation
// gets `offline.html`, which needs nothing else.
// Bump the name whenever one of STATIC_ASSETS changes: activating deletes the old cache.
// (v1 also cached Next's page data, v2-v3 the home page; both are gone with their caches.)
const CACHE_NAME = "passo-pwa-v4";
const OFFLINE_URL = "/offline.html";
const STATIC_ASSETS = [
  OFFLINE_URL,
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    })
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  // Only handle GET requests and skip API or WebSocket requests
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);

  // Let API requests pass directly to network (handled by TanStack Query offline cache)
  if (url.pathname.startsWith("/api") || url.port === "8000") {
    return;
  }

  // Next's client-side navigations and prefetches (the page data behind every tab
  // switch) must always come from the server that built the running app. Never touch
  // them: a cached copy from another build makes Next fall back to a full page reload.
  if (url.searchParams.has("_rsc") || event.request.headers.get("RSC") === "1") {
    return;
  }

  // Pages always come from the server; without it, the offline page.
  if (event.request.mode === "navigate") {
    event.respondWith(fetch(event.request).catch(() => caches.match(OFFLINE_URL)));
    return;
  }

  // Cache-first only for files that can never change under the same URL: Next's
  // content-hashed build output, and the icons. Everything else goes to the network.
  const immutable =
    url.origin === self.location.origin &&
    (url.pathname.startsWith("/_next/static/") || STATIC_ASSETS.includes(url.pathname));
  if (!immutable) return;

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) {
        return cachedResponse;
      }
      return fetch(event.request).then((networkResponse) => {
        if (
          !networkResponse ||
          networkResponse.status !== 200 ||
          networkResponse.type !== "basic"
        ) {
          return networkResponse;
        }
        const responseToCache = networkResponse.clone();
        caches.open(CACHE_NAME).then((cache) => {
          cache.put(event.request, responseToCache);
        });
        return networkResponse;
      });
    })
  );
});

// Web Push (see training_plan/notifications.py): the payload is {title, body, url, tag}.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  // Always show something: browsers revoke subscriptions that receive silent pushes.
  event.waitUntil(
    self.registration.showNotification(data.title || "Passo", {
      body: data.body || "",
      tag: data.tag,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url: data.url },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // Only screens of this app.
  let target = new URL("/", self.location.origin);
  try {
    const wanted = new URL(event.notification.data?.url || "/", self.location.origin);
    if (wanted.origin === self.location.origin) target = wanted;
  } catch {
    // keep the home screen
  }
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) {
        try {
          await client.focus();
          if (client.url !== target.href) await client.navigate(target.href);
          return;
        } catch {
          // not ours to drive (uncontrolled): try the next one
        }
      }
      await self.clients.openWindow(target.href);
    })()
  );
});
