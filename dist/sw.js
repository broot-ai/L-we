/* ProSafe Service Worker
 * - cacht NUR die öffentliche App-Hülle (HTML/JS/CSS/Icons), NIE /api/ (keine privaten Daten im Cache)
 * - Offline-Seite, wenn der Server nicht erreichbar ist
 * - Push ohne Inhalt: Text wird mit Sitzung von /api/push/pending geholt
 */
const VERSION = "mxzu4z6s";
const CACHE = "prosafe-shell-" + VERSION;
const SHELL = ["/offline.html", "/manifest.webmanifest", "/icons/icon-192.png", "/assets/main-sq31b1m8.js", "/assets/main-r51fthvh.css"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("prosafe-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || e.request.method !== "GET") return;
  if (url.pathname.startsWith("/api/")) return;                       // niemals cachen
  if (e.request.mode === "navigate") {
    e.respondWith(fetch(e.request).catch(() => caches.match("/offline.html")));
    return;
  }
  if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icons/")) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)));
  }
});

const fmt = (ms) => new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }).format(ms);
const isReminder = (k) => k === "reminder" || (k || "").startsWith("reminder-");

async function show(n) {
  const opts = {
    body: n.body, icon: "/icons/icon-192.png", badge: "/icons/badge-96.png",
    tag: n.kind === "escalation" ? "prosafe-esc-" + n.id : "prosafe-due",   // Erinnerungen ersetzen sich gegenseitig
    renotify: true, requireInteraction: isReminder(n.kind) || n.kind === "escalation",
    vibrate: isReminder(n.kind) ? [500, 200, 500, 200, 500] : [200],
    data: { kind: n.kind },
  };
  // Android/Chrome: Bestätigen direkt aus der Benachrichtigung, ohne die App zu öffnen.
  if (isReminder(n.kind)) opts.actions = [{ action: "checkin", title: "✓ Ich bin in Ordnung" }, { action: "open", title: "App öffnen" }];
  await self.registration.showNotification(n.title, opts);
}

self.addEventListener("push", (e) => {
  e.waitUntil((async () => {
    let list = null;
    try {
      const r = await fetch("/api/push/pending", { credentials: "include", cache: "no-store" });
      if (r.ok) list = (await r.json()).notifications || [];
    } catch (_) {}
    if (list === null) list = [{ id: "x", kind: "reminder", title: "Lion Security: Meldung fällig?", body: "Bitte App öffnen und Status prüfen." }];
    // Browser verlangen bei Push eine sichtbare Benachrichtigung – auch wenn sie schon erledigt ist.
    if (!list.length) list = [{ id: "ok", kind: "info", title: "Lion Security", body: "Keine offene Meldung." }];
    for (const n of list) await show(n);
    if (list.some((n) => isReminder(n.kind)) && self.navigator.setAppBadge) self.navigator.setAppBadge(1).catch(() => {});
  })());
});

async function checkinFromNotification() {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  let res, data = {};
  try {
    res = await fetch("/api/shift/checkin", { method: "POST", credentials: "include", headers: { "x-prosafe": "1", "content-type": "application/json" }, body: JSON.stringify({ request_id: id }) });
    data = await res.json().catch(() => ({}));
  } catch (_) {
    return self.registration.showNotification("✗ Nicht übermittelt", { body: "Offline · Bestätigung nicht übermittelt. Bitte App öffnen.", tag: "prosafe-due", renotify: true, requireInteraction: true, icon: "/icons/icon-192.png", actions: [{ action: "checkin", title: "Erneut senden" }], data: { kind: "reminder" } });
  }
  if (res.ok) {
    if (self.navigator.clearAppBadge) self.navigator.clearAppBadge().catch(() => {});
    const late = data.checkin && data.checkin.overdue_ms > 60000 ? ` · ${Math.floor(data.checkin.overdue_ms / 60000)} min verspätet` : "";
    await self.registration.showNotification("✓ Bestätigt " + fmt(data.checkin.checked_at), { body: `Nächste Meldung um ${fmt(data.shift.next_due_at)} Uhr${late}.`, tag: "prosafe-due", silent: true, icon: "/icons/icon-192.png", data: { kind: "ok" } });
    const cs = await self.clients.matchAll({ type: "window" });
    cs.forEach((c) => c.postMessage({ type: "checked-in" }));
    return;
  }
  const msg = data.message || "Bestätigung fehlgeschlagen.";
  return self.registration.showNotification("Lion Security", { body: msg + " Bitte App öffnen.", tag: "prosafe-due", icon: "/icons/icon-192.png", data: { kind: "info" } });
}

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  if (e.action === "checkin") { e.waitUntil(checkinFromNotification()); return; }
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => {
    for (const c of cs) if ("focus" in c) return c.focus();
    return self.clients.openWindow("/");
  }));
});
