// Leitstelle-API. JEDE Route prüft die Berechtigung serverseitig (requirePerm) – das Ausblenden von Knöpfen im Browser ist nur Komfort.
import type { DB } from "./lib/dbcore";
import { getSettings, kvGet } from "./lib/dbcore";
import type { Clock } from "./lib/time";
import { bad, forbidden, notFound } from "./lib/errors";
import * as S from "./lib/services";
import * as L from "./lib/lion";
import { requirePerm, permsOf, ROLES, PERMISSIONS, isSuper } from "./lib/perms";
import { audit, listAudit, fullName, type ReqCtx } from "./lib/audit";
import { toCsv, toXlsx, type Col } from "./lib/exports";
import { employeeNo } from "./lib/auth";

type J = (data: unknown, status?: number, headers?: Record<string, string>) => Response;
const dt = (ms: number | null | undefined) => (ms ? new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "medium" }).format(ms) : "");
const dur = (ms: number | null | undefined) => { if (!ms) return "0:00"; const m = Math.round(ms / 60000); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`; };
const V_TYPE: Record<string, string> = { missed_checkin: "Kontrollmeldung verpasst", late_checkin: "Verspätete Meldung", unauthorized_end: "Unberechtigtes Schichtende", invalid_shift: "Ungültige Schicht", manual: "Manuell erfasst" };
const V_STATUS: Record<string, string> = { new: "Neu", under_review: "In Prüfung", confirmed: "Bestätigt", disputed: "Angefochten", resolved: "Erledigt" };

export async function adminRoutes(db: DB, clock: Clock, user: S.User, req: Request, url: URL, ctx: ReqCtx, json: J, body: () => Promise<any>, deleteFile: (n: string) => void): Promise<Response | null> {
  const p = url.pathname, m = req.method, q = url.searchParams;
  const num = (k: string) => { const v = q.get(k); return v && /^\d+$/.test(v) ? parseInt(v, 10) : undefined; };
  const str = (k: string) => q.get(k) || undefined;
  const need = (perm: Parameters<typeof requirePerm>[2]) => requirePerm(db, user as any, perm);
  let mm: RegExpMatchArray | null;

  // ── Grunddaten für die Oberfläche ──
  if (p === "/api/admin/me" && m === "GET") {
    return json({ user, permissions: [...permsOf(db, user as any)], role_label: ROLES[user.admin_role ?? "custom"]?.label ?? user.admin_role, roles: Object.fromEntries(Object.entries(ROLES).map(([k, r]) => [k, { label: r.label, perms: r.perms }])), all_permissions: PERMISSIONS, server_time: clock.now() });
  }
  if (p === "/api/admin/dashboard" && m === "GET") { need("dashboard.view"); return json(L.dashboard(db, clock)); }
  if (p === "/api/admin/live" && m === "GET") { need("live.view"); return json(L.liveMonitoring(db, clock, { filter: str("filter"), q: str("q"), site_id: num("site_id") })); }
  if (p === "/api/admin/search" && m === "GET") return json(L.globalSearch(db, q.get("q") ?? "", permsOf(db, user as any)));

  // ── Objekt-Raster (Besetzung je Posten) und Schichtjournal (bestehende Ansicht) ──
  if (p === "/api/admin/overview" && m === "GET") { need("live.view"); return json(S.overview(db, clock, { site_id: num("site_id"), status: str("status"), date: str("date"), shift_type: str("shift_type") })); }
  const jf = { site_id: num("site_id"), user_id: num("user_id"), date_from: str("date_from"), date_to: str("date_to"), shift_type: str("shift_type"), status: str("status") };
  if (p === "/api/admin/journal" && m === "GET") { need("shifts.view"); return json({ shifts: S.journal(db, clock, jf), server_time: clock.now() }); }
  if (p === "/api/admin/journal.csv" && m === "GET") {
    need("reports.export");
    audit(db, clock.now(), user, "report.export", "report", "journal", { next: { format: "csv", filter: jf }, ctx });
    return new Response(S.journalCsv(db, clock, jf), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="lion-security-schichtjournal.csv"`, "cache-control": "no-store" } });
  }

  // ── Mitarbeiter ──
  if (p === "/api/admin/employees" && m === "GET") { need("employees.view"); return json({ employees: L.listEmployees(db, clock, { status: str("status"), q: str("q"), site_id: num("site_id") }) }); }
  if (p === "/api/admin/employees" && m === "POST") { need("employees.create"); return json(await L.createEmployee(db, clock, user, await body(), ctx), 201); }
  if ((mm = p.match(/^\/api\/admin\/employees\/(\d+)$/))) {
    if (m === "GET") { need("employees.view"); return json(L.getEmployee(db, clock, +mm[1])); }
    if (m === "POST") { need("employees.edit"); return json(L.updateEmployee(db, clock, user, +mm[1], await body(), ctx)); }
  }
  if ((mm = p.match(/^\/api\/admin\/employees\/(\d+)\/(approve|suspend|restore|archive)$/)) && m === "POST") {
    need(mm[2] === "approve" || mm[2] === "restore" ? "employees.edit" : mm[2] === "archive" ? "employees.archive" : "employees.suspend");
    const b = await body(); return json(L.setEmployeeStatus(db, clock, user, +mm[1], mm[2], b.reason, ctx));
  }
  if ((mm = p.match(/^\/api\/admin\/employees\/(\d+)\/password$/)) && m === "POST") { need("employees.reset_password"); const b = await body(); return json(await L.resetEmployeePassword(db, clock, user, +mm[1], b.password, ctx)); }
  if ((mm = p.match(/^\/api\/admin\/employees\/(\d+)\/assign$/)) && m === "POST") {
    need("employees.edit"); const b = await body();
    return json(b.remove ? L.unassign(db, clock, user, +mm[1], Number(b.site_id), ctx) : L.assign(db, clock, user, +mm[1], Number(b.site_id), ctx));
  }
  if ((mm = p.match(/^\/api\/admin\/employees\/(\d+)\/comments$/)) && m === "POST") { need("live.view"); return json(L.addDispatcherComment(db, clock, user, +mm[1], await body(), ctx), 201); }

  // ── Objekte ──
  if (p === "/api/admin/objects" && m === "GET") { need("objects.view"); return json({ objects: L.listObjects(db, clock, { status: str("status"), q: str("q") }) }); }
  if (p === "/api/admin/objects" && m === "POST") { need("objects.create"); return json(L.createObject(db, clock, user, await body(), ctx), 201); }
  if ((mm = p.match(/^\/api\/admin\/objects\/(\d+)$/))) {
    if (m === "GET") { need("objects.view"); return json(L.getObject(db, clock, +mm[1])); }
    if (m === "POST") {
      const b = await body();
      need(b.status === "inactive" ? "objects.deactivate" : "objects.edit");
      return json(L.updateObject(db, clock, user, +mm[1], b, ctx));
    }
  }

  // ── Schichten ──
  const sf = (): L.ShiftFilter => ({ user_id: num("user_id"), site_id: num("site_id"), status: str("status"), from: num("from"), to: num("to"), q: str("q"), limit: num("limit"), offset: num("offset") });
  if (p === "/api/admin/shifts" && m === "GET") { need("shifts.view"); return json(L.listShifts(db, clock, sf())); }
  if (p === "/api/admin/shifts" && m === "POST") { need("shifts.create"); return json(L.createShiftManual(db, clock, user, await body(), ctx), 201); }
  if ((mm = p.match(/^\/api\/admin\/shifts\/(\d+)$/)) && m === "GET") { need("shifts.view"); return json(L.shiftFull(db, clock, +mm[1])); }
  if ((mm = p.match(/^\/api\/admin\/shifts\/(\d+)\/adjust$/)) && m === "POST") { need("shifts.edit"); return json(L.adjustShift(db, clock, user, +mm[1], await body(), ctx)); }
  if ((mm = p.match(/^\/api\/admin\/shifts\/(\d+)\/invalidate$/)) && m === "POST") { need("shifts.invalidate"); const b = await body(); return json(L.invalidateShift(db, clock, user, +mm[1], b.reason, ctx)); }
  if ((mm = p.match(/^\/api\/admin\/shifts\/(\d+)\/ack$/)) && m === "POST") { need("live.view"); const b = await body(); return json({ shift: S.acknowledge(db, clock, user, +mm[1], b.comment, ctx) }); }
  if ((mm = p.match(/^\/api\/admin\/shifts\/(\d+)\/close$/)) && m === "POST") { need("shifts.edit"); const b = await body(); return json({ shift: S.adminCloseShift(db, clock, user, +mm[1], b.reason, ctx) }); }
  if ((mm = p.match(/^\/api\/admin\/shifts\/(\d+)\/delete$/)) && m === "POST") { need("shifts.delete"); const b = await body().catch(() => ({})); return json(S.adminDeleteShift(db, clock, user, +mm[1], b?.reason ?? "", ctx)); }

  // ── Verstöße ──
  const vf = (): L.ViolationFilter => ({ user_id: num("user_id"), site_id: num("site_id"), shift_id: num("shift_id"), type: str("type"), status: str("status"), from: num("from"), to: num("to"), q: str("q"), limit: num("limit"), offset: num("offset") });
  if (p === "/api/admin/violations" && m === "GET") { need("violations.view"); L.ensureViolations(db, clock.now()); return json(L.listViolations(db, vf())); }
  if (p === "/api/admin/violations" && m === "POST") { need("violations.manage"); return json(L.createManualViolation(db, clock, user, await body(), ctx), 201); }
  if ((mm = p.match(/^\/api\/admin\/violations\/(\d+)$/))) {
    if (m === "GET") { need("violations.view"); return json(L.getViolation(db, +mm[1])); }
    if (m === "POST") { need("violations.manage"); return json(L.updateViolation(db, clock, user, +mm[1], await body(), ctx)); }
  }

  // ── Analytics ──
  if (p === "/api/admin/analytics" && m === "GET") {
    need("analytics.view");
    const now = clock.now();
    const to = num("to") ?? now, from = num("from") ?? now - 30 * 86_400_000;
    if (to - from > 400 * 86_400_000) throw bad("range", "Zeitraum zu groß (max. 400 Tage).");
    return json(L.analytics(db, clock, from, to));
  }

  // ── Export (CSV / XLSX). PDF = Druckansicht im Browser. ──
  if ((mm = p.match(/^\/api\/admin\/export\/(shifts|violations|employees|objects|audit|analytics)$/)) && m === "GET") {
    need("reports.export");
    const kind = mm[1], fmt = q.get("format") === "xlsx" ? "xlsx" : "csv";
    let rows: any[] = [], cols: Col[] = [];
    if (kind === "shifts") {
      need("shifts.view");
      rows = L.listShifts(db, clock, { ...sf(), limit: 2000 }).rows;
      cols = [["Schicht-ID", (r) => r.shift_id], ["Mitarbeiter", (r) => r.employee], ["Personal-Nr.", (r) => r.employee_no], ["Telefon", (r) => r.phone], ["Objekt", (r) => r.object], ["Typ", (r) => (r.shift_type === "night" ? "Nacht" : "Tag")],
        ["Beginn", (r) => dt(r.started_at)], ["Ende", (r) => dt(r.ended_at)], ["Dauer (h:mm)", (r) => dur(r.actual_ms)], ["Status", (r) => r.status_db], ["Meldungen", (r) => r.confirmations], ["Verstöße", (r) => r.violations], ["Quelle", (r) => r.source], ["Ungültig-Grund", (r) => r.invalid_reason ?? ""]];
    } else if (kind === "violations") {
      need("violations.view");
      rows = L.listViolations(db, { ...vf(), limit: 2000 }).rows;
      cols = [["Nr.", (r) => r.no], ["Mitarbeiter", (r) => r.employee_name], ["Personal-Nr.", (r) => r.employee_no], ["Objekt", (r) => r.object_label ?? ""], ["Schicht-ID", (r) => r.shift_id ?? ""], ["Typ", (r) => V_TYPE[r.type] ?? r.type],
        ["Frist", (r) => dt(r.due_at)], ["Erkannt", (r) => dt(r.occurred_at)], ["Verspätung (min)", (r) => Math.round((r.overdue_ms ?? 0) / 60000)], ["Status", (r) => V_STATUS[r.status] ?? r.status], ["Quelle", (r) => (r.source === "system" ? "System" : "Leitstelle")], ["Kommentar", (r) => r.comment ?? ""]];
    } else if (kind === "employees") {
      need("employees.view");
      rows = L.listEmployees(db, clock, { status: str("status"), q: str("q") });
      cols = [["Personal-Nr.", (r) => r.employee_no], ["Vorname", (r) => r.first_name ?? ""], ["Nachname", (r) => r.last_name ?? ""], ["Telefon", (r) => r.phone ?? ""], ["Status", (r) => r.status], ["Registriert", (r) => dt(r.created_at)], ["Zuletzt aktiv", (r) => dt(r.last_activity_at)],
        ["Schichten", (r) => r.total_shifts], ["Stunden (h:mm)", (r) => dur(r.total_ms)], ["Pünktlichkeit %", (r) => r.punctuality ?? ""], ["Verstöße", (r) => r.total_violations]];
    } else if (kind === "objects") {
      need("objects.view");
      rows = L.listObjects(db, clock, {});
      cols = [["Code", (r) => r.code], ["Name", (r) => r.label], ["Adresse", (r) => r.address ?? ""], ["Ort", (r) => r.city ?? ""], ["Status", (r) => r.status], ["Zugewiesen", (r) => r.assigned], ["Im Dienst", (r) => r.on_site], ["Schichten", (r) => r.shifts_total], ["Verstöße", (r) => r.violations]];
    } else if (kind === "audit") {
      need("audit.view");
      rows = listAudit(db, { actor_id: num("actor_id"), action: str("action"), entity_type: str("entity_type"), q: str("q"), from: num("from"), to: num("to"), limit: 5000 }).rows;
      cols = [["ID", (r) => r.id], ["Zeit", (r) => dt(r.at)], ["Administrator", (r) => r.actor_name ?? ""], ["Aktion", (r) => r.action], ["Objekt-Typ", (r) => r.entity_type ?? ""], ["Objekt-ID", (r) => r.entity_id ?? ""], ["Beschreibung", (r) => r.description ?? ""], ["Vorher", (r) => r.prev_value ?? ""], ["Nachher", (r) => r.new_value ?? ""], ["IP", (r) => r.ip ?? ""], ["Gerät", (r) => r.user_agent ?? ""]];
    } else {
      need("analytics.view");
      const now = clock.now();
      const a = L.analytics(db, clock, num("from") ?? now - 30 * 86_400_000, num("to") ?? now);
      rows = a.employees;
      cols = [["Personal-Nr.", (r) => r.employee_no], ["Mitarbeiter", (r) => r.name], ["Schichten", (r) => r.shifts], ["Stunden (h:mm)", (r) => dur(r.hours_ms)], ["Meldungen", (r) => r.confirmations], ["Pünktlichkeit %", (r) => r.punctuality ?? ""], ["Verstöße", (r) => r.violations]];
    }
    audit(db, clock.now(), user, "report.export", "report", kind, { next: { format: fmt, rows: rows.length, filter: Object.fromEntries(q) }, ctx });
    const stamp = new Date(clock.now()).toISOString().slice(0, 10);
    const name = `lion-security-${kind}-${stamp}.${fmt}`;
    if (fmt === "xlsx") return new Response(toXlsx(kind, rows, cols) as unknown as BodyInit, { headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" } });
    return new Response(toCsv(rows, cols), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" } });
  }

  // ── Administratoren ──
  if (p === "/api/admin/admins" && m === "GET") { need("admins.view"); return json({ admins: L.listAdmins(db) }); }
  if (p === "/api/admin/admins" && m === "POST") { need("admins.manage"); return json(await L.createAdmin(db, clock, user, await body(), ctx), 201); }
  if ((mm = p.match(/^\/api\/admin\/admins\/(\d+)$/)) && m === "POST") { need("admins.manage"); return json(L.updateAdmin(db, clock, user, +mm[1], await body(), ctx)); }
  if ((mm = p.match(/^\/api\/admin\/admins\/(\d+)\/password$/)) && m === "POST") { need("admins.manage"); L.assertNotShared(db, +mm[1], "Das Passwort des gemeinsamen Leitstellen-Kontos ist fest und kann nicht geändert werden."); const b = await body(); return json(await L.resetEmployeePassword(db, clock, user, +mm[1], b.password, ctx)); }

  // ── Admin-Journal (unveränderlich: kein Update/Delete-Endpunkt; Datenbank-Trigger verhindern Änderungen) ──
  if (p === "/api/admin/audit" && m === "GET") {
    need("audit.view");
    return json(listAudit(db, { actor_id: num("actor_id"), action: str("action"), entity_type: str("entity_type"), q: str("q"), from: num("from"), to: num("to"), limit: num("limit"), offset: num("offset") }));
  }

  // ── Sitzungen ──
  if (p === "/api/admin/sessions" && m === "GET") { need("sessions.view"); return json({ sessions: L.listSessions(db, clock, { user_id: num("user_id"), active: q.get("active") === "1" }) }); }
  if ((mm = p.match(/^\/api\/admin\/sessions\/([0-9a-f-]{36})\/end$/)) && m === "POST") {
    need("sessions.manage");
    if (mm[1] === user.session_uid) throw bad("own_session", "Die eigene Sitzung bitte über „Abmelden“ beenden.");
    return json(L.forceEndSession(db, clock, user, mm[1], ctx));
  }

  // ── Einstellungen ──
  if (p === "/api/admin/settings" && m === "GET") {
    need("settings.view");
    const hist = db.query(`SELECT h.*, COALESCE(u.first_name || ' ' || u.last_name, u.display_name) AS admin_name FROM settings_history h LEFT JOIN users u ON u.id = h.admin_id ORDER BY h.id DESC LIMIT 100`).all();
    return json({ settings: getSettings(db), version: Number(kvGet(db, "settings_version") ?? 1), history: hist });
  }
  if (p === "/api/admin/settings" && m === "POST") { need("settings.manage"); return json({ settings: S.updateSettings(db, clock, user, await body(), ctx), version: Number(kvGet(db, "settings_version") ?? 1) }); }
  if (p === "/api/admin/retention/run" && m === "POST") { need("settings.manage"); const r = S.retentionCleanup(db, clock, deleteFile); audit(db, clock.now(), user, "settings.retention_run", "settings", null, { next: r, ctx }); return json(r); }

  // ── System / Sicherung ──
  if (p === "/api/admin/system" && m === "GET") {
    need("settings.view");
    const n = (t: string) => (db.query(`SELECT COUNT(*) n FROM ${t}`).get() as any).n;
    const tick = Number(kvGet(db, "last_tick_at") ?? 0) || null;
    return json({
      server_time: clock.now(), last_tick_at: tick, tick_ok: tick != null && clock.now() - tick < 3 * 60_000,
      counts: { users: n("users"), sites: n("sites"), shifts: n("shifts"), checkins: n("checkins"), violations: n("violations"), audit: n("admin_activity_logs"), sessions: n("sessions"), photos: n("photos") },
      settings_version: Number(kvGet(db, "settings_version") ?? 1),
    });
  }
  if (p === "/api/admin/backup" && m === "GET") {
    if (!isSuper(user as any)) throw forbidden("Nur Super Admins dürfen eine Sicherung herunterladen.");
    const dump: Record<string, unknown[]> = {};
    for (const t of ["sites", "employee_object_assignments", "shifts", "checkins", "acknowledgements", "violations", "violation_events", "shift_adjustments", "dispatcher_comments", "incidents", "handover_notes", "settings", "settings_history", "admin_activity_logs", "admin_permissions"])
      dump[t] = db.query(`SELECT * FROM ${t}`).all();
    // Benutzer OHNE Passwort-Hashes und 2FA-Geheimnisse
    dump.users = db.query("SELECT id, uid, username, first_name, last_name, display_name, phone, role, admin_role, status, created_at, last_activity_at, source FROM users").all();
    audit(db, clock.now(), user, "system.backup_download", "system", null, { ctx });
    return new Response(JSON.stringify({ format: "lion-security-backup", version: 1, created_at: clock.now(), data: dump }), { headers: { "content-type": "application/json", "content-disposition": `attachment; filename="lion-security-backup-${new Date(clock.now()).toISOString().slice(0, 10)}.json"`, "cache-control": "no-store" } });
  }

  // ── Vorkommnisse (bestehend) ──
  if ((mm = p.match(/^\/api\/admin\/incidents\/(\d+)$/)) && m === "POST") {
    need("incidents.manage"); const b = await body();
    const r = S.updateIncident(db, clock, user, +mm[1], b);
    audit(db, clock.now(), user, "incident.update", "incident", +mm[1], { next: b, ctx });
    return json({ incident: r });
  }
  // Objekte für Auswahllisten (alle, inkl. inaktiv)
  if (p === "/api/admin/sites" && m === "GET") return json({ sites: S.listSites(db, true) });
  // Disponenten-Liste für „Übergeben an“
  if (p === "/api/admin/dispatchers" && m === "GET") {
    return json({ dispatchers: (db.query("SELECT id, first_name, last_name, display_name, username FROM users WHERE role = 'admin' AND status = 'active' ORDER BY last_name").all() as any[]).map((a) => ({ id: a.id, name: fullName(a) })) });
  }
  return null;
}

export { employeeNo };
