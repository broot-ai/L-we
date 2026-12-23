import type { DB } from "./dbcore";
import { getSettings, tx } from "./dbcore";
import { hashPassword } from "./password";
import type { Clock } from "./time";
import { plannedWindow } from "./time";
import { ApiError, bad, conflict, forbidden, notFound } from "./errors";
import { siteLabel, siteOrder } from "./sites";
import { kvGet, kvSet } from "./dbcore";
import { audit, fullName, type ReqCtx } from "./audit";
import { liveStatus, onCheckin, onAdminClose, allowedSites, objLabel, ensureViolations, freezeOpenViolation } from "./lion";
import { notifyAdmins, notifyUser } from "./inbox";
import { toAdmins, toUser } from "./realtime";

export type Role = "guard" | "admin";
export interface User {
  id: number; username: string; display_name: string; role: Role; active: number; must_change_pw: number;
  uid?: string; first_name?: string | null; last_name?: string | null; phone?: string | null; status?: string; admin_role?: string | null;
  employee_no?: string | null; totp_enabled?: boolean; session_uid?: string;
}

export interface ShiftRow {
  id: number; user_id: number; site_id: number; shift_type: "day" | "night";
  started_at: number; planned_start: number; planned_end: number; interval_min: number;
  next_due_at: number | null; last_checkin_at: number | null; ended_at: number | null;
  end_reason: string | null; closed_by: number | null; close_reason: string | null;
}


export function shiftState(s: ShiftRow, now: number) {
  if (s.ended_at != null) return { status: "Beendet" as const, overdue_ms: 0 };
  const due = s.next_due_at!;
  if (now >= due) return { status: "Überfällig" as const, overdue_ms: now - due };
  return { status: "Im Dienst" as const, overdue_ms: 0 };
}

const SHIFT_SELECT = `SELECT s.*, si.code AS site_code, COALESCE(s.worker_name, u.display_name) AS user_name, u.username AS username
  FROM shifts s JOIN sites si ON si.id = s.site_id JOIN users u ON u.id = s.user_id`;

function decorate(db: DB, s: any, now: number) {
  const st = shiftState(s, now);
  const ack = s.ended_at == null && s.next_due_at != null
    ? db.query(`SELECT a.created_at, a.comment, u.display_name AS admin_name FROM acknowledgements a JOIN users u ON u.id = a.admin_id
                WHERE a.shift_id = ? AND a.due_at = ? ORDER BY a.id DESC LIMIT 1`).get(s.id, s.next_due_at)
    : null;
  return { ...s, ...st, live_status: liveStatus(s, now), acknowledged: ack ?? null };
}

// ───────────────────────── Schicht ─────────────────────────

export function getActiveShift(db: DB, clock: Clock, userId: number) {
  const s = db.query(`${SHIFT_SELECT} WHERE s.user_id = ? AND s.ended_at IS NULL`).get(userId);
  return s ? decorate(db, s, clock.now()) : null;
}

/** Name und Telefon prüfen: Vor- UND Nachname, Telefonnummer mit 6–20 Ziffern. */
export function checkContact(nameRaw: unknown, phoneRaw: unknown) {
  const name = String(nameRaw ?? "").trim().replace(/\s+/g, " ");
  const phone = String(phoneRaw ?? "").trim().replace(/\s+/g, " ");
  if (name.length > 80 || !/^\S{2,}( \S+)* \S{2,}$/.test(name)) throw bad("name_required", "Bitte Vor- und Nachnamen eingeben.");
  const digits = phone.replace(/\D/g, "");
  if (!/^\+?[\d ()/-]+$/.test(phone) || digits.length < 6 || digits.length > 20) throw bad("phone_required", "Bitte eine gültige Telefonnummer eingeben.");
  return { name, phone };
}

/** Zuletzt angegebener Name/Telefon dieses Kontos – zum Vorausfüllen. */
export function lastContact(db: DB, userId: number) {
  return (db.query("SELECT worker_name AS name, worker_phone AS phone FROM shifts WHERE user_id = ? AND worker_name IS NOT NULL ORDER BY started_at DESC LIMIT 1").get(userId) as any) ?? null;
}

export function startShift(db: DB, clock: Clock, user: User, siteId: number, type: string, contact?: { name?: unknown; phone?: unknown }, sessionUid?: string) {
  if (user.role !== "guard") throw forbidden("Nur Mitarbeiter können Dienste anmelden.");
  if (user.status && user.status !== "active") throw forbidden(user.status === "pending" ? "Ihr Konto wartet noch auf Freigabe durch die Leitstelle." : "Ihr Konto ist nicht aktiv.");
  // Profil (Vor-/Nachname, Telefon) hat Vorrang; nur ältere Konten ohne Profil geben Name/Telefon bei Dienstbeginn an.
  const profileName = [user.first_name, user.last_name].filter(Boolean).join(" ").trim();
  const c = user.phone && user.last_name ? { name: profileName, phone: user.phone } : checkContact(contact?.name, contact?.phone);
  if (type !== "day" && type !== "night") throw bad("invalid_type", "Bitte Tag- oder Nachtschicht wählen.");
  if (!Number.isInteger(siteId)) throw bad("invalid_site", "Bitte genau ein Objekt wählen.");
  return tx(db, () => {
    const now = clock.now();
    const site = db.query("SELECT id, code, name, active, status FROM sites WHERE id = ?").get(siteId) as any;
    if (!site || !site.active || (site.status && site.status !== "active")) throw bad("invalid_site", "Objekt nicht gefunden oder nicht aktiv.");
    if (!allowedSites(db, user.id).some((x) => x.id === siteId)) throw forbidden("Dieses Objekt ist Ihnen nicht zugewiesen.");
    const open = db.query("SELECT id FROM shifts WHERE user_id = ? AND ended_at IS NULL").get(user.id);
    if (open) throw conflict("shift_open", "Es läuft bereits ein Dienst. Bitte zuerst den aktuellen Dienst beenden.");
    const settings = getSettings(db);
    const interval = Math.max(1, parseInt(settings.checkin_interval_min, 10) || 15);
    const w = plannedWindow(type, now, settings);
    const warn = Math.max(0, parseInt(settings.warn_min, 10) || 3), crit = Math.max(1, parseInt(settings.critical_after_min, 10) || 10);
    const r = db.query(`INSERT INTO shifts (user_id, site_id, shift_type, started_at, planned_start, planned_end, interval_min, next_due_at, worker_name, worker_phone,
                        uid, status, session_id, warn_min, critical_min, settings_version, source)
                        VALUES (?,?,?,?,?,?,?,?,?,?,?, 'active', ?, ?, ?, ?, 'employee')`)
      .run(user.id, siteId, type, now, w.planned_start, w.planned_end, interval, now + interval * 60_000, c.name, c.phone,
        crypto.randomUUID(), sessionUid ?? null, warn, crit, Number(kvGet(db, "settings_version") ?? 1));
    const id = Number(r.lastInsertRowid);
    const obj = objLabel(site);
    notifyAdmins(db, now, "dashboard.view", { category: "shift", priority: "info", title: `Dienstbeginn: ${c.name}`, body: obj, entity_type: "shift", entity_id: String(id) });
    notifyUser(db, now, user.id, { category: "shift", title: "Dienst gestartet", body: `${obj} · nächste Meldung in ${interval} min` });
    toAdmins({ type: "shift", shift_id: id }); toUser(user.id, { type: "shift" });
    return getActiveShift(db, clock, user.id);
  });
}

/**
 * Meldung „Ich bin in Ordnung“. Atomar und idempotent:
 *  - gleiche request_id → dieselbe Antwort, kein zweiter Eintrag
 *  - vor Fristablauf → abgelehnt (Knopf ist erst bei 0 aktiv)
 *  - Zeit = Serverzeit; Client-Zeit wird ignoriert (keine Rückdatierung)
 */
export function checkin(db: DB, clock: Clock, user: User, requestId: string) {
  if (user.role !== "guard") throw forbidden();
  if (typeof requestId !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(requestId)) throw bad("invalid_request_id", "Ungültige Anfrage-ID.");
  return tx(db, () => {
    const now = clock.now();
    const s = db.query("SELECT * FROM shifts WHERE user_id = ? AND ended_at IS NULL").get(user.id) as ShiftRow | null;
    if (!s) throw conflict("no_shift", "Kein aktiver Dienst.");
    const prev = db.query("SELECT * FROM checkins WHERE shift_id = ? AND request_id = ?").get(s.id, requestId) as any;
    if (prev) return { duplicate: true, checkin: prev, shift: getActiveShift(db, clock, user.id) };
    const due = s.next_due_at!;
    // Jederzeit möglich (auch vor Ablauf). Schutz gegen Mehrfach-Tippen: 10 s Abstand zur letzten Meldung.
    if (s.last_checkin_at != null && now - s.last_checkin_at < 10_000) throw conflict("just_confirmed", "Gerade eben bestätigt.");
    const overdue = Math.max(0, now - due);
    const r = db.query("INSERT INTO checkins (shift_id, user_id, request_id, due_at, checked_at, overdue_ms) VALUES (?,?,?,?,?,?)")
      .run(s.id, user.id, requestId, due, now, overdue);
    const next = now + s.interval_min * 60_000;
    db.query("UPDATE shifts SET last_checkin_at = ?, next_due_at = ? WHERE id = ?").run(now, next, s.id);
    onCheckin(db, now, s, due, now, overdue);              // Verstoß des Fensters ergänzen bzw. „verspätet“ erfassen
    const checkinRow = db.query("SELECT * FROM checkins WHERE id = ?").get(Number(r.lastInsertRowid));
    if (overdue > 0) notifyUser(db, now, user.id, { category: "confirmation", priority: "warning", title: "Bestätigung verspätet eingegangen", body: `${Math.round(overdue / 60000)} min nach Frist` });
    toAdmins({ type: "checkin", shift_id: s.id }); toUser(user.id, { type: "checkin" });
    return { duplicate: false, checkin: checkinRow, shift: getActiveShift(db, clock, user.id) };
  });
}

export function endShift(db: DB, clock: Clock, user: User, shiftId: number) {
  return tx(db, () => {
    const now = clock.now();
    const s = db.query("SELECT * FROM shifts WHERE id = ?").get(shiftId) as ShiftRow | null;
    if (!s || s.user_id !== user.id) throw notFound("Dienst nicht gefunden.");
    if (s.ended_at != null) throw conflict("already_ended", "Dienst ist bereits beendet.");
    ensureViolations(db, now); freezeOpenViolation(db, s.id, now);
    db.query("UPDATE shifts SET ended_at = ?, end_reason = 'user', next_due_at = NULL, status = 'completed' WHERE id = ?").run(now, s.id);
    const n = (db.query("SELECT COUNT(*) n, COALESCE(SUM(overdue_ms > 0), 0) late FROM checkins WHERE shift_id = ?").get(s.id) as any);
    const v = (db.query("SELECT COUNT(*) n FROM violations WHERE shift_id = ?").get(s.id) as any).n;
    notifyUser(db, now, user.id, { category: "shift", title: "Dienst beendet", body: `${Math.round((now - s.started_at) / 60000)} min · ${n.n} Meldungen · ${v} Verstöße` });
    notifyAdmins(db, now, "dashboard.view", { category: "shift", priority: "info", title: `Dienstende: ${fullName(user as any)}`, entity_type: "shift", entity_id: String(s.id) });
    toAdmins({ type: "shift", shift_id: s.id }); toUser(user.id, { type: "shift" });
    return { ...shiftDetail(db, clock, user, s.id), summary: { duration_ms: now - s.started_at, confirmations: n.n, late: n.late, violations: v } };
  });
}

export function shiftDetail(db: DB, clock: Clock, viewer: User, shiftId: number) {
  const s = db.query(`${SHIFT_SELECT} WHERE s.id = ?`).get(shiftId) as any;
  if (!s) throw notFound();
  if (viewer.role !== "admin" && s.user_id !== viewer.id) throw notFound(); // keine Existenz-Leaks
  const checkins = db.query("SELECT due_at, checked_at, overdue_ms FROM checkins WHERE shift_id = ? ORDER BY checked_at").all(shiftId);
  const acks = viewer.role === "admin"
    ? db.query(`SELECT a.due_at, a.comment, a.created_at, u.display_name AS admin_name FROM acknowledgements a JOIN users u ON u.id = a.admin_id WHERE a.shift_id = ? ORDER BY a.id`).all(shiftId)
    : [];
  const closer = s.closed_by ? (db.query("SELECT display_name FROM users WHERE id = ?").get(s.closed_by) as any)?.display_name : null;
  return { ...decorate(db, s, clock.now()), closed_by_name: closer, checkins, acknowledgements: acks };
}

export function myShifts(db: DB, clock: Clock, user: User, limit = 50) {
  const rows = db.query(`${SHIFT_SELECT} WHERE s.user_id = ? ORDER BY s.started_at DESC LIMIT ?`).all(user.id, limit) as any[];
  return rows.map((s) => ({
    ...decorate(db, s, clock.now()),
    checkins: db.query("SELECT due_at, checked_at, overdue_ms FROM checkins WHERE shift_id = ? ORDER BY checked_at").all(s.id),
  }));
}

// ───────────────────────── Leitstelle ─────────────────────────

export interface OverviewFilter { site_id?: number; status?: string; date?: string; shift_type?: string }

export function overview(db: DB, clock: Clock, f: OverviewFilter) {
  const now = clock.now();
  const active = (db.query(`${SHIFT_SELECT} WHERE s.ended_at IS NULL ORDER BY s.next_due_at`).all() as any[]).map((s) => decorate(db, s, now));
  const sites = db.query("SELECT id, code FROM sites WHERE active = 1 ORDER BY code").all() as { id: number; code: string }[];
  const occupied = new Set(active.map((s) => s.site_id));
  let rows: any[] = [
    ...active.map((s) => ({ kind: "shift", ...s })),
    ...sites.filter((x) => !occupied.has(x.id)).map((x) => ({ kind: "empty", site_id: x.id, site_code: x.code, status: "Nicht besetzt", overdue_ms: 0 })),
  ];
  if (f.site_id) rows = rows.filter((r) => r.site_id === f.site_id);
  if (f.status) rows = rows.filter((r) => r.status === f.status);
  if (f.shift_type) rows = rows.filter((r) => r.kind === "shift" && r.shift_type === f.shift_type);
  if (f.date) rows = rows.filter((r) => r.kind === "shift" && berlinDate(r.started_at) === f.date);
  const rank = (r: any) => (r.status === "Überfällig" ? 0 : r.status === "Im Dienst" ? 1 : 2);
  rows.sort((a, b) => rank(a) - rank(b) || (b.overdue_ms - a.overdue_ms) || (a.next_due_at ?? 0) - (b.next_due_at ?? 0) || siteOrder(String(a.site_code)).localeCompare(siteOrder(String(b.site_code))));
  return {
    server_time: now,
    counts: {
      overdue: active.filter((s) => s.status === "Überfällig").length,
      active: active.length,
      empty: sites.length - occupied.size,
    },
    rows,
  };
}

const dateFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" });
export const berlinDate = (ms: number) => dateFmt.format(new Date(ms));

export function acknowledge(db: DB, clock: Clock, admin: User, shiftId: number, comment: string, ctx: ReqCtx = {}) {
  return tx(db, () => {
    const now = clock.now();
    const s = db.query("SELECT * FROM shifts WHERE id = ?").get(shiftId) as ShiftRow | null;
    if (!s || s.ended_at != null) throw notFound("Kein aktiver Dienst.");
    if (now < s.next_due_at!) throw conflict("not_overdue", "Dieser Dienst ist nicht überfällig.");
    const c = (comment ?? "").toString().trim().slice(0, 1000) || null;
    db.query("INSERT INTO acknowledgements (shift_id, due_at, admin_id, comment, created_at) VALUES (?,?,?,?,?)").run(s.id, s.next_due_at, admin.id, c, now);
    // bewusst KEINE Änderung an next_due_at – Quittung ist keine Meldung.
    audit(db, now, admin, "shift.acknowledge", "shift", s.id, { next: { due_at: s.next_due_at, comment: c }, ctx });
    toAdmins({ type: "ack", shift_id: s.id });
    return shiftDetail(db, clock, admin, s.id);
  });
}

export function adminCloseShift(db: DB, clock: Clock, admin: User, shiftId: number, reason: string, ctx: ReqCtx = {}) {
  const r = (reason ?? "").toString().trim();
  if (r.length < 3) throw bad("reason_required", "Bitte einen Grund angeben.");
  return tx(db, () => {
    const now = clock.now();
    const s = db.query("SELECT * FROM shifts WHERE id = ?").get(shiftId) as ShiftRow | null;
    if (!s) throw notFound();
    if (s.ended_at != null) throw conflict("already_ended", "Dienst ist bereits beendet.");
    db.query("UPDATE shifts SET ended_at = ?, end_reason = 'admin', closed_by = ?, close_reason = ?, next_due_at = NULL WHERE id = ?")
      .run(now, admin.id, r.slice(0, 1000), s.id);
    // Ursprünglicher Zustand wird ins Journal geschrieben; Meldungen bleiben unverändert.
    onAdminClose(db, now, admin, s, r, ctx);
    return shiftDetail(db, clock, admin, s.id);
  });
}

/** Schicht endgültig löschen (inkl. Meldungen/Quittungen). Vorkommnisse bleiben erhalten, nur ohne Schicht-Bezug. */
export function adminDeleteShift(db: DB, clock: Clock, admin: User, shiftId: number, reason = "", ctx: ReqCtx = {}) {
  return tx(db, () => {
    const now = clock.now();
    const s = db.query("SELECT * FROM shifts WHERE id = ?").get(shiftId) as any;
    if (!s) throw notFound("Schicht nicht gefunden.");
    const checkins = db.query("SELECT due_at, checked_at, overdue_ms FROM checkins WHERE shift_id = ?").all(shiftId);
    db.query("UPDATE incidents SET shift_id = NULL WHERE shift_id = ?").run(shiftId);
    db.query("UPDATE handover_notes SET shift_id = NULL WHERE shift_id = ?").run(shiftId);
    // Abhängige Zeilen ausdrücklich löschen (nicht auf Fremdschlüssel-Kaskaden verlassen). Verstöße bleiben erhalten.
    for (const tbl of ["checkins", "acknowledgements", "notifications"]) db.query(`DELETE FROM ${tbl} WHERE shift_id = ?`).run(shiftId);
    db.query("DELETE FROM shifts WHERE id = ?").run(shiftId);
    // Gelöscht, aber nachvollziehbar: vollständiger Stand vorher im unveränderlichen Journal
    audit(db, now, admin, "shift.delete", "shift", shiftId, { prev: { shift: s, checkins }, description: reason || "Schicht gelöscht", ctx });
    toAdmins({ type: "shift", shift_id: shiftId }); toUser(s.user_id, { type: "shift" });
    return { ok: true };
  });
}

export interface JournalFilter { site_id?: number; date_from?: string; date_to?: string; shift_type?: string; user_id?: number; status?: string }

export function journal(db: DB, clock: Clock, f: JournalFilter) {
  const where: string[] = []; const p: any[] = [];
  if (f.site_id) { where.push("s.site_id = ?"); p.push(f.site_id); }
  if (f.user_id) { where.push("s.user_id = ?"); p.push(f.user_id); }
  if (f.shift_type) { where.push("s.shift_type = ?"); p.push(f.shift_type); }
  const rows = db.query(`${SHIFT_SELECT} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY s.started_at DESC LIMIT 2000`).all(...p) as any[];
  const now = clock.now();
  return rows
    .filter((s) => (!f.date_from || berlinDate(s.started_at) >= f.date_from) && (!f.date_to || berlinDate(s.started_at) <= f.date_to))
    .map((s) => {
      const agg = db.query("SELECT COUNT(*) AS n, COALESCE(SUM(overdue_ms > 0),0) AS late, COALESCE(MAX(overdue_ms),0) AS max_overdue FROM checkins WHERE shift_id = ?").get(s.id) as any;
      return { ...decorate(db, s, now), checkin_count: agg.n, late_count: agg.late, max_overdue_ms: agg.max_overdue };
    })
    .filter((s) => !f.status || s.status === f.status);
}

const fmtBerlin = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const csvCell = (v: unknown) => {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;                // Schutz gegen Formel-Injection in Excel
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const dur = (ms: number) => { const m = Math.round(ms / 60000); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`; };

export function journalCsv(db: DB, clock: Clock, f: JournalFilter) {
  const rows = journal(db, clock, f);
  const head = ["Schicht-ID", "Objekt", "Mitarbeiter", "Telefon", "Schichttyp", "Beginn", "Ende", "Dauer (h:mm)", "Status", "Meldungen", "davon verspätet", "max. Verspätung (min)", "Beendet durch", "Grund"];
  const lines = rows.map((s) => [
    s.id, siteLabel(s.site_code), s.user_name, s.worker_phone ?? "", s.shift_type === "day" ? "Tagschicht" : "Nachtschicht",
    fmtBerlin.format(s.started_at), s.ended_at ? fmtBerlin.format(s.ended_at) : "",
    dur((s.ended_at ?? clock.now()) - s.started_at), s.status, s.checkin_count, s.late_count,
    Math.round(s.max_overdue_ms / 60000), s.end_reason === "admin" ? "Leitstelle" : s.end_reason === "user" ? "Mitarbeiter" : "", s.close_reason ?? "",
  ].map(csvCell).join(";"));
  return "﻿" + [head.join(";"), ...lines].join("\r\n") + "\r\n";
}


// ───────────────────────── Vorkommnisse ─────────────────────────

export const CATEGORIES = ["Sachschaden", "Technische Störung", "Unbefugter Zutritt", "Sonstiges"];
export const URGENCIES = ["niedrig", "mittel", "hoch"];

export function createIncident(db: DB, clock: Clock, user: User, input: { category: string; urgency: string; description: string; photo_file?: string | null; photo_mime?: string | null }) {
  if (user.role !== "guard") throw forbidden();
  if (!CATEGORIES.includes(input.category)) throw bad("invalid_category", "Bitte Kategorie wählen.");
  if (!URGENCIES.includes(input.urgency)) throw bad("invalid_urgency", "Bitte Dringlichkeit wählen.");
  const d = (input.description ?? "").trim();
  if (d.length < 3) throw bad("description_required", "Bitte kurz beschreiben, was passiert ist.");
  return tx(db, () => {
    const now = clock.now();
    const s = db.query("SELECT * FROM shifts WHERE user_id = ? AND ended_at IS NULL").get(user.id) as ShiftRow | null;
    if (!s) throw conflict("no_shift", "Vorkommnisse werden aus einem aktiven Dienst gemeldet.");
    const r = db.query(`INSERT INTO incidents (shift_id, site_id, user_id, category, urgency, description, photo_file, photo_mime, status, created_at, updated_at)
                        VALUES (?,?,?,?,?,?,?,?,'Neu',?,?)`)
      .run(s.id, s.site_id, user.id, input.category, input.urgency, d.slice(0, 5000), input.photo_file ?? null, input.photo_mime ?? null, now, now);
    const id = Number(r.lastInsertRowid);
    return getIncident(db, user, id);
  });
}

const INC_SELECT = `SELECT i.id, i.shift_id, i.site_id, i.user_id, i.category, i.urgency, i.description, i.status, i.created_at, i.updated_at,
  (i.photo_file IS NOT NULL) AS has_photo, si.code AS site_code, u.display_name AS user_name
  FROM incidents i JOIN sites si ON si.id = i.site_id JOIN users u ON u.id = i.user_id`;

export function getIncident(db: DB, viewer: User, id: number) {
  const i = db.query(`${INC_SELECT} WHERE i.id = ?`).get(id) as any;
  if (!i || (viewer.role !== "admin" && i.user_id !== viewer.id)) throw notFound("Meldung nicht gefunden.");
  const comments = db.query(`SELECT c.body, c.created_at, u.display_name AS author_name, u.role AS author_role FROM incident_comments c
                             JOIN users u ON u.id = c.author_id WHERE c.incident_id = ? ORDER BY c.id`).all(id);
  return { ...i, has_photo: !!i.has_photo, comments };
}

export function listIncidents(db: DB, viewer: User, f: { status?: string } = {}) {
  const where: string[] = []; const p: any[] = [];
  if (viewer.role !== "admin") { where.push("i.user_id = ?"); p.push(viewer.id); }
  if (f.status) { where.push("i.status = ?"); p.push(f.status); }
  return (db.query(`${INC_SELECT} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY (i.status = 'Erledigt'), i.created_at DESC LIMIT 500`).all(...p) as any[])
    .map((i) => ({ ...i, has_photo: !!i.has_photo }));
}

export function incidentPhoto(db: DB, viewer: User, id: number) {
  const i = db.query("SELECT user_id, photo_file, photo_mime FROM incidents WHERE id = ?").get(id) as any;
  if (!i || (viewer.role !== "admin" && i.user_id !== viewer.id) || !i.photo_file) throw notFound();
  return { file: i.photo_file as string, mime: i.photo_mime as string };
}

export function updateIncident(db: DB, clock: Clock, admin: User, id: number, input: { status?: string; comment?: string }) {
  return tx(db, () => {
    const now = clock.now();
    const i = db.query("SELECT * FROM incidents WHERE id = ?").get(id) as any;
    if (!i) throw notFound();
    if (input.status) {
      if (!["Neu", "In Bearbeitung", "Erledigt"].includes(input.status)) throw bad("invalid_status", "Ungültiger Status.");
      if (input.status !== i.status) {
        db.query("UPDATE incidents SET status = ?, updated_at = ? WHERE id = ?").run(input.status, now, id);
      }
    }
    const c = (input.comment ?? "").trim();
    if (c) {
      db.query("INSERT INTO incident_comments (incident_id, author_id, body, created_at) VALUES (?,?,?,?)").run(id, admin.id, c.slice(0, 2000), now);
      db.query("UPDATE incidents SET updated_at = ? WHERE id = ?").run(now, id);
    }
    return getIncident(db, admin, id);
  });
}

// ───────────────────────── Schichtübergabe ─────────────────────────
// Zugriff: Leitstelle immer; Mitarbeiter nur für das Objekt ihres AKTUELLEN Dienstes.

function handoverSiteFor(db: DB, user: User, siteId: number) {
  if (user.role === "admin") return siteId;
  const s = db.query("SELECT site_id FROM shifts WHERE user_id = ? AND ended_at IS NULL").get(user.id) as any;
  if (!s || s.site_id !== siteId) throw forbidden("Übergabe-Notizen sind nur während eines Dienstes auf diesem Objekt sichtbar.");
  return siteId;
}

export function listHandover(db: DB, clock: Clock, user: User, siteId: number) {
  handoverSiteFor(db, user, siteId);
  return db.query(`SELECT h.id, h.body, h.created_at, u.display_name AS author_name, si.code AS site_code FROM handover_notes h
                   JOIN users u ON u.id = h.author_id JOIN sites si ON si.id = h.site_id
                   WHERE h.site_id = ? ORDER BY h.created_at DESC LIMIT 30`).all(siteId);
}

export function addHandover(db: DB, clock: Clock, user: User, body: string) {
  if (user.role !== "guard") throw forbidden();
  const b = (body ?? "").trim();
  if (b.length < 2) throw bad("body_required", "Bitte eine Notiz eingeben.");
  return tx(db, () => {
    const now = clock.now();
    const s = db.query("SELECT * FROM shifts WHERE user_id = ? AND ended_at IS NULL").get(user.id) as ShiftRow | null;
    if (!s) throw conflict("no_shift", "Übergabe nur aus einem aktiven Dienst.");
    const r = db.query("INSERT INTO handover_notes (site_id, shift_id, author_id, body, created_at) VALUES (?,?,?,?,?)").run(s.site_id, s.id, user.id, b.slice(0, 2000), now);
    return listHandover(db, clock, user, s.site_id);
  });
}

// ───────────────────────── Konten & Objekte & Einstellungen ─────────────────────────

export function listSites(db: DB, includeInactive = false) {
  return db.query(`SELECT id, code, name, active, status FROM sites ${includeInactive ? "" : "WHERE active = 1"} ORDER BY code`).all();
}

const SETTING_RULES: Record<string, (v: string) => boolean> = {
  day_start: (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v),
  day_end: (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v),
  night_start: (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v),
  night_end: (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v),
  checkin_interval_min: (v) => /^\d+$/.test(v) && +v >= 1 && +v <= 240,
  reminder_enabled: (v) => v === "0" || v === "1",
  escalation_enabled: (v) => v === "0" || v === "1",
  prewarn_min: (v) => /^\d+$/.test(v) && +v >= 0 && +v <= 10,
  reminder_repeat_min: (v) => /^\d+$/.test(v) && +v >= 0 && +v <= 60,
  escalation_after_min: (v) => /^\d+$/.test(v) && +v >= 0 && +v <= 240,
  retention_days: (v) => /^\d+$/.test(v) && +v >= 7 && +v <= 3650,
  audit_retention_days: (v) => /^\d+$/.test(v) && +v >= 30 && +v <= 3650,
  warn_min: (v) => /^\d+$/.test(v) && +v >= 0 && +v <= 30,
  critical_after_min: (v) => /^\d+$/.test(v) && +v >= 1 && +v <= 240,
  timezone: (v) => ["Europe/Berlin", "Europe/Vienna", "Europe/Zurich", "Europe/Amsterdam", "Europe/Paris", "Europe/Warsaw", "Europe/London", "UTC"].includes(v),
  admin_session_idle_min: (v) => /^\d+$/.test(v) && +v >= 5 && +v <= 1440,
  employee_session_days: (v) => /^\d+$/.test(v) && +v >= 1 && +v <= 90,
  login_max_attempts: (v) => /^\d+$/.test(v) && +v >= 3 && +v <= 20,
  require_2fa_super_admin: (v) => v === "0" || v === "1",
  self_registration: (v) => v === "0" || v === "1",
  require_assignment: (v) => v === "0" || v === "1",
  default_language: (v) => v === "de" || v === "en" || v === "ru",
  languages: (v) => /^(de|en|ru)(,(de|en|ru))*$/.test(v),
  notify_shift_events: (v) => v === "0" || v === "1",
};

export function updateSettings(db: DB, clock: Clock, admin: User, inputRaw: Record<string, unknown>, ctx: ReqCtx = {}) {
  const { apply_running, ...input } = inputRaw ?? {};
  const before = getSettings(db);
  const changed: Record<string, [string, string]> = {};
  tx(db, () => {
    for (const [k, raw] of Object.entries(input)) {
      const v = String(raw);
      if (!SETTING_RULES[k]) throw bad("unknown_setting", `Unbekannte Einstellung: ${k}`);
      if (!SETTING_RULES[k](v)) throw bad("invalid_setting", `Ungültiger Wert für ${k}`);
      if (before[k] !== v) { db.query("UPDATE settings SET value = ? WHERE key = ?").run(v, k); changed[k] = [before[k], v]; }
    }
    // Meldeintervall auch für laufende Dienste übernehmen:
    // neue Frist = letzte Meldung (bzw. Dienstbeginn) + neues Intervall, frühestens jetzt (keine rückwirkende Überfälligkeit).
    const now = clock.now();
    if (Object.keys(changed).length) {
      // Versionierung: jede Änderung bekommt eine neue Versionsnummer; Schichten merken sich die Version bei Beginn.
      const ver = Number(kvGet(db, "settings_version") ?? 1) + 1;
      kvSet(db, "settings_version", String(ver));
      for (const [k, [o, n]] of Object.entries(changed))
        db.query("INSERT INTO settings_history (version, key, old_value, new_value, admin_id, created_at) VALUES (?,?,?,?,?,?)").run(ver, k, o ?? null, n, admin.id, now);
      audit(db, now, admin, "settings.update", "settings", ver, { prev: Object.fromEntries(Object.entries(changed).map(([k, [o]]) => [k, o])), next: Object.fromEntries(Object.entries(changed).map(([k, [, n]]) => [k, n])), ctx });
    }
    // Meldeintervall auch für laufende Dienste übernehmen: betrifft nur das AKTUELLE offene Fenster,
    // bereits gespeicherte Meldungen/Verstöße bleiben unverändert.
    if (apply_running === true || apply_running === "1") {
      const st = getSettings(db);
      const iv = +st.checkin_interval_min;
      db.query(`UPDATE shifts SET interval_min = ?, warn_min = ?, critical_min = ?, next_due_at = MAX(COALESCE(last_checkin_at, started_at) + ? * 60000, ?)
                WHERE ended_at IS NULL`).run(iv, +st.warn_min || 3, +st.critical_after_min || 10, iv, now);
      audit(db, now, admin, "settings.apply_running", "settings", null, { next: { checkin_interval_min: iv }, description: "Auf laufende Schichten angewendet", ctx });
    }
  });
  if (Object.keys(changed).length || apply_running) toAdmins({ type: "settings" });
  return getSettings(db);
}

// ───────────────────────── Aufbewahrung ─────────────────────────

export function retentionCleanup(db: DB, clock: Clock, deleteFile: (name: string) => void) {
  const s = getSettings(db);
  const now = clock.now();
  const cut = now - (+s.retention_days) * 86_400_000;
  return tx(db, () => {
    const photos = db.query("SELECT photo_file FROM incidents WHERE created_at < ? AND status = 'Erledigt' AND photo_file IS NOT NULL").all(cut) as any[];
    const inc = db.query("DELETE FROM incidents WHERE created_at < ? AND status = 'Erledigt'").run(cut).changes;
    const ho = db.query("DELETE FROM handover_notes WHERE created_at < ?").run(cut).changes;
    db.query("UPDATE incidents SET shift_id = NULL WHERE shift_id IN (SELECT id FROM shifts WHERE ended_at IS NOT NULL AND ended_at < ?)").run(cut);
    for (const tbl of ["checkins", "acknowledgements", "notifications"])
      db.query(`DELETE FROM ${tbl} WHERE shift_id IN (SELECT id FROM shifts WHERE ended_at IS NOT NULL AND ended_at < ?)`).run(cut);
    db.query("UPDATE handover_notes SET shift_id = NULL WHERE shift_id IN (SELECT id FROM shifts WHERE ended_at IS NOT NULL AND ended_at < ?)").run(cut);
    const sh = db.query("DELETE FROM shifts WHERE ended_at IS NOT NULL AND ended_at < ?").run(cut).changes;
    db.query("DELETE FROM notifications WHERE created_at < ?").run(now - 7 * 86_400_000);
    // Mitarbeiter-Sitzungen nach 30 Tagen löschen; Admin-Sitzungen bleiben als Anmeldeverlauf bis zur Aufbewahrungsfrist
    db.query("DELETE FROM sessions WHERE expires_at < ? AND user_id IN (SELECT id FROM users WHERE role = 'guard')").run(now - 30 * 86_400_000);
    db.query("DELETE FROM sessions WHERE expires_at < ? AND ended_at IS NOT NULL AND ended_at < ?").run(cut, cut);
    db.query("DELETE FROM inbox WHERE read_at IS NOT NULL AND created_at < ?").run(now - 90 * 86_400_000);
    for (const p of photos) deleteFile(p.photo_file);
    const res = { incidents: inc, handover: ho, shifts: sh, photos: photos.length };
    return res;
  });
}

export { ApiError };
