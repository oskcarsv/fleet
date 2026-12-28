// Vite prepends the cache name and hashed asset list at build time.
self.addEventListener("install", (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName);
      await cache.addAll(
        [
          "/",
          "/theme.js",
          "/fleet.svg",
          "/manifest.webmanifest",
          "/apple-touch-icon.png",
          "/fleet-192.png",
          "/fleet-512.png",
          ...list,
        ].map((url) => new Request(url, { cache: "reload" })),
      );
      await self.skipWaiting();
    })(),
  ),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith("fleet-") && key !== cacheName) await caches.delete(key);
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener("fetch", (event) => {
  const req = event.request,
    url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || /^\/(api|ws)(\/|$)/.test(url.pathname))
    return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(cacheName);
      if (req.mode === "navigate") {
        try {
          const res = await fetch(req, { cache: "no-cache" });
          if (res.ok) return res;
        } catch {}
        return (await cache.match("/")) || Response.error();
      }
      return (await cache.match(req)) || fetch(req);
    })(),
  );
});
