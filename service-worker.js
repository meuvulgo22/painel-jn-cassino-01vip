
const CACHE_NAME = "nexora-shell-v1";

const APP_FILES = [
  "/",
  "/index.html",
  "/style.css",
  "/main.js",
  "/manifest.json"
];

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);

    try {
      await cache.addAll(APP_FILES);
    } catch (error) {
      console.warn("NEXORA: alguns arquivos não entraram no cache.", error);
    }

    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();

    await Promise.all(
      keys
        .filter(key =>
          (key.startsWith("jn01vip-") || key.startsWith("nexora-")) &&
          key !== CACHE_NAME
        )
        .map(key => caches.delete(key))
    );

    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const req = event.request;
  const url = new URL(req.url);

  if (
    req.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/")
  ) {
    return;
  }

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then(response => {
          if (response.ok) {
            const copy = response.clone();

            caches.open(CACHE_NAME).then(cache => {
              cache.put("/index.html", copy);
            });
          }

          return response;
        })
        .catch(() => caches.match("/index.html"))
    );

    return;
  }

  event.respondWith(
    fetch(req)
      .then(response => {
        if (response.ok) {
          const copy = response.clone();

          caches.open(CACHE_NAME).then(cache => {
            cache.put(req, copy);
          });
        }

        return response;
      })
      .catch(() => caches.match(req))
  );
});
