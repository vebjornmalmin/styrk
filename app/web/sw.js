// Styrk service worker. Pushes arrive empty; the text is read from the API so
// nothing personal travels through the browser's push service.

const shell = "styrk-shell-__BUILD__";
const files = ["/", "/app.js", "/app.css", "/work-sans.woff2", "/alfa-slab-one.woff2", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(shell).then((cache) => cache.addAll(files)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith("styrk-shell-") && key !== shell) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin === self.location.origin && ["/app-suggestions.js", "/exercises.json"].includes(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(shell);
      const cached = await cache.match(event.request);
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response.ok && response.headers.get("content-type")?.match(/javascript|json/)) await cache.put(event.request, response.clone());
      return response;
    })());
    return;
  }
  if (event.request.method !== "GET" || url.origin !== self.location.origin || !files.includes(url.pathname)) return;
  event.respondWith(fetch(event.request).catch(async () => {
    const cached = await caches.match(url.pathname, { cacheName: shell });
    return cached || Response.error();
  }));
});

self.addEventListener("push", (event) => {
  event.waitUntil(
    (async () => {
      let title = "Styrk";
      let body = "Du har et nytt varsel.";
      let link = "/";
      try {
        const res = await fetch("/api/notifications/latest", { credentials: "include" });
        if (res.ok) {
          const data = await res.json();
          if (data.latest) {
            title = data.latest.title;
            body = data.latest.body || "";
            link = "/" + (data.latest.link || "");
          }
          for (const client of await self.clients.matchAll({ type: "window" })) {
            client.postMessage({ type: "unread", count: data.unread });
          }
          if (self.navigator.setAppBadge) self.navigator.setAppBadge(data.unread || 0).catch(() => {});
        }
      } catch (e) {
        // Logged out or offline: show the generic text.
      }
      await self.registration.showNotification(title, {
        body,
        icon: "/icon-192.png",
        badge: "/icon-192.png",
        tag: "styrk",
        renotify: true,
        data: { link },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const link = (event.notification.data && event.notification.data.link) || "/";
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of windows) {
        if ("focus" in w) {
          await w.navigate(link).catch(() => {});
          return w.focus();
        }
      }
      return self.clients.openWindow(link);
    })(),
  );
});
