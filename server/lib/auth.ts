// Anmeldung, Sitzungen (serverseitig erfasst), Registrierung, 2FA.
import type { DB } from "./dbcore";
import { getSettings } from "./dbcore";
import { hashPassword, verifyPassword, sha256Hex } from "./password";
import type { Clock } from "./time";
import type { User } from "./services";
import { ApiError, bad, conflict } from "./errors";
import { audit, type ReqCtx } from "./audit";
import { verifyTotp } from "./totp";
import { notifyAdmins } from "./inbox";
import { selfAssignSites, validateSiteIds } from "./lion";

export const COOKIE = "ps_session";

const randomToken = () => {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

// Bremse gegen Passwort-Raten (pro Konto/Telefon und pro IP)
const fails = new Map<string, { n: number; until: number }>();
function checkLock(key: string, now: number) {
  const f = fails.get(key);
  if (f && f.until > now) throw new ApiError(429, "locked", "Zu viele Fehlversuche. Bitte in einigen Minuten erneut versuchen.");
}
function noteFail(key: string, now: number, max: number) {
  const f = fails.get(key) ?? { n: 0, until: 0 };
  f.n += 1;
  if (f.n >= (key.startsWith("i:") ? max * 6 : max)) { f.until = now + 5 * 60_000; f.n = 0; }
  fails.set(key, f);
}
export function resetLoginThrottle() { fails.clear(); }

/** Telefonnummern vergleichbar machen: nur Ziffern, führendes + bleibt. 0151… und +49151… gelten als gleich. */
export function normPhone(p: string) {
  let s = String(p ?? "").trim().replace(/[^\d+]/g, "");
  if (s.startsWith("00")) s = "+" + s.slice(2);
  if (s.startsWith("0")) s = "+49" + s.slice(1);
  return s;
}

const sessionMs = (db: DB, role: string) => {
  const st = getSettings(db);
  return role === "admin" ? Math.max(5, +st.admin_session_idle_min || 480) * 60_000 : Math.max(1, +st.employee_session_days || 14) * 86_400_000;
};

export async function login(db: DB, clock: Clock, login: string, password: string, totp: string | undefined, ctx: ReqCtx) {
  const now = clock.now();
  const ident = String(login ?? "").trim();
  const st = getSettings(db);
  const max = Math.max(3, +st.login_max_attempts || 5);
  const uKey = "u:" + ident.toLowerCase(), iKey = "i:" + (ctx.ip ?? "?");
  checkLock(uKey, now); checkLock(iKey, now);
  const row = (db.query("SELECT * FROM users WHERE username = ? COLLATE NOCASE").get(ident)
    ?? (/\d{5,}/.test(ident) ? db.query("SELECT * FROM users WHERE phone = ?").get(normPhone(ident)) : null)) as any;
  const ok = await verifyPassword(String(password ?? ""), row?.password_hash ?? "");
  if (!row || !ok) {
    noteFail(uKey, now, max); noteFail(iKey, now, max);
    audit(db, now, row?.role === "admin" ? row : null, "auth.login_failed", "user", row?.id ?? null, { description: `Fehlgeschlagene Anmeldung für „${ident.slice(0, 60)}“`, ctx });
    throw new ApiError(401, "invalid_login", "Benutzername/Telefon oder Passwort falsch.");
  }
  if (row.status === "suspended" || row.status === "archived" || !row.active)
    throw new ApiError(403, "account_blocked", row.status === "archived" ? "Konto archiviert." : "Konto gesperrt. Bitte an die Leitstelle wenden.");
  if (row.role === "admin" && row.totp_enabled) {
    if (!totp) throw new ApiError(401, "totp_required", "Bitte den 6-stelligen Code aus der Authenticator-App eingeben.");
    if (!(await verifyTotp(row.totp_secret, String(totp), now))) {
      noteFail(uKey, now, max);
      audit(db, now, row, "auth.login_failed", "user", row.id, { description: "Falscher 2FA-Code", ctx });
      throw new ApiError(401, "totp_invalid", "Code ist falsch oder abgelaufen.");
    }
  }
  fails.delete(uKey);
  const token = randomToken();
  const uid = crypto.randomUUID();
  db.query(`INSERT INTO sessions (token_hash, user_id, created_at, expires_at, uid, last_activity_at, ip, user_agent) VALUES (?,?,?,?,?,?,?,?)`)
    .run(await sha256Hex(token), row.id, now, now + sessionMs(db, row.role), uid, now, ctx.ip ?? null, ctx.ua ? String(ctx.ua).slice(0, 300) : null);
  db.query("UPDATE users SET last_activity_at = ? WHERE id = ?").run(now, row.id);
  if (row.role === "admin") audit(db, now, row, "auth.login", "session", uid, { ctx });
  return { token, user: publicUser(row), session_uid: uid };
}

/** Sitzung prüfen; abgelaufene Admin-Sitzungen werden als „session_timeout“ beendet. Aktivität wird höchstens jede Minute geschrieben. */
export async function sessionUser(db: DB, clock: Clock, token: string | undefined): Promise<(User & { session_uid: string }) | null> {
  if (!token) return null;
  const now = clock.now();
  const h = await sha256Hex(token);
  const row = db.query(`SELECT u.*, s.expires_at, s.uid AS session_uid, s.ended_at AS s_ended, s.last_activity_at AS s_act FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`).get(h) as any;
  if (!row || row.s_ended) return null;
  if (row.expires_at < now) {
    db.query("UPDATE sessions SET ended_at = ?, end_reason = 'session_timeout' WHERE token_hash = ?").run(row.expires_at, h);
    if (row.role === "admin") audit(db, now, row, "auth.session_timeout", "session", row.session_uid);
    return null;
  }
  if (!row.active || row.status === "suspended" || row.status === "archived") return null;
  if (!row.s_act || now - row.s_act > 60_000) {
    // gleitender Ablauf: Admin = Leerlauf-Zeitlimit, Mitarbeiter = Tage
    db.query("UPDATE sessions SET last_activity_at = ?, expires_at = ? WHERE token_hash = ?").run(now, now + sessionMs(db, row.role), h);
    db.query("UPDATE users SET last_activity_at = ? WHERE id = ?").run(now, row.id);
  }
  return { ...publicUser(row), session_uid: row.session_uid };
}

export async function logout(db: DB, clock: Clock, token: string | undefined, user: User | null, ctx: ReqCtx) {
  if (!token) return;
  const h = await sha256Hex(token);
  const s = db.query("SELECT uid FROM sessions WHERE token_hash = ? AND ended_at IS NULL").get(h) as any;
  db.query("UPDATE sessions SET ended_at = ?, end_reason = 'manual_logout' WHERE token_hash = ? AND ended_at IS NULL").run(clock.now(), h);
  if (user?.role === "admin" && s) audit(db, clock.now(), user, "auth.logout", "session", s.uid, { ctx });
}

/** Alle offenen Sitzungen eines Kontos beenden (Sperre, Passwort-Reset, Rechteentzug). */
export function endSessions(db: DB, now: number, userId: number, reason: "forced_logout" | "security_revocation", exceptUid?: string) {
  db.query(`UPDATE sessions SET ended_at = ?, end_reason = ? WHERE user_id = ? AND ended_at IS NULL ${exceptUid ? "AND uid <> ?" : ""}`)
    .run(...[now, reason, userId, ...(exceptUid ? [exceptUid] : [])]);
}

export async function changePassword(db: DB, clock: Clock, user: User & { session_uid?: string }, current: string, next: string, ctx: ReqCtx) {
  const row = db.query("SELECT password_hash FROM users WHERE id = ?").get(user.id) as any;
  if (!(await verifyPassword(String(current ?? ""), row.password_hash))) throw new ApiError(400, "wrong_password", "Aktuelles Passwort ist falsch.");
  checkPasswordStrength(next);
  if (next === current) throw new ApiError(400, "same_password", "Neues Passwort muss sich unterscheiden.");
  db.query("UPDATE users SET password_hash = ?, must_change_pw = 0, updated_at = ? WHERE id = ?").run(await hashPassword(next), clock.now(), user.id);
  endSessions(db, clock.now(), user.id, "security_revocation", user.session_uid);
  if (user.role === "admin") audit(db, clock.now(), user, "auth.password_change", "user", user.id, { ctx });
}

export function checkPasswordStrength(pw: string) {
  const s = String(pw ?? "");
  if (s.length < 10) throw bad("weak_password", "Passwort: mindestens 10 Zeichen.");
  if (!/[A-Za-zÄÖÜäöüß]/.test(s) || !/\d/.test(s)) throw bad("weak_password", "Passwort braucht Buchstaben und Ziffern.");
}

/** Selbstregistrierung eines Mitarbeiters → Status „pending“, bis die Leitstelle freigibt. */
export async function register(db: DB, clock: Clock, input: { first_name: string; last_name: string; phone: string; password: string; password_confirm: string; site_ids?: unknown }, ctx: ReqCtx) {
  const now = clock.now();
  if (getSettings(db).self_registration === "0") throw new ApiError(403, "registration_closed", "Selbstregistrierung ist deaktiviert. Bitte an die Leitstelle wenden.");
  const first = String(input.first_name ?? "").trim().replace(/\s+/g, " "), last = String(input.last_name ?? "").trim().replace(/\s+/g, " ");
  if (first.length < 2 || first.length > 40) throw bad("first_name", "Bitte Vornamen eingeben.");
  if (last.length < 2 || last.length > 40) throw bad("last_name", "Bitte Nachnamen eingeben.");
  const phone = normPhone(input.phone);
  if (!/^\+\d{8,15}$/.test(phone)) throw bad("phone", "Bitte eine gültige Telefonnummer eingeben.");
  checkPasswordStrength(input.password);
  if (input.password !== input.password_confirm) throw bad("password_confirm", "Passwörter stimmen nicht überein.");
  if (db.query("SELECT 1 FROM users WHERE phone = ?").get(phone)) throw conflict("phone_taken", "Diese Telefonnummer ist bereits registriert.");
  validateSiteIds(db, input.site_ids);
  const username = "m" + phone.replace(/\D/g, "");
  const r = db.query(`INSERT INTO users (username, display_name, password_hash, role, active, must_change_pw, created_at, uid, first_name, last_name, phone, status, source, updated_at)
                      VALUES (?,?,?,'guard',1,0,?,?,?,?,?,'pending','self',?)`)
    .run(username, `${first} ${last}`, await hashPassword(input.password), now, crypto.randomUUID(), first, last, phone, now);
  const id = Number(r.lastInsertRowid);
  const objects = selfAssignSites(db, now, id, input.site_ids);
  notifyAdmins(db, now, "employees.edit", { category: "employee", priority: "warning", title: "Neue Registrierung", body: `${first} ${last} (${phone}) wartet auf Freigabe. Objekte: ${objects.join(", ")}.`, entity_type: "employee", entity_id: String(id), dedupe_key: `reg-${id}` });
  return { id, employee_no: employeeNo(id) };
}

export const employeeNo = (id: number) => "LS-" + String(id).padStart(4, "0");

export function publicUser(r: any): User {
  return {
    id: r.id, username: r.username, display_name: r.display_name, role: r.role, active: r.active, must_change_pw: r.must_change_pw,
    uid: r.uid, first_name: r.first_name, last_name: r.last_name, phone: r.phone, status: r.status ?? "active", admin_role: r.admin_role ?? null,
    employee_no: r.role === "guard" ? employeeNo(r.id) : null, totp_enabled: !!r.totp_enabled,
  };
}

export function cookieHeader(token: string, secure: boolean, maxAgeSec = 14 * 86400) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;
}

export function readCookie(req: Request, name = COOKIE) {
  const c = req.headers.get("cookie") ?? "";
  for (const part of c.split(/;\s*/)) { const i = part.indexOf("="); if (i > 0 && part.slice(0, i) === name) return part.slice(i + 1); }
  return undefined;
}
