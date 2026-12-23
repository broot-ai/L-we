/* ProSafe Service Worker
 * - cacht NUR die öffentliche App-Hülle (HTML/JS/CSS/Icons), NIE /api/ (keine privaten Daten im Cache)
 * - Offline-Seite, wenn der Server nicht erreichbar ist
 * - Push ohne Inhalt: Text wird mit Sitzung von /api/push/pending geholt
 */
const VERSION = "my077nji";
const CACHE = "prosafe-shell-" + VERSION;
const SHELL = ["/offline.html", "/manifest.webmanifest", "/icons/icon-192.png", "/icons/badge-96.png", "/favicon.ico", "/assets/main-s6f1x2xm.js", "/assets/main-fazbe30s.css"];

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

// Sprache des Kontos (kommt mit /api/push/pending, wird für Bestätigungen aus der Benachrichtigung gemerkt)
const TXT = {
  de: { ok: "✓ Ich bin in Ordnung", open: "App öffnen", dueT: "Lion Security: Meldung fällig?", dueB: "Bitte App öffnen und Status prüfen.", none: "Keine offene Meldung.", failT: "✗ Nicht übermittelt", failB: "Offline · Bestätigung nicht übermittelt. Bitte App öffnen.", retry: "Erneut senden", conf: "✓ Bestätigt", next: (t) => `Nächste Meldung um ${t} Uhr`, late: (m) => ` · ${m} min verspätet`, err: "Bestätigung fehlgeschlagen.", openApp: " Bitte App öffnen." },
  ru: { ok: "✓ Я в порядке", open: "Открыть", dueT: "Lion Security: пора отметиться?", dueB: "Откройте приложение и проверьте статус.", none: "Нет открытых отметок.", failT: "✗ Не отправлено", failB: "Офлайн · подтверждение не отправлено. Откройте приложение.", retry: "Отправить снова", conf: "✓ Подтверждено", next: (t) => `Следующая отметка в ${t}`, late: (m) => ` · опоздание ${m} мин`, err: "Подтверждение не удалось.", openApp: " Откройте приложение." },
  en: { ok: "✓ I'm OK", open: "Open app", dueT: "Lion Security: check-in due?", dueB: "Please open the app and check your status.", none: "No open check-in.", failT: "✗ Not sent", failB: "Offline · confirmation not sent. Please open the app.", retry: "Send again", conf: "✓ Confirmed", next: (t) => `Next check-in at ${t}`, late: (m) => ` · ${m} min late`, err: "Confirmation failed.", openApp: " Please open the app." },
};
let LANG = null;
async function getLang() {
  if (LANG) return LANG;
  try { const r = await caches.match("/__ls_lang"); if (r) LANG = await r.text(); } catch (_) {}
  return LANG || "de";
}
async function setLang(l) { if (!TXT[l]) return; LANG = l; try { const c = await caches.open("ls-prefs"); await c.put("/__ls_lang", new Response(l)); } catch (_) {} }
const L = async () => TXT[await getLang()] || TXT.de;
const fmt = (ms) => new Intl.DateTimeFormat(LANG === "ru" ? "ru-RU" : LANG === "en" ? "en-GB" : "de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }).format(ms);
const isReminder = (k) => k === "reminder" || (k || "").startsWith("reminder-");

async function show(n) {
  const x = await L();
  const opts = {
    body: n.body, icon: "/icons/icon-192.png", badge: "/icons/badge-96.png",
    tag: n.kind === "escalation" ? "prosafe-esc-" + n.id : "prosafe-due",   // Erinnerungen ersetzen sich gegenseitig
    // silent:false + renotify: every reminder rings again with the system notification sound (even when it replaces the previous one)
    renotify: true, silent: false, requireInteraction: isReminder(n.kind) || n.kind === "escalation",
    vibrate: isReminder(n.kind) ? [500, 200, 500, 200, 500] : [200],
    data: { kind: n.kind },
  };
  // Android/Chrome: Bestätigen direkt aus der Benachrichtigung, ohne die App zu öffnen.
  if (isReminder(n.kind)) opts.actions = [{ action: "checkin", title: x.ok }, { action: "open", title: x.open }];
  await self.registration.showNotification(n.title, opts);
}

self.addEventListener("push", (e) => {
  e.waitUntil((async () => {
    let list = null;
    try {
      const r = await fetch("/api/push/pending", { credentials: "include", cache: "no-store" });
      if (r.ok) { const j = await r.json(); list = j.notifications || []; if (j.lang) await setLang(j.lang); }
    } catch (_) {}
    const x = await L();
    if (list === null) list = [{ id: "x", kind: "reminder", title: x.dueT, body: x.dueB }];
    // Browser verlangen bei Push eine sichtbare Benachrichtigung – auch wenn sie schon erledigt ist.
    if (!list.length) list = [{ id: "ok", kind: "info", title: "Lion Security", body: x.none }];
    for (const n of list) await show(n);
    if (list.some((n) => isReminder(n.kind)) && self.navigator.setAppBadge) self.navigator.setAppBadge(1).catch(() => {});
  })());
});

async function checkinFromNotification() {
  const x = await L();
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  let res, data = {};
  try {
    res = await fetch("/api/shift/checkin", { method: "POST", credentials: "include", headers: { "x-prosafe": "1", "content-type": "application/json" }, body: JSON.stringify({ request_id: id }) });
    data = await res.json().catch(() => ({}));
  } catch (_) {
    return self.registration.showNotification(x.failT, { body: x.failB, tag: "prosafe-due", renotify: true, silent: false, requireInteraction: true, icon: "/icons/icon-192.png", badge: "/icons/badge-96.png", actions: [{ action: "checkin", title: x.retry }], data: { kind: "reminder" } });
  }
  if (res.ok) {
    if (self.navigator.clearAppBadge) self.navigator.clearAppBadge().catch(() => {});
    const late = data.checkin && data.checkin.overdue_ms > 60000 ? x.late(Math.floor(data.checkin.overdue_ms / 60000)) : "";
    await self.registration.showNotification(x.conf + " " + fmt(data.checkin.checked_at), { body: `${x.next(fmt(data.shift.next_due_at))}${late}.`, tag: "prosafe-due", silent: true, icon: "/icons/icon-192.png", badge: "/icons/badge-96.png", data: { kind: "ok" } });
    const cs = await self.clients.matchAll({ type: "window" });
    cs.forEach((c) => c.postMessage({ type: "checked-in" }));
    return;
  }
  const msg = data.message || x.err;
  return self.registration.showNotification("Lion Security", { body: msg + x.openApp, tag: "prosafe-due", icon: "/icons/icon-192.png", data: { kind: "info" } });
}

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  if (e.action === "checkin") { e.waitUntil(checkinFromNotification()); return; }
  // escalation (Leitstelle) → Live-Monitoring; reminders → shift screen. Reuse an open window if there is one.
  const kind = (e.notification.data && e.notification.data.kind) || "";
  const target = kind === "escalation" ? "/#/ls/live" : kind === "notice" ? null : "/#/";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (cs) => {
    const c = cs.find((w) => "focus" in w);
    if (c) {
      if (target && !c.url.endsWith(target)) { try { await c.navigate(new URL(target, self.location.origin).href); } catch { /* not controlled yet */ } }
      return c.focus();
    }
    return self.clients.openWindow(target || "/");
  }));
});

// Seite teilt die gewählte Sprache mit
self.addEventListener("message", (e) => { if (e.data && e.data.type === "lang") e.waitUntil(setLang(e.data.lang)); });
