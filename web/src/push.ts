import { api } from "./api";
import { t } from "./i18n";

export type PushState =
  | { kind: "unsupported"; text: string }
  | { kind: "server_off"; text: string }
  | { kind: "denied"; text: string }
  | { kind: "off"; text: string }
  | { kind: "on"; text: string };

const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const isStandalone = () => matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;

export async function getPushState(): Promise<PushState> {
  if ((window as any).__PROSAFE_DEMO__) return { kind: "server_off", text: "In der Browser-Demo gibt es keine Push-Benachrichtigung. Im echten Betrieb meldet sich das Handy auch bei gesperrtem Display." };
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return { kind: "unsupported", text: isIOS() && !isStandalone()
      ? "Push nicht aktiv: Auf iPhone nur nach „Zum Home-Bildschirm“ möglich."
      : "Push wird von diesem Browser nicht unterstützt." };
  }
  const st = await api<{ server_configured: boolean; subscriptions: number }>("GET", "/api/push/status").catch(() => null);
  if (st && !st.server_configured) return { kind: "server_off", text: "Push nicht aktiv: auf dem Server nicht eingerichtet." };
  if (Notification.permission === "denied") return { kind: "denied", text: "Push nicht aktiv: Benachrichtigungen im Browser blockiert." };
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return { kind: "off", text: "Push nicht aktiv auf diesem Gerät." };
  return { kind: "on", text: "Push aktiv – aber nicht garantiert (Akku-Sparmodus, Funkloch)." };
}

const b64ToBytes = (b64: string) => {
  const s = atob(b64.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

export async function enablePush(vapidKey: string) {
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error(t("Benachrichtigungen wurden nicht erlaubt."));
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(vapidKey) });
  await api("POST", "/api/push/subscribe", { endpoint: sub.endpoint });
}

export async function disablePush() {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) { await api("POST", "/api/push/unsubscribe", { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); }
}

/** Lokaler Hinweis, solange die App offen/im Hintergrund lebt (zusätzlich zu Push). */
export async function localNotify(title: string, body: string) {
  try {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg) await reg.showNotification(title, { body, tag: "prosafe-due", renotify: true, silent: false, requireInteraction: true, vibrate: [500, 200, 500, 200, 500], icon: "/icons/icon-192.png", badge: "/icons/badge-96.png", data: { kind: "reminder" } } as NotificationOptions);
  } catch { /* egal */ }
}
