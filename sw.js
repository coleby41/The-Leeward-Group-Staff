self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("push", event => {
    let data = {};
    try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data && event.data.text() }; }
    const title = data.title || "The Leeward Group";
    const work = [
        self.registration.showNotification(title, {
            body: data.body || "",
            icon: "/assets/icons/icon-192.png",
            badge: "/assets/icons/icon-192.png",
            tag: data.tag || undefined,
            actions: Array.isArray(data.actions) ? data.actions.slice(0, 2) : undefined,
            data: { url: data.url || "/pages/notifications", eventId: data.eventId || null }
        })
    ];
    if (typeof data.badge === "number" && self.navigator && "setAppBadge" in self.navigator) {
        work.push((data.badge > 0 ? self.navigator.setAppBadge(data.badge) : self.navigator.clearAppBadge()).catch(() => {}));
    }
    event.waitUntil(Promise.all(work));
});

self.addEventListener("notificationclick", event => {
    event.notification.close();
    const info = event.notification.data || {};
    const rsvp = (event.action === "accepted" || event.action === "declined") && info.eventId
        ? `/pages/calendar.html?event=${encodeURIComponent(info.eventId)}&rsvp=${event.action}`
        : null;
    const target = new URL(rsvp || info.url || "/pages/notifications", self.location.origin);
    const url = self.location.origin + target.pathname + target.search + target.hash;
    event.waitUntil((async () => {
        const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        for (const w of windows) {
            if ("focus" in w) {
                await w.focus();
                if ("navigate" in w) { try { await w.navigate(url); } catch {  } }
                return;
            }
        }
        await self.clients.openWindow(url);
    })());
});
