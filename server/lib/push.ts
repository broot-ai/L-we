import type { DB } from "./dbcore";
import { getSettings, kvGet, kvSet } from "./dbcore";
import type { Clock } from "./time";
import { siteLabel } from "./sites";

/**
 * Web Push nach RFC 8292 (VAPID), OHNE Nutzlast:
 * Der Push-Dienst (Google/Apple/Mozilla) erhält nur ein leeres Signal.
 * Der Service Worker holt Titel/Text danach selbst über /api/push/pending (mit Sitzungs-Cookie).
 * → Keine personenbezogenen Daten beim Push-Anbieter, keine Nutzlast-Verschlüsselung nötig.
 */
/** Push-Texte in der Sprache des Empfängers (de/ru/en). */
const SITE_WORD: Record<string, Record<string, string>> = { ru: { Haus: "Дом", Eingang: "Вход", Ausgang: "Выход", Streife: "Патруль", allgemein: "(общий)" }, en: { Haus: "Building", Eingang: "Entrance", Ausgang: "Exit", Streife: "Patrol", allgemein: "(general)" } };
const site = (s: { code: string; site_name?: string | null; lang?: string }, lang = s.lang) => {
  if (s.site_name) return s.site_name;
  const l = siteLabel(s.code); const w = SITE_WORD[lang ?? "de"];
  return w ? l.split(" ").map((x) => w[x] ?? x).join(" ") : l;
};
const PUSH = {
  de: { prewarnT: (o: string) => `Gleich fällig · ${o}`, prewarnB: (t: string) => `Meldung um ${t} Uhr.`, dueT: (o: string) => `⏰ Meldung fällig · ${o}`, dueB: (n: number) => `${n} Minuten sind um. Bitte „Ich bin in Ordnung“ bestätigen.`,
    overT: (o: string) => `⚠ Überfällig · ${o}`, overB: (t: string) => `Meldung seit ${t} Uhr offen. Bitte jetzt bestätigen.`, escT: (o: string) => `Überfällig: ${o}`, escB: (n: string, t: string) => `${n} – Meldung seit ${t} Uhr offen.` },
  ru: { prewarnT: (o: string) => `Скоро срок · ${o}`, prewarnB: (t: string) => `Отметка в ${t}.`, dueT: (o: string) => `⏰ Пора отметиться · ${o}`, dueB: (n: number) => `${n} минут прошло. Подтвердите «Я в порядке».`,
    overT: (o: string) => `⚠ Просрочено · ${o}`, overB: (t: string) => `Нет отметки с ${t}. Подтвердите сейчас.`, escT: (o: string) => `Просрочено: ${o}`, escB: (n: string, t: string) => `${n} — нет отметки с ${t}.` },
  en: { prewarnT: (o: string) => `Due soon · ${o}`, prewarnB: (t: string) => `Check-in at ${t}.`, dueT: (o: string) => `⏰ Check-in due · ${o}`, dueB: (n: number) => `${n} minutes are up. Please confirm “I'm OK”.`,
    overT: (o: string) => `⚠ Overdue · ${o}`, overB: (t: string) => `Check-in open since ${t}. Please confirm now.`, escT: (o: string) => `Overdue: ${o}`, escB: (n: string, t: string) => `${n} — check-in open since ${t}.` },
};
const P = (lang?: string | null) => PUSH[(lang ?? "de") as keyof typeof PUSH] ?? PUSH.de;

export interface VapidKeys { publicKey: string; privateJwk: JsonWebKey; subject: string }

// Base64url ohne Node-Buffer (läuft so auch in Cloudflare Workers ohne Node-Kompatibilität)
const b64u = (b: ArrayBuffer | Uint8Array) => {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = ""; for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

export async function generateVapidKeys() {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
  const raw = await crypto.subtle.exportKey("raw", kp.publicKey);
  const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  return { publicKey: b64u(raw), privateKey: jwk.d!, x: jwk.x!, y: jwk.y! };
}

export function vapidFromEnv(env: Record<string, string | undefined>): VapidKeys | null {
  const pub = env.VAPID_PUBLIC_KEY, d = env.VAPID_PRIVATE_KEY, subject = env.VAPID_SUBJECT;
  if (!pub || !d || !subject) return null;
  let raw: Uint8Array; try { raw = fromB64u(pub); } catch { return null; }
  if (raw.length !== 65 || raw[0] !== 4) return null;
  return {
    publicKey: pub, subject,
    privateJwk: { kty: "EC", crv: "P-256", d, x: b64u(raw.subarray(1, 33)), y: b64u(raw.subarray(33, 65)), ext: true },
  };
}

async function vapidJwt(keys: VapidKeys, audience: string, now: number) {
  const header = b64u(new TextEncoder().encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payload = b64u(new TextEncoder().encode(JSON.stringify({ aud: audience, exp: Math.floor(now / 1000) + 12 * 3600, sub: keys.subject })));
  const key = await crypto.subtle.importKey("jwk", keys.privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(`${header}.${payload}`));
  return `${header}.${payload}.${b64u(sig)}`;
}

export type Sender = (endpoint: string, init: RequestInit) => Promise<{ status: number }>;
const defaultSender: Sender = (endpoint, init) => fetch(endpoint, init);

export async function sendPushToUser(db: DB, keys: VapidKeys | null, userId: number, now: number, sender: Sender = defaultSender) {
  if (!keys) return { sent: 0, reason: "not_configured" as const };
  const subs = db.query("SELECT id, endpoint FROM push_subscriptions WHERE user_id = ?").all(userId) as { id: number; endpoint: string }[];
  let sent = 0;
  for (const s of subs) {
    try {
      const url = new URL(s.endpoint);
      const jwt = await vapidJwt(keys, url.origin, now);
      const res = await sender(s.endpoint, {
        method: "POST",
        headers: { TTL: "600", Urgency: "high", Authorization: `vapid t=${jwt}, k=${keys.publicKey}`, "Content-Length": "0" },
      });
      if (res.status === 404 || res.status === 410) db.query("DELETE FROM push_subscriptions WHERE id = ?").run(s.id); // Abo abgelaufen
      else if (res.status < 300) sent++;
    } catch { /* Netzfehler: nächster Durchlauf */ }
  }
  return { sent, reason: subs.length ? ("ok" as const) : ("no_subscription" as const) };
}

const hhmm = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" });

/**
 * Läuft alle 10 s. Pro Frist genau einmal (dank UNIQUE-Schlüssel):
 *  - prewarn      X min vor Ablauf („Gleich fällig“)            – Einstellung prewarn_min (0 = aus)
 *  - reminder     exakt bei Ablauf des Meldeintervalls (Standard 15 min)
 *  - reminder-N   Wiederholung alle Y min, solange überfällig    – Einstellung reminder_repeat_min (0 = aus), max. 10×
 *  - escalation   an alle Leitstellen-Konten nach Z min          – nicht, wenn „Zur Kenntnis genommen“
 */
export async function notificationTick(db: DB, clock: Clock, keys: VapidKeys | null, sender?: Sender) {
  const now = clock.now();
  const st = getSettings(db);
  const prewarn = Math.max(0, +st.prewarn_min || 0) * 60_000;
  const repeat = Math.max(0, +st.reminder_repeat_min || 0) * 60_000;
  const created: { user_id: number; kind: string }[] = [];
  const ins = db.query(`INSERT OR IGNORE INTO notifications (user_id, kind, shift_id, due_at, title, body, created_at) VALUES (?,?,?,?,?,?,?)`);
  const add = (uid: number, kind: string, s: any, title: string, body: string) => {
    if (ins.run(uid, kind, s.id, s.next_due_at, title, body, now).changes) created.push({ user_id: uid, kind });
  };
  const shifts = db.query(`SELECT s.id, s.user_id, s.next_due_at, s.interval_min, si.code, si.name AS site_name, u.display_name, u.lang FROM shifts s
                        JOIN sites si ON si.id = s.site_id JOIN users u ON u.id = s.user_id
                        WHERE s.ended_at IS NULL AND s.next_due_at <= ?`).all(now + prewarn) as any[];
  for (const s of shifts) {
    const due = s.next_due_at as number;
    if (st.reminder_enabled === "1") {
      if (now < due) {
        if (prewarn) { const x = P(s.lang); add(s.user_id, "prewarn", s, x.prewarnT(site(s)), x.prewarnB(hhmm.format(due))); }
        continue;
      }
      { const x = P(s.lang); add(s.user_id, "reminder", s, x.dueT(site(s)), x.dueB(s.interval_min)); }
      if (repeat) {
        const n = Math.min(10, Math.floor((now - due) / repeat));
        if (n >= 1) { const x = P(s.lang); add(s.user_id, `reminder-${n}`, s, x.overT(site(s)), x.overB(hhmm.format(due))); }
      }
    }
    if (now < due) continue;
    const escAt = due + (+st.escalation_after_min) * 60_000;
    if (st.escalation_enabled === "1" && now >= escAt) {
      const acked = db.query("SELECT 1 FROM acknowledgements WHERE shift_id = ? AND due_at = ?").get(s.id, due);
      if (acked) continue;
      const admins = db.query("SELECT id, lang FROM users WHERE role = 'admin' AND active = 1").all() as { id: number; lang: string }[];
      for (const a of admins) { const x = P(a.lang); add(a.id, "escalation", s, x.escT(site(s, a.lang)), x.escB(s.display_name, hhmm.format(due))); }
    }
  }
  const users = [...new Set(created.map((c) => c.user_id))];
  for (const u of users) await sendPushToUser(db, keys, u, now, sender);
  return created;
}

/** VAPID-Schlüssel: aus Umgebungsvariablen, sonst einmalig erzeugt und in der Datenbank (Tabelle kv) gespeichert. */
export async function loadOrCreateVapid(env: Record<string, string | undefined>, db: DB): Promise<VapidKeys> {
  const fromEnv = vapidFromEnv(env);
  if (fromEnv) return fromEnv;
  let pub = kvGet(db, "vapid_public"), priv = kvGet(db, "vapid_private");
  if (!pub || !priv) {
    const g = await generateVapidKeys();
    pub = g.publicKey; priv = g.privateKey;
    kvSet(db, "vapid_public", pub); kvSet(db, "vapid_private", priv);
  }
  return vapidFromEnv({ VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv, VAPID_SUBJECT: env.VAPID_SUBJECT || "mailto:admin@loewe-service.invalid" })!;
}
