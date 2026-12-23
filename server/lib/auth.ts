import type { DB } from "./dbcore";
import { hashPassword, verifyPassword, sha256Hex } from "./password";
import type { Clock } from "./time";
import type { User } from "./services";
import { ApiError } from "./errors";

export const COOKIE = "ps_session";
const SESSION_MS = 14 * 86_400_000;

const randomToken = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");

// Einfache Bremse gegen Passwort-Raten: 5 Fehlversuche → 5 Minuten Sperre (pro Benutzername und pro IP).
const fails = new Map<string, { n: number; until: number }>();
function checkLock(key: string, now: number) {
  const f = fails.get(key);
  if (f && f.until > now) throw new ApiError(429, "locked", "Zu viele Fehlversuche. Bitte in einigen Minuten erneut versuchen.");
}
function noteFail(key: string, now: number) {
  const f = fails.get(key) ?? { n: 0, until: 0 };
  f.n += 1;
  // pro Konto 5 Versuche; pro IP 30 (mehrere Mitarbeiter können sich eine IP teilen, z. B. Mobilfunk-NAT)
  if (f.n >= (key.startsWith("i:") ? 30 : 5)) { f.until = now + 5 * 60_000; f.n = 0; }
  fails.set(key, f);
}
export function resetLoginThrottle() { fails.clear(); }

export async function login(db: DB, clock: Clock, username: string, password: string, ip: string) {
  const now = clock.now();
  const uKey = "u:" + String(username).toLowerCase(), iKey = "i:" + ip;
  checkLock(uKey, now); checkLock(iKey, now);
  const row = db.query("SELECT * FROM users WHERE username = ?").get(String(username ?? "").trim()) as any;
  // Hash immer prüfen (auch ohne Benutzer), damit die Antwortzeit nichts verrät.
  const ok = await verifyPassword(String(password ?? ""), row?.password_hash ?? "");   // auch ohne Konto gleich lange rechnen
  if (!row || !ok || !row.active) {
    noteFail(uKey, now); noteFail(iKey, now);
    throw new ApiError(401, "invalid_login", "Benutzername oder Passwort falsch.");
  }
  fails.delete(uKey);
  const token = randomToken();
  db.query("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)").run((await sha256Hex(token)), row.id, now, now + SESSION_MS);
  return { token, user: publicUser(row) };
}

export async function sessionUser(db: DB, clock: Clock, token: string | undefined): User | null {
  if (!token) return null;
  const now = clock.now();
  const h = (await sha256Hex(token));
  const row = db.query(`SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`).get(h) as any;
  if (!row || row.expires_at < now || !row.active) return null;
  if (row.expires_at - now < SESSION_MS / 2) db.query("UPDATE sessions SET expires_at = ? WHERE token_hash = ?").run(now + SESSION_MS, h);
  return publicUser(row);
}

export async function logout(db: DB, clock: Clock, token: string | undefined, user: User | null) {
  if (token) db.query("DELETE FROM sessions WHERE token_hash = ?").run((await sha256Hex(token)));
}

export async function changePassword(db: DB, clock: Clock, user: User, current: string, next: string, token: string) {
  const row = db.query("SELECT password_hash FROM users WHERE id = ?").get(user.id) as any;
  if (!(await verifyPassword(String(current ?? ""), row.password_hash))) throw new ApiError(400, "wrong_password", "Aktuelles Passwort ist falsch.");
  if (String(next ?? "").length < 10) throw new ApiError(400, "weak_password", "Neues Passwort: mindestens 10 Zeichen.");
  if (next === current) throw new ApiError(400, "same_password", "Neues Passwort muss sich unterscheiden.");
  db.query("UPDATE users SET password_hash = ?, must_change_pw = 0 WHERE id = ?").run(await hashPassword(next), user.id);
  // andere Sitzungen abmelden, aktuelle behalten
  db.query("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?").run(user.id, (await sha256Hex(token)));
}

export function publicUser(r: any): User {
  return { id: r.id, username: r.username, display_name: r.display_name, role: r.role, active: r.active, must_change_pw: r.must_change_pw };
}

export function cookieHeader(token: string, secure: boolean, maxAgeSec = SESSION_MS / 1000) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;
}

export function readCookie(req: Request, name = COOKIE) {
  const c = req.headers.get("cookie") ?? "";
  for (const part of c.split(/;\s*/)) { const i = part.indexOf("="); if (i > 0 && part.slice(0, i) === name) return part.slice(i + 1); }
  return undefined;
}
