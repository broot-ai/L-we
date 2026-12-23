// Lion Security – Fachlogik der Leitstelle.
// Alle Zeiten: UTC-Millisekunden (Server). Status werden ausschließlich hier berechnet.
import type { DB } from "./dbcore";
import { getSettings, tx, kvGet } from "./dbcore";
import type { Clock } from "./time";
import { bad, conflict, forbidden, notFound } from "./errors";
import { siteLabel, siteOrder } from "./sites";
import { audit, fullName, type ReqCtx } from "./audit";
import { notifyAdmins, notifyUser } from "./inbox";
import { toAdmins, toUser } from "./realtime";
import { hashPassword, verifyPassword } from "./password";
import { checkPasswordStrength, employeeNo, endSessions, normPhone } from "./auth";
import { PERMISSIONS, ROLES, permsOf, isSuper, type Permission } from "./perms";
import type { User } from "./services";

const MIN = 60_000;
export type LiveStatus = "SAFE" | "PENDING" | "OVERDUE" | "CRITICAL" | "OFFLINE";
const uuid = () => crypto.randomUUID();
export const violationNo = (id: number) => "V-" + String(id).padStart(5, "0");
export const objLabel = (s: { name?: string | null; code: string }) => (s.name ? s.name : siteLabel(s.code));

// ───────────────────────── Status ─────────────────────────

export function liveStatus(s: { ended_at: number | null; next_due_at: number | null; warn_min?: number; critical_min?: number }, now: number): LiveStatus {
  if (s.ended_at != null || s.next_due_at == null) return "OFFLINE";
  const due = s.next_due_at;
  if (now >= due + (s.critical_min ?? 10) * MIN) return "CRITICAL";
  if (now >= due) return "OVERDUE";
  if (due - now <= (s.warn_min ?? 3) * MIN) return "PENDING";
  return "SAFE";
}

// ───────────────────────── Verstöße (automatisch) ─────────────────────────

/** Für jedes abgelaufene Kontrollfenster genau einen Verstoß anlegen; Kritisch-Meldung einmal pro Fenster. Idempotent. */
export function ensureViolations(db: DB, now: number) {
  // Offene „verpasst“-Verstöße: Verspätung läuft weiter, solange die Schicht noch auf genau diese Frist wartet
  db.query(`UPDATE violations SET overdue_ms = ? - due_at, updated_at = ? WHERE type = 'missed_checkin' AND resolved_at IS NULL AND source = 'system'
            AND EXISTS (SELECT 1 FROM shifts s WHERE s.id = violations.shift_id AND s.ended_at IS NULL AND s.next_due_at = violations.due_at)`).run(now, now);
  const rows = db.query(`SELECT s.*, u.first_name, u.last_name, u.display_name, u.username, si.code, si.name AS site_name
                         FROM shifts s JOIN users u ON u.id = s.user_id JOIN sites si ON si.id = s.site_id
                         WHERE s.ended_at IS NULL AND s.next_due_at <= ?`).all(now) as any[];
  for (const s of rows) {
    const emp = fullName(s), obj = objLabel({ name: s.site_name, code: s.code });
    const r = db.query(`INSERT OR IGNORE INTO violations (uid, shift_id, user_id, site_id, type, due_at, occurred_at, overdue_ms, source, status, employee_name, object_label, created_at, updated_at)
                        VALUES (?,?,?,?,'missed_checkin',?,?,?,'system','new',?,?,?,?)`)
      .run(uuid(), s.id, s.user_id, s.site_id, s.next_due_at, s.next_due_at, now - s.next_due_at, emp, obj, now, now);
    if (r.changes) {
      const vid = Number(r.lastInsertRowid);
      db.query("INSERT INTO violation_events (violation_id, actor_id, kind, to_status, body, created_at) VALUES (?,NULL,'created','new',?,?)").run(vid, "Automatisch erkannt: Kontrollmeldung verpasst", now);
      notifyAdmins(db, now, "violations.view", { category: "violation", priority: "warning", title: `Überfällig: ${emp}`, body: `${obj} – Meldung seit ${hhmm(s.next_due_at)} offen`, entity_type: "violation", entity_id: String(vid), dedupe_key: `v-${vid}` });
      notifyUser(db, now, s.user_id, { category: "confirmation", priority: "warning", title: "Bestätigung überfällig", body: "Bitte sofort „Ich bin in Ordnung“ drücken.", dedupe_key: `ov-${s.id}-${s.next_due_at}` });
      toAdmins({ type: "violation", shift_id: s.id, violation_id: vid });
      toUser(s.user_id, { type: "status", status: "OVERDUE" });
    }
    if (now >= s.next_due_at + (s.critical_min ?? 10) * MIN) {
      const key = `crit-${s.id}-${s.next_due_at}`;
      const before = db.query("SELECT 1 FROM kv WHERE key = ?").get("sent:" + key);
      if (!before) {
        db.query("INSERT OR IGNORE INTO kv (key, value) VALUES (?, ?)").run("sent:" + key, String(now));
        notifyAdmins(db, now, "dashboard.view", { category: "critical", priority: "critical", title: `KRITISCH: ${emp}`, body: `${obj} – seit ${Math.round((now - s.next_due_at) / MIN)} min keine Meldung. Eingreifen erforderlich.`, entity_type: "shift", entity_id: String(s.id), dedupe_key: key });
        toAdmins({ type: "critical", shift_id: s.id });
      }
    }
  }
  return rows.length;
}

/** Nach einer Meldung: offenen Verstoß dieses Fensters ergänzen oder (falls zu spät und noch keiner da) „late_checkin“ anlegen. */
export function onCheckin(db: DB, now: number, shift: any, due: number, checkedAt: number, overdueMs: number) {
  if (overdueMs <= 0) return;
  const v = db.query("SELECT * FROM violations WHERE shift_id = ? AND due_at = ? AND source = 'system'").get(shift.id, due) as any;
  if (v) {
    db.query("UPDATE violations SET overdue_ms = ?, resolved_at = ?, updated_at = ? WHERE id = ?").run(overdueMs, checkedAt, now, v.id);
    db.query("INSERT INTO violation_events (violation_id, kind, body, created_at) VALUES (?, 'overdue_update', ?, ?)").run(v.id, `Meldung nachträglich eingegangen: ${Math.round(overdueMs / 1000)} s verspätet`, now);
  } else {
    const u = db.query("SELECT u.first_name, u.last_name, u.display_name, si.code, si.name AS site_name FROM users u, sites si WHERE u.id = ? AND si.id = ?").get(shift.user_id, shift.site_id) as any;
    const r = db.query(`INSERT OR IGNORE INTO violations (uid, shift_id, user_id, site_id, type, due_at, occurred_at, overdue_ms, resolved_at, source, status, employee_name, object_label, created_at, updated_at)
                        VALUES (?,?,?,?,'late_checkin',?,?,?,?,'system','new',?,?,?,?)`)
      .run(uuid(), shift.id, shift.user_id, shift.site_id, due, checkedAt, overdueMs, checkedAt, fullName(u), objLabel({ name: u?.site_name, code: u?.code ?? "" }), now, now);
    if (r.changes) {
      db.query("INSERT INTO violation_events (violation_id, kind, to_status, body, created_at) VALUES (?, 'created', 'new', ?, ?)").run(Number(r.lastInsertRowid), "Automatisch erkannt: verspätete Meldung", now);
      toAdmins({ type: "violation", shift_id: shift.id });
    }
  }
}

function createSystemViolation(db: DB, now: number, shift: any, type: "unauthorized_end" | "invalid_shift", comment: string, adminId?: number) {
  const u = db.query("SELECT u.first_name, u.last_name, u.display_name, si.code, si.name AS site_name FROM users u, sites si WHERE u.id = ? AND si.id = ?").get(shift.user_id, shift.site_id) as any;
  const r = db.query(`INSERT INTO violations (uid, shift_id, user_id, site_id, type, due_at, occurred_at, overdue_ms, source, created_by, comment, status, employee_name, object_label, created_at, updated_at)
                      VALUES (?,?,?,?,?,NULL,?,0,'system',?,?,'new',?,?,?,?)`)
    .run(uuid(), shift.id, shift.user_id, shift.site_id, type, now, adminId ?? null, comment, fullName(u), objLabel({ name: u?.site_name, code: u?.code ?? "" }), now, now);
  db.query("INSERT INTO violation_events (violation_id, actor_id, kind, to_status, body, created_at) VALUES (?,?, 'created', 'new', ?, ?)").run(Number(r.lastInsertRowid), adminId ?? null, comment, now);
  toAdmins({ type: "violation", shift_id: shift.id });
}

const hhmm = (ms: number) => new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }).format(ms);

/** Schicht endet ohne Meldung: Verspätung bis zum Schichtende festschreiben. */
export function freezeOpenViolation(db: DB, shiftId: number, endedAt: number) {
  db.query(`UPDATE violations SET overdue_ms = MAX(overdue_ms, ? - due_at) WHERE shift_id = ? AND type = 'missed_checkin' AND resolved_at IS NULL AND source = 'system'`).run(endedAt, shiftId);
}

// ───────────────────────── Live-Monitoring & Dashboard ─────────────────────────

const ACTIVE_SHIFTS = `SELECT s.*, u.first_name, u.last_name, u.display_name, u.username, u.phone AS user_phone, u.uid AS user_uid,
  si.code AS site_code, si.name AS site_name, si.uid AS site_uid
  FROM shifts s JOIN users u ON u.id = s.user_id JOIN sites si ON si.id = s.site_id`;

function liveRow(db: DB, s: any, now: number) {
  const status = liveStatus(s, now);
  const viol = (db.query("SELECT COUNT(*) n FROM violations WHERE shift_id = ?").get(s.id) as any).n;
  const ack = s.ended_at == null ? db.query(`SELECT a.created_at, a.comment, u.display_name AS admin_name FROM acknowledgements a JOIN users u ON u.id = a.admin_id WHERE a.shift_id = ? AND a.due_at = ? ORDER BY a.id DESC LIMIT 1`).get(s.id, s.next_due_at) : null;
  return {
    shift_id: s.id, shift_uid: s.uid, user_id: s.user_id, employee: s.worker_name || fullName(s), employee_no: employeeNo(s.user_id),
    phone: s.worker_phone || s.user_phone, site_id: s.site_id, object: objLabel({ name: s.site_name, code: s.site_code }), site_code: s.site_code,
    shift_type: s.shift_type, started_at: s.started_at, planned_end: s.planned_end, ended_at: s.ended_at, last_checkin_at: s.last_checkin_at,
    next_due_at: s.next_due_at, interval_min: s.interval_min, warn_min: s.warn_min, critical_min: s.critical_min,
    status, overdue_ms: s.next_due_at != null && now > s.next_due_at && s.ended_at == null ? now - s.next_due_at : 0,
    violations: viol, acknowledged: ack ?? null,
  };
}

export function liveMonitoring(db: DB, clock: Clock, f: { filter?: string; q?: string; site_id?: number }) {
  const now = clock.now();
  ensureViolations(db, now);
  const active = (db.query(`${ACTIVE_SHIFTS} WHERE s.ended_at IS NULL`).all() as any[]).map((s) => liveRow(db, s, now));
  const dayStart = startOfBerlinDay(now);
  const done = (db.query(`${ACTIVE_SHIFTS} WHERE s.ended_at IS NOT NULL AND s.ended_at >= ? ORDER BY s.ended_at DESC`).all(dayStart) as any[]).map((s) => ({ ...liveRow(db, s, now), status: "OFFLINE" as LiveStatus, completed: true }));
  let rows: any[] = [];
  switch (f.filter ?? "on_shift") {
    case "all": {
      const onShift = new Set(active.map((r) => r.user_id));
      const offline = (db.query("SELECT id, first_name, last_name, display_name, username, phone FROM users WHERE role = 'guard' AND status = 'active' ORDER BY last_name, first_name").all() as any[])
        .filter((u) => !onShift.has(u.id))
        .map((u) => ({ user_id: u.id, employee: fullName(u), employee_no: employeeNo(u.id), phone: u.phone, status: "OFFLINE", object: null, violations: 0, overdue_ms: 0 }));
      rows = [...active, ...offline]; break;
    }
    case "confirmed": rows = active.filter((r) => r.status === "SAFE"); break;
    case "pending": rows = active.filter((r) => r.status === "PENDING"); break;
    case "overdue": rows = active.filter((r) => r.status === "OVERDUE" || r.status === "CRITICAL"); break;
    case "critical": rows = active.filter((r) => r.status === "CRITICAL"); break;
    case "completed": rows = done; break;
    default: rows = active;
  }
  if (f.site_id) rows = rows.filter((r) => r.site_id === f.site_id);
  if (f.q) {
    const q = f.q.toLowerCase();
    rows = rows.filter((r) => [r.employee, r.employee_no, r.phone, r.object, r.site_code].some((x) => String(x ?? "").toLowerCase().includes(q)));
  }
  const rank: Record<string, number> = { CRITICAL: 0, OVERDUE: 1, PENDING: 2, SAFE: 3, OFFLINE: 4 };
  rows.sort((a, b) => rank[a.status] - rank[b.status] || b.overdue_ms - a.overdue_ms || (a.next_due_at ?? 0) - (b.next_due_at ?? 0) || String(a.employee).localeCompare(String(b.employee)));
  const count = (st: LiveStatus) => active.filter((r) => r.status === st).length;
  return { server_time: now, rows, counts: { on_shift: active.length, SAFE: count("SAFE"), PENDING: count("PENDING"), OVERDUE: count("OVERDUE"), CRITICAL: count("CRITICAL"), completed: done.length } };
}

export function startOfBerlinDay(ms: number) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(ms).map((x) => [x.type, x.value]));
  return ms - ((+p.hour * 60 + +p.minute) * 60 + +p.second) * 1000 - (ms % 1000);
}

export function dashboard(db: DB, clock: Clock) {
  const now = clock.now();
  const live = liveMonitoring(db, clock, { filter: "on_shift" });
  const dayStart = startOfBerlinDay(now);
  const n = (sql: string, ...p: any[]) => (db.query(sql).get(...p) as any).n as number;
  const critical = live.rows.filter((r) => r.status === "CRITICAL" || r.status === "OVERDUE");
  return {
    server_time: now,
    cards: {
      total_employees: n("SELECT COUNT(*) n FROM users WHERE role = 'guard' AND status = 'active'"),
      pending_approval: n("SELECT COUNT(*) n FROM users WHERE role = 'guard' AND status = 'pending'"),
      active_shifts: live.counts.on_shift,
      active_objects: new Set(live.rows.map((r) => r.site_id)).size,
      total_objects: n("SELECT COUNT(*) n FROM sites WHERE status = 'active'"),
      confirmed: live.counts.SAFE,
      pending: live.counts.PENDING,
      overdue: live.counts.OVERDUE + live.counts.CRITICAL,
      critical: live.counts.CRITICAL,
      violations_today: n("SELECT COUNT(*) n FROM violations WHERE occurred_at >= ?", dayStart),
      completed_today: n("SELECT COUNT(*) n FROM shifts WHERE ended_at IS NOT NULL AND ended_at >= ? AND status = 'completed'", dayStart),
    },
    critical_events: critical,
    live: live.rows.slice(0, 12),
    recent_violations: listViolations(db, { limit: 8 }).rows,
    last_tick_at: Number(kvGet(db, "last_tick_at") ?? 0) || null,
  };
}

// ───────────────────────── Mitarbeiter ─────────────────────────

export function employeeStats(db: DB, userId: number, now: number, from = 0, to = Infinity) {
  const toV = Number.isFinite(to) ? to : 8.64e15;
  const sh = db.query("SELECT COUNT(*) n, COALESCE(SUM(COALESCE(ended_at, ?) - started_at), 0) ms, COUNT(DISTINCT site_id) objs FROM shifts WHERE user_id = ? AND started_at >= ? AND started_at < ? AND status <> 'invalid'")
    .get(now, userId, from, toV) as any;
  const ci = db.query("SELECT COUNT(*) n, COALESCE(SUM(overdue_ms = 0), 0) ontime, COALESCE(AVG(CASE WHEN overdue_ms > 0 THEN overdue_ms END), 0) avg_late FROM checkins WHERE user_id = ? AND checked_at >= ? AND checked_at < ?")
    .get(userId, from, toV) as any;
  const v = db.query("SELECT COUNT(*) n, COALESCE(SUM(type = 'missed_checkin'), 0) missed FROM violations WHERE user_id = ? AND occurred_at >= ? AND occurred_at < ?").get(userId, from, toV) as any;
  return {
    total_shifts: sh.n, total_ms: sh.ms, objects_worked: sh.objs,
    confirmations: ci.n, ontime: ci.ontime, punctuality: ci.n ? Math.round((ci.ontime / ci.n) * 1000) / 10 : null,
    avg_delay_ms: Math.round(ci.avg_late), violations: v.n, missed: v.missed,
  };
}

const EMP_COLS = "id, uid, username, first_name, last_name, display_name, phone, phone_verified, status, source, created_at, last_activity_at, must_change_pw";

export function listEmployees(db: DB, clock: Clock, f: { status?: string; q?: string; site_id?: number }) {
  const now = clock.now();
  const w = ["role = 'guard'"]; const p: any[] = [];
  if (f.status) { w.push("status = ?"); p.push(f.status); } else w.push("status <> 'archived'");
  let rows = db.query(`SELECT ${EMP_COLS} FROM users WHERE ${w.join(" AND ")} ORDER BY (status = 'pending') DESC, last_name, first_name`).all(...p) as any[];
  if (f.site_id) {
    const ids = new Set((db.query("SELECT user_id FROM employee_object_assignments WHERE site_id = ? AND unassigned_at IS NULL").all(f.site_id) as any[]).map((r) => r.user_id));
    rows = rows.filter((r) => ids.has(r.id));
  }
  if (f.q) { const q = f.q.toLowerCase(); rows = rows.filter((r) => [fullName(r), r.phone, employeeNo(r.id), r.username].some((x) => String(x ?? "").toLowerCase().includes(q))); }
  const active = new Map((db.query("SELECT user_id, id FROM shifts WHERE ended_at IS NULL").all() as any[]).map((r) => [r.user_id, r.id]));
  return rows.map((r) => {
    const st = employeeStats(db, r.id, now);
    return { ...r, name: fullName(r), employee_no: employeeNo(r.id), total_shifts: st.total_shifts, total_ms: st.total_ms, total_violations: st.violations, punctuality: st.punctuality, on_shift: active.has(r.id) };
  });
}

export function getEmployee(db: DB, clock: Clock, id: number) {
  const now = clock.now();
  const u = db.query(`SELECT ${EMP_COLS} FROM users WHERE id = ? AND role = 'guard'`).get(id) as any;
  if (!u) throw notFound("Mitarbeiter nicht gefunden.");
  const assignments = db.query(`SELECT a.id, a.site_id, a.assigned_at, si.code, si.name, si.status FROM employee_object_assignments a JOIN sites si ON si.id = a.site_id
                                WHERE a.user_id = ? AND a.unassigned_at IS NULL ORDER BY si.code`).all(id) as any[];
  const shifts = (db.query(`${ACTIVE_SHIFTS} WHERE s.user_id = ? ORDER BY s.started_at DESC LIMIT 200`).all(id) as any[]).map((s) => ({ ...liveRow(db, s, now), status_db: s.status }));
  const confirmations = db.query(`SELECT c.id, c.shift_id, c.due_at, c.checked_at, c.overdue_ms, si.code AS site_code, si.name AS site_name FROM checkins c JOIN shifts s ON s.id = c.shift_id JOIN sites si ON si.id = s.site_id
                                  WHERE c.user_id = ? ORDER BY c.checked_at DESC LIMIT 300`).all(id) as any[];
  const violations = listViolations(db, { user_id: id, limit: 200 }).rows;
  const comments = db.query(`SELECT c.*, COALESCE(a.first_name || ' ' || a.last_name, a.display_name) AS author, h.display_name AS handed_name FROM dispatcher_comments c JOIN users a ON a.id = c.author_id LEFT JOIN users h ON h.id = c.handed_to WHERE c.user_id = ? ORDER BY c.id DESC LIMIT 100`).all(id);
  const activity = db.query(`SELECT * FROM admin_activity_logs WHERE entity_type = 'employee' AND entity_id = ? ORDER BY id DESC LIMIT 100`).all(String(id));
  return {
    employee: { ...u, name: fullName(u), employee_no: employeeNo(u.id) }, stats: employeeStats(db, id, now),
    assignments: assignments.map((a) => ({ ...a, label: objLabel(a) })), shifts, confirmations: confirmations.map((c) => ({ ...c, object: objLabel({ name: c.site_name, code: c.site_code }) })),
    violations, comments, activity,
  };
}

export async function createEmployee(db: DB, clock: Clock, admin: User, input: any, ctx: ReqCtx) {
  const now = clock.now();
  const first = String(input.first_name ?? "").trim(), last = String(input.last_name ?? "").trim();
  if (first.length < 2 || last.length < 2) throw bad("name", "Bitte Vor- und Nachnamen eingeben.");
  const phone = normPhone(input.phone ?? "");
  if (!/^\+\d{8,15}$/.test(phone)) throw bad("phone", "Bitte eine gültige Telefonnummer eingeben.");
  if (db.query("SELECT 1 FROM users WHERE phone = ?").get(phone)) throw conflict("phone_taken", "Diese Telefonnummer ist bereits vergeben.");
  checkPasswordStrength(input.password);
  const username = String(input.username ?? "").trim() || "m" + phone.replace(/\D/g, "");
  if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) throw bad("username", "Benutzername: 3–40 Zeichen, Buchstaben/Ziffern/._-");
  if (db.query("SELECT 1 FROM users WHERE username = ? COLLATE NOCASE").get(username)) throw conflict("username_taken", "Benutzername existiert bereits.");
  const r = db.query(`INSERT INTO users (username, display_name, password_hash, role, active, must_change_pw, created_at, uid, first_name, last_name, phone, status, source, updated_at)
                      VALUES (?,?,?,'guard',1,1,?,?,?,?,?,'active','admin',?)`)
    .run(username, `${first} ${last}`, await hashPassword(input.password), now, uuid(), first, last, phone, now);
  const id = Number(r.lastInsertRowid);
  audit(db, now, admin, "employee.create", "employee", id, { next: { first, last, phone, username }, ctx });
  if (Array.isArray(input.site_ids)) for (const sid of input.site_ids) assign(db, clock, admin, id, Number(sid), ctx, true);
  return { id, employee_no: employeeNo(id) };
}

export function updateEmployee(db: DB, clock: Clock, admin: User, id: number, input: any, ctx: ReqCtx) {
  const now = clock.now();
  const u = db.query(`SELECT ${EMP_COLS} FROM users WHERE id = ? AND role = 'guard'`).get(id) as any;
  if (!u) throw notFound("Mitarbeiter nicht gefunden.");
  const prev: any = {}, next: any = {};
  const set = (k: string, v: unknown) => { prev[k] = u[k]; next[k] = v; db.query(`UPDATE users SET ${k} = ?, updated_at = ? WHERE id = ?`).run(v as any, now, id); };
  if (input.first_name !== undefined) { const v = String(input.first_name).trim(); if (v.length < 2) throw bad("first_name", "Vorname zu kurz."); set("first_name", v); }
  if (input.last_name !== undefined) { const v = String(input.last_name).trim(); if (v.length < 2) throw bad("last_name", "Nachname zu kurz."); set("last_name", v); }
  if (input.phone !== undefined) {
    const v = normPhone(input.phone);
    if (!/^\+\d{8,15}$/.test(v)) throw bad("phone", "Ungültige Telefonnummer.");
    if (db.query("SELECT 1 FROM users WHERE phone = ? AND id <> ?").get(v, id)) throw conflict("phone_taken", "Telefonnummer bereits vergeben.");
    set("phone", v);
  }
  if (Object.keys(next).length) {
    const cur = db.query("SELECT first_name, last_name FROM users WHERE id = ?").get(id) as any;
    db.query("UPDATE users SET display_name = ? WHERE id = ?").run(`${cur.first_name ?? ""} ${cur.last_name ?? ""}`.trim(), id);
    audit(db, now, admin, "employee.update", "employee", id, { prev, next, ctx });
  }
  return { ok: true };
}

/** Statuswechsel: approve (pending→active), suspend, restore, archive. Sperre/Archiv beendet alle Sitzungen. */
export function setEmployeeStatus(db: DB, clock: Clock, admin: User, id: number, action: string, reason: string | undefined, ctx: ReqCtx) {
  const now = clock.now();
  const u = db.query("SELECT id, status, first_name, last_name, display_name FROM users WHERE id = ? AND role = 'guard'").get(id) as any;
  if (!u) throw notFound("Mitarbeiter nicht gefunden.");
  const map: Record<string, [string[], string]> = {
    approve: [["pending"], "active"], suspend: [["active", "pending"], "suspended"], restore: [["suspended", "archived"], "active"], archive: [["active", "suspended", "pending"], "archived"],
  };
  const m = map[action];
  if (!m) throw bad("action", "Unbekannte Aktion.");
  if (!m[0].includes(u.status)) throw conflict("bad_status", `Aktion „${action}“ ist im Status „${u.status}“ nicht möglich.`);
  if ((action === "archive" || action === "suspend") && db.query("SELECT 1 FROM shifts WHERE user_id = ? AND ended_at IS NULL").get(id))
    throw conflict("active_shift", "Mitarbeiter ist im Dienst. Bitte zuerst die Schicht beenden.");
  db.query("UPDATE users SET status = ?, active = ?, updated_at = ? WHERE id = ?").run(m[1], m[1] === "active" ? 1 : 0, now, id);
  if (m[1] !== "active") endSessions(db, now, id, "security_revocation");
  audit(db, now, admin, `employee.${action}`, "employee", id, { prev: { status: u.status }, next: { status: m[1] }, description: reason, ctx });
  const msg: Record<string, string> = { approve: "Ihr Konto wurde freigegeben. Sie können jetzt Dienste anmelden.", suspend: "Ihr Konto wurde gesperrt.", restore: "Ihr Konto ist wieder aktiv.", archive: "Ihr Konto wurde archiviert." };
  notifyUser(db, now, id, { category: "employee", priority: action === "approve" || action === "restore" ? "info" : "warning", title: action === "approve" ? "Konto freigegeben" : "Kontostatus geändert", body: msg[action] });
  toAdmins({ type: "employee", user_id: id });
  toUser(id, { type: "account", status: m[1] });
  return { ok: true, status: m[1] };
}

export async function resetEmployeePassword(db: DB, clock: Clock, admin: User, id: number, password: string, ctx: ReqCtx) {
  assertNotShared(db, id, "Das Passwort des gemeinsamen Leitstellen-Kontos ist fest und kann nicht geändert werden.");
  const u = db.query("SELECT id, role, admin_role FROM users WHERE id = ?").get(id) as any;
  if (!u) throw notFound();
  if (u.role === "admin" && u.admin_role === "super_admin" && !isSuper(admin as any)) throw forbidden("Nur ein Super Admin kann das Passwort eines Super Admins zurücksetzen.");
  checkPasswordStrength(password);
  const now = clock.now();
  db.query("UPDATE users SET password_hash = ?, must_change_pw = 1, updated_at = ? WHERE id = ?").run(await hashPassword(password), now, id);
  endSessions(db, now, id, "security_revocation");
  audit(db, now, admin, u.role === "admin" ? "admin.password_reset" : "employee.password_reset", u.role === "admin" ? "admin" : "employee", id, { ctx });
  return { ok: true };
}

export function assign(db: DB, clock: Clock, admin: User, userId: number, siteId: number, ctx: ReqCtx, quiet = false) {
  const now = clock.now();
  if (!db.query("SELECT 1 FROM users WHERE id = ? AND role = 'guard'").get(userId)) throw notFound("Mitarbeiter nicht gefunden.");
  if (!db.query("SELECT 1 FROM sites WHERE id = ?").get(siteId)) throw notFound("Objekt nicht gefunden.");
  const r = db.query("INSERT OR IGNORE INTO employee_object_assignments (user_id, site_id, assigned_at, assigned_by) VALUES (?,?,?,?)").run(userId, siteId, now, admin.id);
  if (r.changes) audit(db, now, admin, "employee.assign", "employee", userId, { next: { site_id: siteId }, ctx });
  if (!quiet && r.changes) toUser(userId, { type: "assignments" });
  return { ok: true, changed: r.changes > 0 };
}

export function unassign(db: DB, clock: Clock, admin: User, userId: number, siteId: number, ctx: ReqCtx) {
  const now = clock.now();
  const r = db.query("UPDATE employee_object_assignments SET unassigned_at = ?, unassigned_by = ? WHERE user_id = ? AND site_id = ? AND unassigned_at IS NULL").run(now, admin.id, userId, siteId);
  if (r.changes) { audit(db, now, admin, "employee.unassign", "employee", userId, { prev: { site_id: siteId }, ctx }); toUser(userId, { type: "assignments" }); }
  return { ok: true };
}

/** Objekte, auf denen sich ein Mitarbeiter anmelden darf. */
export function allowedSites(db: DB, userId: number) {
  const st = getSettings(db);
  if (st.require_assignment === "0") return db.query("SELECT id, code, name FROM sites WHERE status = 'active' ORDER BY code").all() as any[];
  return db.query(`SELECT si.id, si.code, si.name FROM employee_object_assignments a JOIN sites si ON si.id = a.site_id
                   WHERE a.user_id = ? AND a.unassigned_at IS NULL AND si.status = 'active' ORDER BY si.code`).all(userId) as any[];
}

/** Objects a worker may pick himself (registration / first choice): all active sites. */
export function selectableSites(db: DB) {
  return db.query("SELECT id, code, name FROM sites WHERE status = 'active' ORDER BY code").all() as any[];
}

/**
 * Worker picks his own objects – at registration or, if he has none yet, on the start screen.
 * Never replaces assignments made by the Leitstelle (only allowed while he has none).
 */
/** Checks a site choice before anything is written (registration must not leave a half-created account). */
export function validateSiteIds(db: DB, ids: unknown): number[] {
  const list = Array.isArray(ids) ? [...new Set(ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];
  if (!list.length) throw bad("site_ids", "Bitte mindestens ein Objekt wählen.");
  if (list.length > 30) throw bad("site_ids", "Zu viele Objekte gewählt.");
  const valid = new Set(selectableSites(db).map((s) => s.id));
  if (list.some((id) => !valid.has(id))) throw bad("site_ids", "Unbekanntes oder inaktives Objekt.");
  return list;
}

export function selfAssignSites(db: DB, now: number, userId: number, ids: unknown) {
  const list = validateSiteIds(db, ids);
  const has = (db.query("SELECT COUNT(*) n FROM employee_object_assignments WHERE user_id = ? AND unassigned_at IS NULL").get(userId) as any).n;
  if (has) throw conflict("already_assigned", "Ihre Objekte wurden bereits festgelegt. Änderungen nur über die Leitstelle.");
  for (const id of list) db.query("INSERT OR IGNORE INTO employee_object_assignments (user_id, site_id, assigned_at, assigned_by) VALUES (?,?,?,?)").run(userId, id, now, userId);
  return (db.query(`SELECT si.name FROM employee_object_assignments a JOIN sites si ON si.id = a.site_id WHERE a.user_id = ? AND a.unassigned_at IS NULL ORDER BY si.code`).all(userId) as any[]).map((r) => r.name);
}

export function addDispatcherComment(db: DB, clock: Clock, admin: User, userId: number, input: { body: string; shift_id?: number; handed_to?: number }, ctx: ReqCtx) {
  const now = clock.now();
  const b = String(input.body ?? "").trim();
  if (b.length < 2) throw bad("body", "Bitte einen Kommentar eingeben.");
  let handed: any = null;
  if (input.handed_to) {
    handed = db.query("SELECT id, display_name FROM users WHERE id = ? AND role = 'admin' AND status = 'active'").get(input.handed_to);
    if (!handed) throw bad("handed_to", "Disponent nicht gefunden.");
  }
  const r = db.query("INSERT INTO dispatcher_comments (user_id, shift_id, author_id, body, handed_to, created_at) VALUES (?,?,?,?,?,?)").run(userId, input.shift_id ?? null, admin.id, b.slice(0, 2000), handed?.id ?? null, now);
  audit(db, now, admin, handed ? "comment.handover" : "comment.add", "employee", userId, { next: { body: b, handed_to: handed?.id ?? null, shift_id: input.shift_id ?? null }, ctx });
  if (handed) {
    const emp = db.query("SELECT first_name, last_name, display_name FROM users WHERE id = ?").get(userId) as any;
    notifyUser(db, now, handed.id, { category: "admin", priority: "warning", title: `Übergeben: ${fullName(emp)}`, body: `${fullName(admin as any)}: ${b.slice(0, 200)}`, entity_type: "employee", entity_id: String(userId) });
  }
  toAdmins({ type: "comment", user_id: userId });
  return { id: Number(r.lastInsertRowid) };
}

// ───────────────────────── Objekte ─────────────────────────

const SITE_COLS = "id, uid, code, name, address, city, description, contact_name, contact_phone, status, created_at, updated_at";

export function listObjects(db: DB, clock: Clock, f: { status?: string; q?: string }) {
  const now = clock.now();
  let rows = db.query(`SELECT ${SITE_COLS} FROM sites ${f.status ? "WHERE status = ?" : ""}`).all(...(f.status ? [f.status] : [])) as any[];
  if (f.q) { const q = f.q.toLowerCase(); rows = rows.filter((r) => [r.code, r.name, r.city, r.address, siteLabel(r.code)].some((x) => String(x ?? "").toLowerCase().includes(q))); }
  rows.sort((a, b) => (a.status === "active" ? 0 : 1) - (b.status === "active" ? 0 : 1) || siteOrder(a.code).localeCompare(siteOrder(b.code)));
  const active = db.query(`${ACTIVE_SHIFTS} WHERE s.ended_at IS NULL`).all() as any[];
  return rows.map((r) => {
    const here = active.filter((s) => s.site_id === r.id).map((s) => liveStatus(s, now));
    const n = (sql: string) => (db.query(sql).get(r.id) as any).n;
    return {
      ...r, label: objLabel(r),
      assigned: n("SELECT COUNT(*) n FROM employee_object_assignments WHERE site_id = ? AND unassigned_at IS NULL"),
      on_site: here.length, pending: here.filter((x) => x === "PENDING").length, problems: here.filter((x) => x === "OVERDUE" || x === "CRITICAL").length,
      violations: n("SELECT COUNT(*) n FROM violations WHERE site_id = ?"), shifts_total: n("SELECT COUNT(*) n FROM shifts WHERE site_id = ?"),
    };
  });
}

export function getObject(db: DB, clock: Clock, id: number) {
  const now = clock.now();
  const o = db.query(`SELECT ${SITE_COLS} FROM sites WHERE id = ?`).get(id) as any;
  if (!o) throw notFound("Objekt nicht gefunden.");
  const assigned = db.query(`SELECT u.id, u.first_name, u.last_name, u.display_name, u.phone, u.status, a.assigned_at FROM employee_object_assignments a JOIN users u ON u.id = a.user_id
                             WHERE a.site_id = ? AND a.unassigned_at IS NULL ORDER BY u.last_name`).all(id) as any[];
  const now_on = (db.query(`${ACTIVE_SHIFTS} WHERE s.ended_at IS NULL AND s.site_id = ?`).all(id) as any[]).map((s) => liveRow(db, s, now));
  const history = (db.query(`${ACTIVE_SHIFTS} WHERE s.site_id = ? AND s.ended_at IS NOT NULL ORDER BY s.started_at DESC LIMIT 100`).all(id) as any[]).map((s) => ({ ...liveRow(db, s, now), status_db: s.status }));
  const violations = listViolations(db, { site_id: id, limit: 100 }).rows;
  const st = db.query("SELECT COUNT(*) n, COALESCE(SUM(COALESCE(ended_at, ?) - started_at), 0) ms, COUNT(DISTINCT user_id) people FROM shifts WHERE site_id = ? AND status <> 'invalid'").get(now, id) as any;
  const ci = db.query("SELECT COUNT(*) n, COALESCE(SUM(c.overdue_ms = 0), 0) ontime FROM checkins c JOIN shifts s ON s.id = c.shift_id WHERE s.site_id = ?").get(id) as any;
  return {
    object: { ...o, label: objLabel(o) },
    assigned: assigned.map((u) => ({ ...u, name: fullName(u), employee_no: employeeNo(u.id) })),
    on_site: now_on, pending: now_on.filter((r) => r.status === "PENDING"), problems: now_on.filter((r) => r.status === "OVERDUE" || r.status === "CRITICAL"),
    history, violations,
    stats: { shifts: st.n, hours_ms: st.ms, people: st.people, confirmations: ci.n, punctuality: ci.n ? Math.round((ci.ontime / ci.n) * 1000) / 10 : null, violations: violations.length },
  };
}

const OBJ_FIELDS = ["name", "address", "city", "description", "contact_name", "contact_phone"] as const;

export function createObject(db: DB, clock: Clock, admin: User, input: any, ctx: ReqCtx) {
  const now = clock.now();
  const code = String(input.code ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9-]{2,20}$/.test(code)) throw bad("code", "Objekt-Code: 2–20 Zeichen A–Z, 0–9, - (z. B. HAUS-9)");
  if (db.query("SELECT 1 FROM sites WHERE code = ?").get(code)) throw conflict("code_taken", "Objekt-Code existiert bereits.");
  const vals = OBJ_FIELDS.map((k) => (input[k] == null ? null : String(input[k]).trim().slice(0, 300) || null));
  const r = db.query(`INSERT INTO sites (code, active, created_at, uid, ${OBJ_FIELDS.join(", ")}, status, updated_at) VALUES (?,1,?,?,${OBJ_FIELDS.map(() => "?").join(",")},'active',?)`)
    .run(code, now, uuid(), ...vals, now);
  const id = Number(r.lastInsertRowid);
  audit(db, now, admin, "object.create", "object", id, { next: { code, ...Object.fromEntries(OBJ_FIELDS.map((k, i) => [k, vals[i]])) }, ctx });
  toAdmins({ type: "object", site_id: id });
  return { id };
}

export function updateObject(db: DB, clock: Clock, admin: User, id: number, input: any, ctx: ReqCtx) {
  const now = clock.now();
  const o = db.query(`SELECT ${SITE_COLS} FROM sites WHERE id = ?`).get(id) as any;
  if (!o) throw notFound("Objekt nicht gefunden.");
  const prev: any = {}, next: any = {};
  for (const k of OBJ_FIELDS) if (input[k] !== undefined) {
    const v = input[k] == null ? null : String(input[k]).trim().slice(0, 300) || null;
    if (v !== o[k]) { prev[k] = o[k]; next[k] = v; db.query(`UPDATE sites SET ${k} = ? WHERE id = ?`).run(v, id); }
  }
  if (input.status !== undefined && input.status !== o.status) {
    if (!["active", "inactive", "maintenance"].includes(input.status)) throw bad("status", "Ungültiger Status.");
    prev.status = o.status; next.status = input.status;
    db.query("UPDATE sites SET status = ?, active = ? WHERE id = ?").run(input.status, input.status === "active" ? 1 : 0, id);
  }
  if (!Object.keys(next).length) return { ok: true };
  db.query("UPDATE sites SET updated_at = ? WHERE id = ?").run(now, id);
  audit(db, now, admin, next.status === "inactive" ? "object.deactivate" : "object.update", "object", id, { prev, next, ctx });
  toAdmins({ type: "object", site_id: id });
  return { ok: true };
}

// ───────────────────────── Schichten ─────────────────────────

export interface ShiftFilter { user_id?: number; site_id?: number; status?: string; from?: number; to?: number; q?: string; limit?: number; offset?: number }

export function listShifts(db: DB, clock: Clock, f: ShiftFilter) {
  const now = clock.now();
  const w: string[] = []; const p: any[] = [];
  if (f.user_id) { w.push("s.user_id = ?"); p.push(f.user_id); }
  if (f.site_id) { w.push("s.site_id = ?"); p.push(f.site_id); }
  if (f.status) { w.push("s.status = ?"); p.push(f.status); }
  if (f.from) { w.push("s.started_at >= ?"); p.push(f.from); }
  if (f.to) { w.push("s.started_at < ?"); p.push(f.to); }
  if (f.q) { w.push("(u.first_name LIKE ? OR u.last_name LIKE ? OR s.worker_name LIKE ? OR si.code LIKE ? OR si.name LIKE ?)"); const q = `%${f.q}%`; p.push(q, q, q, q, q); }
  const where = w.length ? "WHERE " + w.join(" AND ") : "";
  const total = (db.query(`SELECT COUNT(*) n FROM shifts s JOIN users u ON u.id = s.user_id JOIN sites si ON si.id = s.site_id ${where}`).get(...p) as any).n;
  const rows = (db.query(`${ACTIVE_SHIFTS} ${where} ORDER BY s.started_at DESC LIMIT ? OFFSET ?`).all(...p, Math.min(f.limit ?? 50, 2000), f.offset ?? 0) as any[]).map((s) => {
    const c = db.query("SELECT COUNT(*) n FROM checkins WHERE shift_id = ?").get(s.id) as any;
    return { ...liveRow(db, s, now), status_db: s.status, source: s.source, planned_ms: s.planned_end - s.planned_start, actual_ms: (s.ended_at ?? now) - s.started_at, confirmations: c.n, invalid_reason: s.invalid_reason, close_reason: s.close_reason };
  });
  return { total, rows };
}

export function shiftFull(db: DB, clock: Clock, id: number) {
  const now = clock.now();
  const s = db.query(`${ACTIVE_SHIFTS} WHERE s.id = ?`).get(id) as any;
  if (!s) throw notFound("Schicht nicht gefunden.");
  return {
    shift: { ...liveRow(db, s, now), status_db: s.status, source: s.source, invalid_reason: s.invalid_reason, close_reason: s.close_reason, settings_version: s.settings_version, planned_start: s.planned_start },
    confirmations: db.query("SELECT due_at, checked_at, overdue_ms FROM checkins WHERE shift_id = ? ORDER BY checked_at").all(id),
    violations: listViolations(db, { shift_id: id, limit: 100 }).rows,
    adjustments: db.query(`SELECT a.*, COALESCE(u.first_name || ' ' || u.last_name, u.display_name) AS admin_name FROM shift_adjustments a JOIN users u ON u.id = a.admin_id WHERE a.shift_id = ? ORDER BY a.id`).all(id),
    acknowledgements: db.query(`SELECT a.due_at, a.comment, a.created_at, u.display_name AS admin_name FROM acknowledgements a JOIN users u ON u.id = a.admin_id WHERE a.shift_id = ? ORDER BY a.id`).all(id),
  };
}

/** Manuelle Schicht durch die Leitstelle (z. B. Nachtrag). Mit Ende → completed; ohne Ende → aktiv mit Kontrollfristen. */
export function createShiftManual(db: DB, clock: Clock, admin: User, input: any, ctx: ReqCtx) {
  const now = clock.now();
  const userId = Number(input.user_id), siteId = Number(input.site_id);
  const start = Number(input.started_at), end = input.ended_at ? Number(input.ended_at) : null;
  const reason = String(input.reason ?? "").trim();
  if (!db.query("SELECT 1 FROM users WHERE id = ? AND role = 'guard' AND status = 'active'").get(userId)) throw bad("user_id", "Mitarbeiter nicht gefunden oder nicht aktiv.");
  if (!db.query("SELECT 1 FROM sites WHERE id = ?").get(siteId)) throw bad("site_id", "Objekt nicht gefunden.");
  if (!Number.isFinite(start) || start > now + MIN) throw bad("started_at", "Beginn fehlt oder liegt in der Zukunft.");
  if (end != null && (!Number.isFinite(end) || end <= start || end > now + MIN)) throw bad("ended_at", "Ende muss nach dem Beginn und nicht in der Zukunft liegen.");
  if (reason.length < 3) throw bad("reason", "Bitte einen Grund angeben.");
  const st = getSettings(db);
  const iv = Math.max(1, +st.checkin_interval_min || 15);
  return tx(db, () => {
    if (end == null && db.query("SELECT 1 FROM shifts WHERE user_id = ? AND ended_at IS NULL").get(userId)) throw conflict("shift_open", "Der Mitarbeiter hat bereits eine aktive Schicht.");
    const u = db.query("SELECT first_name, last_name, display_name, phone FROM users WHERE id = ?").get(userId) as any;
    const type = input.shift_type === "night" ? "night" : "day";
    const r = db.query(`INSERT INTO shifts (user_id, site_id, shift_type, started_at, planned_start, planned_end, interval_min, next_due_at, ended_at, end_reason, worker_name, worker_phone,
                        uid, status, warn_min, critical_min, settings_version, source, created_by, closed_by, close_reason)
                        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'admin', ?, ?, ?)`)
      .run(userId, siteId, type, start, start, end ?? start + 12 * 3_600_000, iv, end == null ? Math.max(start + iv * MIN, now) : null, end, end == null ? null : "admin",
        fullName(u), u.phone, uuid(), end == null ? "active" : "completed", +st.warn_min || 3, +st.critical_after_min || 10, Number(kvGet(db, "settings_version") ?? 1),
        admin.id, end == null ? null : admin.id, end == null ? null : reason);
    const id = Number(r.lastInsertRowid);
    audit(db, now, admin, "shift.create", "shift", id, { next: { user_id: userId, site_id: siteId, started_at: start, ended_at: end }, description: reason, ctx });
    toAdmins({ type: "shift", shift_id: id }); toUser(userId, { type: "shift" });
    return { id };
  });
}

/** Korrektur von Beginn/Ende mit Pflicht-Grund. Original bleibt in shift_adjustments erhalten. */
export function adjustShift(db: DB, clock: Clock, admin: User, id: number, input: any, ctx: ReqCtx) {
  const now = clock.now();
  const reason = String(input.reason ?? "").trim();
  if (reason.length < 3) throw bad("reason", "Bitte einen Grund angeben.");
  const field = String(input.field);
  if (!["started_at", "ended_at"].includes(field)) throw bad("field", "Nur Beginn oder Ende können korrigiert werden.");
  const val = Number(input.value);
  return tx(db, () => {
    const s = db.query("SELECT * FROM shifts WHERE id = ?").get(id) as any;
    if (!s) throw notFound("Schicht nicht gefunden.");
    if (!Number.isFinite(val) || val > now + MIN) throw bad("value", "Ungültige Zeit.");
    if (field === "ended_at" && (s.ended_at == null || val <= s.started_at)) throw bad("value", "Ende muss nach dem Beginn liegen (nur bei beendeten Schichten).");
    if (field === "started_at" && val >= (s.ended_at ?? now)) throw bad("value", "Beginn muss vor dem Ende liegen.");
    db.query("INSERT INTO shift_adjustments (shift_id, admin_id, field, old_value, new_value, reason, created_at) VALUES (?,?,?,?,?,?,?)").run(id, admin.id, field, String(s[field]), String(val), reason, now);
    db.query(`UPDATE shifts SET ${field} = ? WHERE id = ?`).run(val, id);
    audit(db, now, admin, "shift.adjust", "shift", id, { prev: { [field]: s[field] }, next: { [field]: val }, description: reason, ctx });
    toAdmins({ type: "shift", shift_id: id });
    return shiftFull(db, clock, id);
  });
}

export function invalidateShift(db: DB, clock: Clock, admin: User, id: number, reason: string, ctx: ReqCtx) {
  const now = clock.now();
  const r = String(reason ?? "").trim();
  if (r.length < 3) throw bad("reason", "Bitte einen Grund angeben.");
  return tx(db, () => {
    const s = db.query("SELECT * FROM shifts WHERE id = ?").get(id) as any;
    if (!s) throw notFound("Schicht nicht gefunden.");
    if (s.status === "invalid") throw conflict("already_invalid", "Schicht ist bereits als ungültig markiert.");
    if (s.ended_at == null) { ensureViolations(db, now); freezeOpenViolation(db, s.id, now); }
    db.query("UPDATE shifts SET status = 'invalid', invalid_reason = ?, ended_at = COALESCE(ended_at, ?), end_reason = COALESCE(end_reason, 'admin'), closed_by = COALESCE(closed_by, ?), next_due_at = NULL WHERE id = ?").run(r, now, admin.id, id);
    createSystemViolation(db, now, s, "invalid_shift", `Schicht als ungültig markiert: ${r}`, admin.id);
    audit(db, now, admin, "shift.invalidate", "shift", id, { prev: { status: s.status }, next: { status: "invalid" }, description: r, ctx });
    toAdmins({ type: "shift", shift_id: id }); toUser(s.user_id, { type: "shift" });
    return shiftFull(db, clock, id);
  });
}

/** Wird vom bestehenden „Schicht schließen“ aufgerufen: Status interrupted + Verstoß „unauthorized_end“. */
export function onAdminClose(db: DB, now: number, admin: User, s: any, reason: string, ctx: ReqCtx) {
  ensureViolations(db, now); freezeOpenViolation(db, s.id, now);
  db.query("UPDATE shifts SET status = 'interrupted' WHERE id = ?").run(s.id);
  createSystemViolation(db, now, s, "unauthorized_end", `Schicht ohne ordnungsgemäße Abmeldung beendet (Leitstelle): ${reason}`, admin.id);
  audit(db, now, admin, "shift.close", "shift", s.id, { prev: { ended_at: null }, next: { ended_at: now, status: "interrupted" }, description: reason, ctx });
  toAdmins({ type: "shift", shift_id: s.id }); toUser(s.user_id, { type: "shift" });
}

// ───────────────────────── Verstöße (Bearbeitung) ─────────────────────────

export interface ViolationFilter { user_id?: number; site_id?: number; shift_id?: number; type?: string; status?: string; from?: number; to?: number; q?: string; limit?: number; offset?: number }

export function listViolations(db: DB, f: ViolationFilter) {
  const w: string[] = []; const p: any[] = [];
  for (const k of ["user_id", "site_id", "shift_id", "type", "status"] as const) if (f[k] != null && f[k] !== "") { w.push(`v.${k} = ?`); p.push(f[k]); }
  if (f.from) { w.push("v.occurred_at >= ?"); p.push(f.from); }
  if (f.to) { w.push("v.occurred_at < ?"); p.push(f.to); }
  if (f.q) { w.push("(v.employee_name LIKE ? OR v.object_label LIKE ? OR v.comment LIKE ?)"); const q = `%${f.q}%`; p.push(q, q, q); }
  const where = w.length ? "WHERE " + w.join(" AND ") : "";
  const total = (db.query(`SELECT COUNT(*) n FROM violations v ${where}`).get(...p) as any).n;
  const rows = (db.query(`SELECT v.*, COALESCE(c.first_name || ' ' || c.last_name, c.display_name) AS created_by_name FROM violations v LEFT JOIN users c ON c.id = v.created_by ${where}
                          ORDER BY v.occurred_at DESC LIMIT ? OFFSET ?`).all(...p, Math.min(f.limit ?? 50, 2000), f.offset ?? 0) as any[])
    .map((v) => ({ ...v, no: violationNo(v.id), employee_no: employeeNo(v.user_id) }));
  return { total, rows };
}

export function getViolation(db: DB, id: number) {
  const v = listViolations(db, {}).rows.find((x) => x.id === id) ?? (db.query("SELECT * FROM violations WHERE id = ?").get(id) as any);
  if (!v) throw notFound("Verstoß nicht gefunden.");
  const events = db.query(`SELECT e.*, COALESCE(u.first_name || ' ' || u.last_name, u.display_name) AS actor_name FROM violation_events e LEFT JOIN users u ON u.id = e.actor_id WHERE e.violation_id = ? ORDER BY e.id`).all(id);
  return { violation: { ...v, no: violationNo(v.id), employee_no: employeeNo(v.user_id) }, events };
}

const V_STATUS = ["new", "under_review", "confirmed", "disputed", "resolved"];

export function updateViolation(db: DB, clock: Clock, admin: User, id: number, input: { status?: string; comment?: string; note?: string }, ctx: ReqCtx) {
  const now = clock.now();
  return tx(db, () => {
    const v = db.query("SELECT * FROM violations WHERE id = ?").get(id) as any;
    if (!v) throw notFound("Verstoß nicht gefunden.");
    if (input.status && input.status !== v.status) {
      if (!V_STATUS.includes(input.status)) throw bad("status", "Ungültiger Status.");
      db.query("UPDATE violations SET status = ?, updated_at = ? WHERE id = ?").run(input.status, now, id);
      db.query("INSERT INTO violation_events (violation_id, actor_id, kind, from_status, to_status, body, created_at) VALUES (?,?, 'status', ?, ?, ?, ?)").run(id, admin.id, v.status, input.status, input.comment?.trim() || null, now);
      audit(db, now, admin, "violation.status", "violation", id, { prev: { status: v.status }, next: { status: input.status }, description: input.comment, ctx });
    } else if (input.comment?.trim()) {
      db.query("INSERT INTO violation_events (violation_id, actor_id, kind, body, created_at) VALUES (?,?, 'comment', ?, ?)").run(id, admin.id, input.comment.trim().slice(0, 2000), now);
      audit(db, now, admin, "violation.comment", "violation", id, { next: { comment: input.comment.trim() }, ctx });
    }
    if (input.note?.trim()) {
      db.query("INSERT INTO violation_events (violation_id, actor_id, kind, body, created_at) VALUES (?,?, 'note', ?, ?)").run(id, admin.id, input.note.trim().slice(0, 2000), now);
      audit(db, now, admin, "violation.note", "violation", id, { description: "Interne Notiz hinzugefügt", ctx });
    }
    db.query("UPDATE violations SET updated_at = ? WHERE id = ?").run(now, id);
    toAdmins({ type: "violation", violation_id: id });
    return getViolation(db, id);
  });
}

export function createManualViolation(db: DB, clock: Clock, admin: User, input: any, ctx: ReqCtx) {
  const now = clock.now();
  const userId = Number(input.user_id);
  const comment = String(input.comment ?? "").trim();
  if (comment.length < 3) throw bad("comment", "Bitte beschreiben Sie den Verstoß.");
  const u = db.query("SELECT id, first_name, last_name, display_name FROM users WHERE id = ? AND role = 'guard'").get(userId) as any;
  if (!u) throw bad("user_id", "Mitarbeiter nicht gefunden.");
  const shift = input.shift_id ? db.query("SELECT * FROM shifts WHERE id = ? AND user_id = ?").get(Number(input.shift_id), userId) as any : null;
  const siteId = shift?.site_id ?? (input.site_id ? Number(input.site_id) : null);
  const site = siteId ? db.query("SELECT code, name FROM sites WHERE id = ?").get(siteId) as any : null;
  const at = input.occurred_at ? Number(input.occurred_at) : now;
  const r = db.query(`INSERT INTO violations (uid, shift_id, user_id, site_id, type, occurred_at, overdue_ms, source, created_by, comment, status, employee_name, object_label, created_at, updated_at)
                      VALUES (?,?,?,?,'manual',?,0,'admin',?,?,'new',?,?,?,?)`)
    .run(uuid(), shift?.id ?? null, userId, siteId, at, admin.id, comment, fullName(u), site ? objLabel(site) : null, now, now);
  const id = Number(r.lastInsertRowid);
  db.query("INSERT INTO violation_events (violation_id, actor_id, kind, to_status, body, created_at) VALUES (?,?, 'created', 'new', ?, ?)").run(id, admin.id, comment, now);
  audit(db, now, admin, "violation.create", "violation", id, { next: { user_id: userId, shift_id: shift?.id ?? null, comment }, ctx });
  notifyUser(db, now, userId, { category: "violation", priority: "warning", title: "Verstoß erfasst", body: comment.slice(0, 200) });
  toAdmins({ type: "violation", violation_id: id });
  return { id, no: violationNo(id) };
}

// ───────────────────────── Administratoren ─────────────────────────

const ADMIN_COLS = "id, uid, username, first_name, last_name, display_name, phone, status, admin_role, totp_enabled, created_at, last_activity_at, must_change_pw";

export function listAdmins(db: DB) {
  return (db.query(`SELECT ${ADMIN_COLS} FROM users WHERE role = 'admin' ORDER BY (admin_role = 'super_admin') DESC, last_name, first_name`).all() as any[]).map((a) => ({
    ...a, name: fullName(a), role_label: ROLES[a.admin_role ?? "custom"]?.label ?? a.admin_role, permissions: [...permsOf(db, { id: a.id, role: "admin", admin_role: a.admin_role })],
    active_sessions: (db.query("SELECT COUNT(*) n FROM sessions WHERE user_id = ? AND ended_at IS NULL AND expires_at > ?").get(a.id, Date.now()) as any).n,
  }));
}

function checkGrant(db: DB, actor: User, role: string, perms: string[]) {
  if (!ROLES[role]) throw bad("role", "Unbekannte Rolle.");
  if (role === "super_admin" && !isSuper(actor as any)) throw forbidden("Nur ein Super Admin kann Super Admins ernennen.");
  const mine = permsOf(db, actor as any);
  const wanted = role === "custom" ? perms : ROLES[role].perms;
  const bad_ = wanted.filter((p) => !(PERMISSIONS as readonly string[]).includes(p));
  if (bad_.length) throw bad("permissions", "Unbekannte Rechte: " + bad_.join(", "));
  const over = wanted.filter((p) => !mine.has(p as Permission));
  if (over.length && !isSuper(actor as any)) throw forbidden("Sie können keine Rechte vergeben, die Sie selbst nicht haben: " + over.join(", "));
}

export async function createAdmin(db: DB, clock: Clock, actor: User, input: any, ctx: ReqCtx) {
  const now = clock.now();
  const role = String(input.admin_role ?? "dispatcher");
  const perms: string[] = Array.isArray(input.permissions) ? input.permissions.map(String) : [];
  checkGrant(db, actor, role, perms);
  const username = String(input.username ?? "").trim();
  if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) throw bad("username", "Benutzername: 3–40 Zeichen, Buchstaben/Ziffern/._-");
  if (db.query("SELECT 1 FROM users WHERE username = ? COLLATE NOCASE").get(username)) throw conflict("username_taken", "Benutzername existiert bereits.");
  const first = String(input.first_name ?? "").trim(), last = String(input.last_name ?? "").trim();
  if (first.length < 2 || last.length < 2) throw bad("name", "Bitte Vor- und Nachnamen eingeben.");
  const phone = input.phone ? normPhone(input.phone) : null;
  if (phone && db.query("SELECT 1 FROM users WHERE phone = ?").get(phone)) throw conflict("phone_taken", "Telefonnummer bereits vergeben.");
  checkPasswordStrength(input.password);
  const r = db.query(`INSERT INTO users (username, display_name, password_hash, role, active, must_change_pw, created_at, uid, first_name, last_name, phone, status, admin_role, source, updated_at)
                      VALUES (?,?,?,'admin',1,1,?,?,?,?,?,'active',?,'admin',?)`)
    .run(username, `${first} ${last}`, await hashPassword(input.password), now, uuid(), first, last, phone, role, now);
  const id = Number(r.lastInsertRowid);
  if (role === "custom") for (const p of perms) db.query("INSERT OR IGNORE INTO admin_permissions (user_id, permission) VALUES (?,?)").run(id, p);
  audit(db, now, actor, "admin.create", "admin", id, { next: { username, role, permissions: role === "custom" ? perms : ROLES[role].perms }, ctx });
  notifyAdmins(db, now, "admins.view", { category: "admin", priority: "warning", title: "Neuer Administrator", body: `${fullName(actor as any)} hat ${first} ${last} (${ROLES[role].label}) angelegt.` });
  return { id };
}

/**
 * Gemeinsames Leitstellen-Konto (Wunsch des Betreibers): jeder mit diesen Zugangsdaten kann sich anmelden.
 * Bei jedem Start sichergestellt: aktiv, Super Admin, kein Pflicht-Passwortwechsel, keine 2FA,
 * Passwort = Hash aus der Konfiguration. Änderungen daran lehnt der Server ab (source = 'shared').
 */
export function ensureSharedAdmin(db: DB, username: string, hash: string, now: number) {
  const row = db.query("SELECT id FROM users WHERE username = ? COLLATE NOCASE").get(username) as any;
  if (!row) {
    db.query(`INSERT INTO users (username, display_name, password_hash, role, active, must_change_pw, created_at, uid, first_name, last_name, status, admin_role, source, updated_at)
              VALUES (?, 'Leitstelle', ?, 'admin', 1, 0, ?, ?, 'Leitstelle', 'Gemeinsam', 'active', 'super_admin', 'shared', ?)`)
      .run(username, hash, now, crypto.randomUUID(), now);
  } else {
    db.query(`UPDATE users SET password_hash = ?, role = 'admin', admin_role = 'super_admin', active = 1, status = 'active', must_change_pw = 0,
              totp_enabled = 0, totp_secret = NULL, source = 'shared', updated_at = ? WHERE id = ?`).run(hash, now, row.id);
  }
}

/** Same, from the plain password (Cloudflare secret): hashed once, re-hashed only if the secret changes. */
export async function ensureSharedAdminPassword(db: DB, username: string, password: string, now: number) {
  const row = db.query("SELECT password_hash FROM users WHERE username = ? COLLATE NOCASE").get(username) as any;
  const hash = row?.password_hash && await verifyPassword(password, row.password_hash) ? row.password_hash : await hashPassword(password);
  ensureSharedAdmin(db, username, hash, now);
}

/** The shared default admin (source = 'shared') must keep working for everyone who knows its login. */
export function assertNotShared(db: DB, id: number, message: string) {
  if ((db.query("SELECT source FROM users WHERE id = ?").get(id) as any)?.source === "shared") throw forbidden(message);
}

export function updateAdmin(db: DB, clock: Clock, actor: User, id: number, input: any, ctx: ReqCtx) {
  const now = clock.now();
  const a = db.query(`SELECT ${ADMIN_COLS} FROM users WHERE id = ? AND role = 'admin'`).get(id) as any;
  if (!a) throw notFound("Administrator nicht gefunden.");
  const actorSuper = isSuper(actor as any);
  if (a.admin_role === "super_admin" && !actorSuper) throw forbidden("Super Admins können nur von Super Admins geändert werden.");
  const changingRights = input.admin_role !== undefined || input.permissions !== undefined;
  if (changingRights || (input.status && input.status !== "active")) assertNotShared(db, id, "Das gemeinsame Leitstellen-Konto kann nicht gesperrt oder herabgestuft werden.");
  if (id === actor.id && (changingRights || input.status)) throw forbidden("Eigene Rolle, Rechte oder Status können nicht selbst geändert werden.");
  const superCount = (db.query("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND admin_role = 'super_admin' AND status = 'active'").get() as any).n;
  const prev: any = {}, next: any = {};
  if (changingRights) {
    const role = String(input.admin_role ?? a.admin_role ?? "custom");
    const perms: string[] = Array.isArray(input.permissions) ? input.permissions.map(String) : [];
    checkGrant(db, actor, role, perms);
    if (a.admin_role === "super_admin" && role !== "super_admin" && superCount <= 1) throw conflict("last_super", "Der letzte Super Admin kann nicht herabgestuft werden.");
    prev.admin_role = a.admin_role; prev.permissions = [...permsOf(db, { id, role: "admin", admin_role: a.admin_role })];
    db.query("UPDATE users SET admin_role = ?, updated_at = ? WHERE id = ?").run(role, now, id);
    db.query("DELETE FROM admin_permissions WHERE user_id = ?").run(id);
    if (role === "custom") for (const p of perms) db.query("INSERT OR IGNORE INTO admin_permissions (user_id, permission) VALUES (?,?)").run(id, p);
    next.admin_role = role; next.permissions = role === "custom" ? perms : ROLES[role].perms;
    audit(db, now, actor, "admin.permissions", "admin", id, { prev, next, ctx });
  }
  if (input.status && input.status !== a.status) {
    if (!["active", "suspended"].includes(input.status)) throw bad("status", "Ungültiger Status.");
    if (a.admin_role === "super_admin" && input.status !== "active" && superCount <= 1) throw conflict("last_super", "Der letzte Super Admin kann nicht gesperrt werden.");
    db.query("UPDATE users SET status = ?, active = ?, updated_at = ? WHERE id = ?").run(input.status, input.status === "active" ? 1 : 0, now, id);
    if (input.status !== "active") endSessions(db, now, id, "security_revocation");
    audit(db, now, actor, input.status === "active" ? "admin.unblock" : "admin.block", "admin", id, { prev: { status: a.status }, next: { status: input.status }, description: input.reason, ctx });
  }
  for (const k of ["first_name", "last_name"] as const) if (input[k] !== undefined && String(input[k]).trim().length >= 2) {
    db.query(`UPDATE users SET ${k} = ?, updated_at = ? WHERE id = ?`).run(String(input[k]).trim(), now, id);
  }
  if (changingRights || input.status) notifyAdmins(db, now, "admins.view", { category: "admin", priority: "warning", title: "Administrator geändert", body: `${fullName(actor as any)} hat ${fullName(a)} geändert.` });
  return { ok: true };
}

// ───────────────────────── Sitzungen ─────────────────────────

export function parseUA(ua: string | null) {
  const s = ua ?? "";
  const browser = /Edg\//.test(s) ? "Edge" : /Chrome\//.test(s) ? "Chrome" : /Firefox\//.test(s) ? "Firefox" : /Safari\//.test(s) ? "Safari" : s ? "Andere" : "–";
  const device = /iPhone|iPad/.test(s) ? "iOS" : /Android/.test(s) ? "Android" : /Windows/.test(s) ? "Windows" : /Mac OS X/.test(s) ? "macOS" : /Linux/.test(s) ? "Linux" : "–";
  return { browser, device };
}

export function listSessions(db: DB, clock: Clock, f: { user_id?: number; active?: boolean; limit?: number }) {
  const now = clock.now();
  const w = ["u.role = 'admin'"]; const p: any[] = [];
  if (f.user_id) { w.push("s.user_id = ?"); p.push(f.user_id); }
  if (f.active) { w.push("s.ended_at IS NULL AND s.expires_at > ?"); p.push(now); }
  return (db.query(`SELECT s.uid, s.user_id, s.created_at, s.last_activity_at, s.expires_at, s.ended_at, s.end_reason, s.ip, s.user_agent,
                    u.first_name, u.last_name, u.display_name, u.username, u.admin_role FROM sessions s JOIN users u ON u.id = s.user_id
                    WHERE ${w.join(" AND ")} ORDER BY s.created_at DESC LIMIT ?`).all(...p, Math.min(f.limit ?? 200, 1000)) as any[])
    .map((s) => {
      const expired = !s.ended_at && s.expires_at < now;
      const end = s.ended_at ?? (expired ? s.expires_at : null);
      return { ...s, name: fullName(s), ...parseUA(s.user_agent), active: !end, end_reason: s.end_reason ?? (expired ? "session_timeout" : null), duration_ms: (end ?? now) - s.created_at };
    });
}

export function forceEndSession(db: DB, clock: Clock, actor: User, uid: string, ctx: ReqCtx) {
  const now = clock.now();
  const s = db.query("SELECT s.uid, s.user_id, u.admin_role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.uid = ? AND s.ended_at IS NULL").get(uid) as any;
  if (!s) throw notFound("Sitzung nicht gefunden oder bereits beendet.");
  if (s.admin_role === "super_admin" && !isSuper(actor as any)) throw forbidden("Sitzungen von Super Admins können nur Super Admins beenden.");
  db.query("UPDATE sessions SET ended_at = ?, end_reason = 'forced_logout' WHERE uid = ?").run(now, uid);
  audit(db, now, actor, "session.force_logout", "session", uid, { description: `Sitzung von Benutzer ${s.user_id} beendet`, ctx });
  toUser(s.user_id, { type: "session_ended" });
  return { ok: true };
}

// ───────────────────────── Analytics ─────────────────────────

export function analytics(db: DB, clock: Clock, from: number, to: number) {
  const now = clock.now();
  const days: { day: string; from: number; to: number }[] = [];
  for (let t = startOfBerlinDay(from); t < to && days.length < 400; ) {
    const next = startOfBerlinDay(t + 26 * 3_600_000);
    days.push({ day: new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(t), from: t, to: next });
    t = next;
  }
  const shifts = db.query("SELECT id, user_id, site_id, started_at, ended_at, status FROM shifts WHERE started_at >= ? AND started_at < ? AND status <> 'invalid'").all(from, to) as any[];
  const checkins = db.query("SELECT user_id, shift_id, checked_at, overdue_ms FROM checkins WHERE checked_at >= ? AND checked_at < ?").all(from, to) as any[];
  const viols = db.query("SELECT user_id, site_id, type, occurred_at FROM violations WHERE occurred_at >= ? AND occurred_at < ?").all(from, to) as any[];
  const totalMs = shifts.reduce((a, s) => a + ((s.ended_at ?? now) - s.started_at), 0);
  const ontime = checkins.filter((c) => c.overdue_ms === 0).length;
  const series = days.map((d) => ({
    day: d.day,
    shifts: shifts.filter((s) => s.started_at >= d.from && s.started_at < d.to).length,
    violations: viols.filter((v) => v.occurred_at >= d.from && v.occurred_at < d.to).length,
    confirmations: checkins.filter((c) => c.checked_at >= d.from && c.checked_at < d.to).length,
  }));
  const users = db.query("SELECT id, first_name, last_name, display_name FROM users WHERE role = 'guard'").all() as any[];
  const perEmp = users.map((u) => {
    const sh = shifts.filter((s) => s.user_id === u.id), ci = checkins.filter((c) => c.user_id === u.id), vi = viols.filter((v) => v.user_id === u.id);
    const ok = ci.filter((c) => c.overdue_ms === 0).length;
    return { user_id: u.id, name: fullName(u), employee_no: employeeNo(u.id), shifts: sh.length, hours_ms: sh.reduce((a, s) => a + ((s.ended_at ?? now) - s.started_at), 0), confirmations: ci.length, punctuality: ci.length ? Math.round((ok / ci.length) * 1000) / 10 : null, violations: vi.length };
  }).filter((e) => e.shifts > 0 || e.violations > 0);
  const sites = db.query("SELECT id, code, name FROM sites").all() as any[];
  const perObj = sites.map((s) => {
    const sh = shifts.filter((x) => x.site_id === s.id);
    return { site_id: s.id, object: objLabel(s), code: s.code, shifts: sh.length, hours_ms: sh.reduce((a, x) => a + ((x.ended_at ?? now) - x.started_at), 0), violations: viols.filter((v) => v.site_id === s.id).length };
  }).filter((o) => o.shifts > 0 || o.violations > 0);
  return {
    from, to,
    kpi: {
      shifts: shifts.length, hours_ms: totalMs, violations: viols.length, confirmations: checkins.length,
      punctuality: checkins.length ? Math.round((ontime / checkins.length) * 1000) / 10 : null,
      avg_confirmations_per_shift: shifts.length ? Math.round((checkins.length / shifts.length) * 10) / 10 : null,
      shifts_today: shifts.filter((s) => s.started_at >= startOfBerlinDay(now)).length,
      shifts_7d: (db.query("SELECT COUNT(*) n FROM shifts WHERE started_at >= ? AND status <> 'invalid'").get(now - 7 * 86_400_000) as any).n,
      shifts_30d: (db.query("SELECT COUNT(*) n FROM shifts WHERE started_at >= ? AND status <> 'invalid'").get(now - 30 * 86_400_000) as any).n,
      by_type: Object.fromEntries(["missed_checkin", "late_checkin", "unauthorized_end", "invalid_shift", "manual"].map((t) => [t, viols.filter((v) => v.type === t).length])),
    },
    series,
    most_disciplined: perEmp.filter((e) => e.confirmations >= 1).sort((a, b) => (b.punctuality ?? 0) - (a.punctuality ?? 0) || a.violations - b.violations || b.confirmations - a.confirmations).slice(0, 10),
    most_violations: [...perEmp].sort((a, b) => b.violations - a.violations).filter((e) => e.violations > 0).slice(0, 10),
    objects: perObj.sort((a, b) => b.violations - a.violations || b.shifts - a.shifts),
    employees: perEmp.sort((a, b) => b.hours_ms - a.hours_ms),
  };
}

// ───────────────────────── Globale Suche ─────────────────────────

export function globalSearch(db: DB, q: string, perms: Set<Permission>) {
  const s = q.trim().toLowerCase();
  if (s.length < 2) return { results: [] };
  const like = `%${s}%`;
  const out: any[] = [];
  if (perms.has("employees.view")) for (const u of db.query("SELECT id, first_name, last_name, display_name, phone, status FROM users WHERE role = 'guard' AND (lower(first_name) LIKE ? OR lower(last_name) LIKE ? OR lower(display_name) LIKE ? OR phone LIKE ?) LIMIT 8").all(like, like, like, like) as any[])
    out.push({ kind: "employee", id: u.id, title: fullName(u), sub: `${employeeNo(u.id)} · ${u.phone ?? ""} · ${u.status}` });
  const idm = /^ls-?0*(\d+)$/i.exec(s);
  if (idm && perms.has("employees.view")) { const u = db.query("SELECT id, first_name, last_name, display_name FROM users WHERE id = ? AND role = 'guard'").get(+idm[1]) as any; if (u) out.unshift({ kind: "employee", id: u.id, title: fullName(u), sub: employeeNo(u.id) }); }
  if (perms.has("objects.view")) for (const o of db.query("SELECT id, code, name, city FROM sites WHERE lower(code) LIKE ? OR lower(name) LIKE ? OR lower(city) LIKE ? LIMIT 8").all(like, like, like) as any[])
    out.push({ kind: "object", id: o.id, title: objLabel(o), sub: [o.code, o.city].filter(Boolean).join(" · ") });
  for (const o of (db.query("SELECT id, code, name, city FROM sites").all() as any[]).filter((o) => siteLabel(o.code).toLowerCase().includes(s) && !out.some((x) => x.kind === "object" && x.id === o.id)).slice(0, 4))
    if (perms.has("objects.view")) out.push({ kind: "object", id: o.id, title: objLabel(o), sub: o.code });
  const vm = /^v-?0*(\d+)$/i.exec(s);
  if (vm && perms.has("violations.view")) { const v = db.query("SELECT id, employee_name, type FROM violations WHERE id = ?").get(+vm[1]) as any; if (v) out.unshift({ kind: "violation", id: v.id, title: violationNo(v.id), sub: `${v.employee_name} · ${v.type}` }); }
  return { results: out.slice(0, 20) };
}
