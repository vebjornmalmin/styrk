// Styrk service worker. Pushes arrive empty; the text is read from the API so
// nothing personal travels through the browser's push service.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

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
