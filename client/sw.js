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
      // Pages of the previous version may still need files that they load on first use.
      const old = (await caches.keys()).filter((key) => key.startsWith("fleet-") && key !== cacheName);
      for (const key of old.slice(0, -1)) await caches.delete(key);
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
      // The names of assets change with their content, so any version of the cache will do.
      const kept =
        (await cache.match(req)) || (url.pathname.startsWith("/assets/") && (await caches.match(req)));
      return kept || fetch(req);
    })(),
  );
});
