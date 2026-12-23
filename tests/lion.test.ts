// Lion Security – Prüfszenarien des Lastenhefts (Leitstelle, Rechte, Verstöße, Journal, Sitzungen, Export).
import { describe, expect, test } from "bun:test";
import { setup, T, W, PW, reqId } from "./helpers";
import { totpAt } from "../server/lib/totp";

const MIN = 60_000;
const NEWPW = "Neues-Passwort-42";

async function mkAdmin(admin: any, username: string, role: string, permissions: string[] = []) {
  const r = await admin.call("POST", "/api/admin/admins", { username, first_name: "Test", last_name: role, password: "Start-Passwort-1", admin_role: role, permissions });
  return r;
}
async function loginFresh(client: any, pw = "Start-Passwort-1") {
  await client.login(pw);
  await client.call("POST", "/api/auth/password", { current: pw, next: NEWPW });
  return client;
}

describe("Registrierung und Freigabe", () => {
  test("Selbstregistrierung → wartet auf Freigabe → Leitstelle gibt frei → Dienst möglich", async () => {
    const { client, site } = await setup();
    const c = client("x");
    const R = { first_name: "Lena", last_name: "Krause", phone: "0151 99887766", password: "Sicher-12345", password_confirm: "Sicher-12345" };
    // object choice: offered publicly, required, validated before the account is written
    const choices = (await c.call("GET", "/api/auth/register/sites")).data.sites;
    expect(choices.some((s: any) => s.code === "HAUS-1")).toBe(true);
    expect((await c.call("POST", "/api/auth/register", R)).data.error).toBe("site_ids");
    expect((await c.call("POST", "/api/auth/register", { ...R, site_ids: [999999] })).status).toBe(400);
    const reg = await c.call("POST", "/api/auth/register", { ...R, site_ids: [site("HAUS-1"), site("HAUS-2")] });
    expect(reg.status).toBe(201);
    expect(reg.data.employee_no).toMatch(/^LS-\d{4}$/);
    // gleiche Nummer zweimal → abgelehnt
    expect((await client("y").call("POST", "/api/auth/register", { first_name: "A", last_name: "B", phone: "+4915199887766", password: "Sicher-12345", password_confirm: "Sicher-12345" })).status).toBe(400);
    expect((await client("y").call("POST", "/api/auth/register", { first_name: "Abc", last_name: "Bcd", phone: "+4915199887766", password: "Sicher-12345", password_confirm: "Sicher-12345" })).status).toBe(409);
    // Anmeldung mit Telefonnummer
    const lena = client("+49 151 99887766"); expect((await lena.login("Sicher-12345")).status).toBe(200);
    const st = await lena.call("POST", "/api/shift/start", { site_id: site("HAUS-1"), shift_type: "day" });
    expect(st.status).toBe(403);
    expect(st.data.message).toContain("Freigabe");
    const admin = client("admin"); await admin.login();
    const inbox = (await admin.call("GET", "/api/inbox")).data;
    expect(inbox.rows.some((r: any) => r.title === "Neue Registrierung")).toBe(true);
    const pend = (await admin.call("GET", "/api/admin/employees?status=pending")).data.employees;
    expect(pend.length).toBe(1);
    expect((await admin.call("POST", `/api/admin/employees/${reg.data.id}/approve`, {})).status).toBe(200);
    expect(inbox.rows.find((r: any) => r.title === "Neue Registrierung").body).toContain("Objekte:");
    // own choice is already assigned – the worker sees exactly his objects
    expect((await lena.call("GET", "/api/sites")).data.sites.map((s: any) => s.code).sort()).toEqual(["HAUS-1", "HAUS-2"]);
    // Name/Telefon kommen aus dem Profil – keine Eingabe nötig
    const ok = await lena.call("POST", "/api/shift/start", { site_id: site("HAUS-1"), shift_type: "day" });
    expect(ok.status).toBe(200);
    expect(ok.data.shift.worker_name).toBe("Lena Krause");
    expect(ok.data.shift.worker_phone).toBe("+4915199887766");
  });

  test("bereits registriert ohne Objekt: wählt selbst, aber überschreibt nie die Leitstelle", async () => {
    const { client, site, db } = await setup();
    db.query("DELETE FROM employee_object_assignments WHERE user_id = (SELECT id FROM users WHERE username = 'anna')").run();
    const anna = client("anna"); await anna.login();
    expect((await anna.call("GET", "/api/sites")).data.sites.length).toBe(0);
    expect((await anna.call("GET", "/api/sites/choices")).data.sites.length).toBeGreaterThan(0);
    expect((await anna.call("POST", "/api/me/sites", { site_ids: [] })).status).toBe(400);
    expect((await anna.call("POST", "/api/me/sites", { site_ids: [site("HAUS-3")] })).status).toBe(200);
    expect((await anna.call("GET", "/api/sites")).data.sites.map((s: any) => s.code)).toEqual(["HAUS-3"]);
    expect((await anna.call("POST", "/api/me/sites", { site_ids: [site("HAUS-4")] })).status).toBe(409);
    const admin = client("admin"); await admin.login();
    expect((await admin.call("POST", "/api/me/sites", { site_ids: [site("HAUS-4")] })).status).toBe(403);
  });

  test("nur zugewiesene, aktive Objekte; deaktiviertes Objekt sperrt", async () => {
    const { client, site } = await setup();
    const admin = client("admin"); await admin.login();
    const e = await admin.call("POST", "/api/admin/employees", { first_name: "Tom", last_name: "Weber", phone: "0170 1234567", password: "Start-Passwort-1", site_ids: [site("HAUS-2")] });
    expect(e.status).toBe(201);
    const tom = await loginFresh(client("m491701234567"));
    expect((await tom.call("GET", "/api/sites")).data.sites.map((s: any) => s.code)).toEqual(["HAUS-2"]);
    expect((await tom.call("POST", "/api/shift/start", { site_id: site("HAUS-3"), shift_type: "day" })).status).toBe(403);
    await admin.call("POST", `/api/admin/objects/${site("HAUS-2")}`, { status: "inactive" });
    expect((await tom.call("POST", "/api/shift/start", { site_id: site("HAUS-2"), shift_type: "day" })).status).toBe(400);
  });
});

describe("Live-Status und Verstöße", () => {
  test("SAFE → PENDING → OVERDUE → CRITICAL, genau ein Verstoß pro Fenster", async () => {
    const { clock, client, site } = await setup(T(2026, 12, 14, 6, 0));
    const anna = client("anna"); await anna.login();
    await anna.call("POST", "/api/shift/start", { site_id: site("HAUS-1"), shift_type: "day", ...W });
    const admin = client("admin"); await admin.login();
    const st = async () => (await admin.call("GET", "/api/admin/live")).data.rows[0].status;
    clock.set(T(2026, 12, 14, 6, 11, 59)); expect(await st()).toBe("SAFE");
    clock.set(T(2026, 12, 14, 6, 12, 0)); expect(await st()).toBe("PENDING");
    clock.set(T(2026, 12, 14, 6, 15, 0)); expect(await st()).toBe("OVERDUE");
    clock.set(T(2026, 12, 14, 6, 24, 59)); expect(await st()).toBe("OVERDUE");
    clock.set(T(2026, 12, 14, 6, 25, 0)); expect(await st()).toBe("CRITICAL");
    // mehrfaches Abfragen erzeugt keine Duplikate
    for (let i = 0; i < 3; i++) await admin.call("GET", "/api/admin/violations");
    const v = (await admin.call("GET", "/api/admin/violations")).data;
    expect(v.total).toBe(1);
    expect(v.rows[0].type).toBe("missed_checkin");
    expect(v.rows[0].no).toBe("V-00001");
    // Kritisch-Meldung genau einmal im Posteingang
    const crit = (await admin.call("GET", "/api/inbox")).data.rows.filter((r: any) => r.priority === "critical");
    expect(crit.length).toBe(1);
    // späte Meldung ergänzt den Verstoß (keinen zweiten)
    clock.set(T(2026, 12, 14, 6, 26, 0));
    await anna.call("POST", "/api/shift/checkin", { request_id: reqId() });
    const v2 = (await admin.call("GET", "/api/admin/violations")).data;
    expect(v2.total).toBe(1);
    expect(v2.rows[0].overdue_ms).toBe(11 * MIN);
    expect(v2.rows[0].resolved_at).toBe(T(2026, 12, 14, 6, 26, 0));
    expect(await st()).toBe("SAFE");
    // Dashboard-Kennzahlen
    const d = (await admin.call("GET", "/api/admin/dashboard")).data.cards;
    expect(d.active_shifts).toBe(1); expect(d.violations_today).toBe(1); expect(d.confirmed).toBe(1);
  });

  test("Meldung nach Frist ohne vorherigen Abruf → Verstoß „verspätet“", async () => {
    const { clock, client, site, db } = await setup(T(2026, 12, 14, 6, 0));
    const anna = client("anna"); await anna.login();
    await anna.call("POST", "/api/shift/start", { site_id: site("HAUS-1"), shift_type: "day", ...W });
    clock.set(T(2026, 12, 14, 6, 19, 0));
    await anna.call("POST", "/api/shift/checkin", { request_id: reqId() });
    const v = db.query("SELECT type, overdue_ms FROM violations").all() as any[];
    expect(v).toEqual([{ type: "late_checkin", overdue_ms: 4 * MIN }]);
  });

  test("Leitstelle beendet vergessene Schicht → unberechtigtes Ende; ungültig markieren; manueller Verstoß mit Verlauf", async () => {
    const { clock, client, site } = await setup(T(2026, 12, 14, 6, 0));
    const anna = client("anna"); await anna.login(); const ben = client("ben"); await ben.login();
    const s1 = (await anna.call("POST", "/api/shift/start", { site_id: site("HAUS-1"), shift_type: "day", ...W })).data.shift;
    const s2 = (await ben.call("POST", "/api/shift/start", { site_id: site("HAUS-2"), shift_type: "day", ...W })).data.shift;
    clock.advance(5 * MIN);
    const admin = client("admin"); await admin.login();
    expect((await admin.call("POST", `/api/admin/shifts/${s1.id}/close`, { reason: "Abmeldung vergessen" })).status).toBe(200);
    expect((await admin.call("POST", `/api/admin/shifts/${s2.id}/invalidate`, { reason: "x" })).status).toBe(400);
    expect((await admin.call("POST", `/api/admin/shifts/${s2.id}/invalidate`, { reason: "Falsches Objekt" })).status).toBe(200);
    const types = (await admin.call("GET", "/api/admin/violations")).data.rows.map((r: any) => r.type).sort();
    expect(types).toEqual(["invalid_shift", "unauthorized_end"]);
    const sh = (await admin.call("GET", `/api/admin/shifts/${s1.id}`)).data.shift;
    expect(sh.status_db).toBe("interrupted");
    const man = await admin.call("POST", "/api/admin/violations", { user_id: s1.user_id, shift_id: s1.id, comment: "Uniform unvollständig" });
    expect(man.status).toBe(201);
    await admin.call("POST", `/api/admin/violations/${man.data.id}`, { status: "under_review", comment: "Rücksprache folgt" });
    await admin.call("POST", `/api/admin/violations/${man.data.id}`, { note: "Intern: zweiter Fall" });
    await admin.call("POST", `/api/admin/violations/${man.data.id}`, { status: "confirmed" });
    const det = (await admin.call("GET", `/api/admin/violations/${man.data.id}`)).data;
    expect(det.violation.status).toBe("confirmed");
    expect(det.events.map((e: any) => e.kind)).toEqual(["created", "status", "note", "status"]);
    expect(det.events[1].from_status).toBe("new"); expect(det.events[1].to_status).toBe("under_review");
    expect((await admin.call("POST", `/api/admin/violations/${man.data.id}`, { status: "weg" })).status).toBe(400);
  });

  test("Korrektur mit Grund bleibt nachvollziehbar; Löschen behält Verstöße und schreibt Schnappschuss ins Journal", async () => {
    const { clock, client, site, db } = await setup(T(2026, 12, 14, 6, 0));
    const anna = client("anna"); await anna.login();
    const s = (await anna.call("POST", "/api/shift/start", { site_id: site("HAUS-1"), shift_type: "day", ...W })).data.shift;
    clock.set(T(2026, 12, 14, 6, 20)); await anna.call("POST", "/api/shift/checkin", { request_id: reqId() });
    clock.set(T(2026, 12, 14, 7, 0)); await anna.call("POST", `/api/shift/${s.id}/end`);
    const admin = client("admin"); await admin.login();
    expect((await admin.call("POST", `/api/admin/shifts/${s.id}/adjust`, { field: "ended_at", value: T(2026, 12, 14, 6, 55) })).status).toBe(400);
    const adj = await admin.call("POST", `/api/admin/shifts/${s.id}/adjust`, { field: "ended_at", value: T(2026, 12, 14, 6, 55), reason: "Uhr am Objekt falsch" });
    expect(adj.status).toBe(200);
    expect(adj.data.adjustments[0].old_value).toBe(String(T(2026, 12, 14, 7, 0)));
    expect(adj.data.shift.ended_at).toBe(T(2026, 12, 14, 6, 55));
    expect((await admin.call("POST", `/api/admin/shifts/${s.id}/delete`, { reason: "Testdienst" })).status).toBe(200);
    // 06:20 verspätet (Frist 06:15) + Frist 06:35 bis Dienstende 07:00 verpasst → 2 Verstöße, bleiben nach dem Löschen erhalten
    expect((db.query("SELECT type FROM violations WHERE shift_id = ? ORDER BY id").all(s.id) as any[]).map((r) => r.type)).toEqual(["late_checkin", "missed_checkin"]);
    expect((db.query("SELECT overdue_ms FROM violations WHERE type = 'missed_checkin'").get() as any).overdue_ms).toBe(25 * MIN);
    const log = (await admin.call("GET", "/api/admin/audit?action=shift.delete")).data.rows[0];
    expect(JSON.parse(log.prev_value).shift.id).toBe(s.id);
    expect(log.description).toBe("Testdienst");
  });

  test("manuell angelegte Schicht (Nachtrag) und Mitarbeiter-Statistik", async () => {
    const { clock, client, db } = await setup(T(2026, 12, 14, 12, 0));
    const admin = client("admin"); await admin.login();
    const anna = (db.query("SELECT id FROM users WHERE username='anna'").get() as any).id;
    const siteId = (db.query("SELECT id FROM sites WHERE code='HAUS-4'").get() as any).id;
    expect((await admin.call("POST", "/api/admin/shifts", { user_id: anna, site_id: siteId, started_at: T(2026, 12, 14, 6, 0), ended_at: T(2026, 12, 14, 10, 0) })).status).toBe(400);
    const r = await admin.call("POST", "/api/admin/shifts", { user_id: anna, site_id: siteId, started_at: T(2026, 12, 14, 6, 0), ended_at: T(2026, 12, 14, 10, 0), reason: "Papierprotokoll nachgetragen" });
    expect(r.status).toBe(201);
    const emp = (await admin.call("GET", `/api/admin/employees/${anna}`)).data;
    expect(emp.stats.total_shifts).toBe(1);
    expect(emp.stats.total_ms).toBe(4 * 3_600_000);
    expect(emp.shifts[0].object).toBe("Haus 4");
  });
});

describe("Rollen und Rechte (serverseitig)", () => {
  test("Dispatcher: sieht Live, darf keine Mitarbeiter anlegen, keine Admins sehen, nichts exportieren", async () => {
    const { client } = await setup();
    const admin = client("admin"); await admin.login();
    expect((await mkAdmin(admin, "disp", "dispatcher")).status).toBe(201);
    const d = await loginFresh(client("disp"));
    expect((await d.call("GET", "/api/admin/live")).status).toBe(200);
    expect((await d.call("POST", "/api/admin/employees", { first_name: "Xx", last_name: "Yy", phone: "0151 1111111", password: "Start-Passwort-1" })).status).toBe(403);
    expect((await d.call("GET", "/api/admin/admins")).status).toBe(403);
    expect((await d.call("GET", "/api/admin/audit")).status).toBe(403);
    expect((await d.call("GET", "/api/admin/export/shifts")).status).toBe(403);
    expect((await d.call("POST", "/api/admin/settings", { checkin_interval_min: "20" })).status).toBe(403);
    // Mitarbeiter haben gar keinen Zugang
    const anna = client("anna"); await anna.login();
    expect((await anna.call("GET", "/api/admin/dashboard")).status).toBe(403);
  });

  test("Auditor: nur lesen + exportieren", async () => {
    const { client, site } = await setup();
    const admin = client("admin"); await admin.login();
    await mkAdmin(admin, "aud", "auditor");
    const a = await loginFresh(client("aud"));
    expect((await a.call("GET", "/api/admin/audit")).status).toBe(200);
    expect((await a.call("GET", "/api/admin/export/violations?format=xlsx")).status).toBe(200);
    expect((await a.call("POST", `/api/admin/objects/${site("HAUS-1")}`, { name: "X" })).status).toBe(403);
    expect((await a.call("POST", "/api/admin/violations", { user_id: 2, comment: "test test" })).status).toBe(403);
  });

  test("keine Selbst-Erhöhung, keine fremden Rechte vergeben, Super Admin geschützt", async () => {
    const { client, db } = await setup();
    const admin = client("admin"); await admin.login();
    expect((await mkAdmin(admin, "ops", "custom", ["dashboard.view", "admins.view", "admins.manage"])).status).toBe(201);
    const ops = await loginFresh(client("ops"));
    const opsId = (db.query("SELECT id FROM users WHERE username='ops'").get() as any).id;
    const superId = (db.query("SELECT id FROM users WHERE username='admin'").get() as any).id;
    // sich selbst Rechte geben
    expect((await ops.call("POST", `/api/admin/admins/${opsId}`, { admin_role: "custom", permissions: ["dashboard.view", "admins.manage", "settings.manage"] })).status).toBe(403);
    // Super Admin ernennen
    expect((await mkAdmin(ops, "xx2", "super_admin")).status).toBe(403);
    // Rechte vergeben, die man selbst nicht hat
    expect((await mkAdmin(ops, "xx3", "custom", ["settings.manage"])).status).toBe(403);
    expect((await mkAdmin(ops, "xx4", "custom", ["dashboard.view"])).status).toBe(201);
    // Super Admin sperren / Passwort ändern
    expect((await ops.call("POST", `/api/admin/admins/${superId}`, { status: "suspended" })).status).toBe(403);
    expect((await ops.call("POST", `/api/admin/admins/${superId}/password`, { password: "Hacked-Pass-1" })).status).toBe(403);
    // letzter Super Admin kann sich nicht selbst herabstufen / sperren
    expect((await admin.call("POST", `/api/admin/admins/${superId}`, { admin_role: "dispatcher" })).status).toBe(403);
    // alles im Journal, Rechteänderung mit vorher/nachher
    const acts = (await admin.call("GET", "/api/admin/audit?limit=200")).data.rows.map((r: any) => r.action);
    expect(acts).toContain("admin.create");
  });

  test("Sperre eines Admins beendet seine Sitzungen sofort", async () => {
    const { client, db } = await setup();
    const admin = client("admin"); await admin.login();
    await mkAdmin(admin, "disp", "dispatcher");
    const d = await loginFresh(client("disp"));
    const id = (db.query("SELECT id FROM users WHERE username='disp'").get() as any).id;
    expect((await admin.call("POST", `/api/admin/admins/${id}`, { status: "suspended", reason: "Austritt" })).status).toBe(200);
    expect((await d.call("GET", "/api/admin/live")).status).toBe(401);
    expect((await client("disp").login(NEWPW)).status).toBe(403);
  });
});

describe("Admin-Journal", () => {
  test("unveränderlich – auch direkt in der Datenbank", async () => {
    const { client, db } = await setup();
    const admin = client("admin"); await admin.login();
    await admin.call("POST", "/api/admin/settings", { checkin_interval_min: "20" });
    const n = (db.query("SELECT COUNT(*) n FROM admin_activity_logs").get() as any).n;
    expect(n).toBeGreaterThanOrEqual(2);  // login + settings
    expect(() => db.query("UPDATE admin_activity_logs SET action = 'x'").run()).toThrow();
    expect(() => db.query("DELETE FROM admin_activity_logs").run()).toThrow();
    const row = (await admin.call("GET", "/api/admin/audit?action=settings.update")).data.rows[0];
    expect(JSON.parse(row.prev_value)).toEqual({ checkin_interval_min: "15" });
    expect(JSON.parse(row.new_value)).toEqual({ checkin_interval_min: "20" });
    expect(row.actor_name).toBe("Leitstelle Test");
  });

  test("fehlgeschlagene Admin-Anmeldung wird protokolliert", async () => {
    const { client } = await setup();
    await client("admin").login("falsch");
    const admin = client("admin"); await admin.login();
    const rows = (await admin.call("GET", "/api/admin/audit?action=auth.login_failed")).data.rows;
    expect(rows.length).toBe(1);
  });
});

describe("Sitzungen und 2FA", () => {
  test("Sitzungsliste, erzwungenes Abmelden, Leerlauf-Zeitlimit", async () => {
    const { clock, client } = await setup();
    const a1 = client("admin"); await a1.login();
    const a2 = client("admin"); await a2.login();
    const list = (await a1.call("GET", "/api/admin/sessions?active=1")).data.sessions;
    expect(list.length).toBe(2);
    const mine = (await a1.call("GET", "/api/me")).data.user.session_uid;
    const other = list.find((s: any) => s.uid !== mine);
    expect((await a1.call("POST", `/api/admin/sessions/${mine}/end`)).status).toBe(400);
    expect((await a1.call("POST", `/api/admin/sessions/${other.uid}/end`)).status).toBe(200);
    expect((await a2.call("GET", "/api/admin/live")).status).toBe(401);
    const ended = (await a1.call("GET", "/api/admin/sessions")).data.sessions.find((s: any) => s.uid === other.uid);
    expect(ended.end_reason).toBe("forced_logout");
    // 8 h Leerlauf → abgelaufen
    clock.advance(8 * 60 * MIN + 1000);
    expect((await a1.call("GET", "/api/admin/live")).status).toBe(401);
  });

  test("2FA einrichten → Anmeldung verlangt Code", async () => {
    const { clock, client } = await setup();
    const admin = client("admin"); await admin.login();
    const s = (await admin.call("POST", "/api/auth/2fa/setup")).data;
    expect(s.otpauth).toStartWith("otpauth://totp/");
    expect((await admin.call("POST", "/api/auth/2fa/enable", { code: "000000" })).status).toBe(400);
    const code = await totpAt(s.secret, Math.floor(clock.now() / 30000));
    expect((await admin.call("POST", "/api/auth/2fa/enable", { code })).status).toBe(200);
    const c = client("admin");
    const r1 = await c.login();
    expect(r1.status).toBe(401); expect(r1.data.error).toBe("totp_required");
    const r2 = await c.call("POST", "/api/auth/login", { username: "admin", password: PW, totp: await totpAt(s.secret, Math.floor(clock.now() / 30000)) });
    expect(r2.status).toBe(200);
  });
});

describe("Einstellungen, Export, Suche", () => {
  test("Einstellungen versioniert; laufende Schicht behält ihren Stand ohne „übernehmen“", async () => {
    const { client, site } = await setup(T(2026, 12, 14, 6, 0));
    const anna = client("anna"); await anna.login();
    const s = (await anna.call("POST", "/api/shift/start", { site_id: site("HAUS-1"), shift_type: "day", ...W })).data.shift;
    const admin = client("admin"); await admin.login();
    const r = await admin.call("POST", "/api/admin/settings", { checkin_interval_min: "30", warn_min: "5" });
    expect(r.data.version).toBe(2);
    expect((await admin.call("GET", `/api/admin/shifts/${s.id}`)).data.shift.interval_min).toBe(15);
    const h = (await admin.call("GET", "/api/admin/settings")).data.history;
    expect(h.length).toBe(2);
    expect((await admin.call("POST", "/api/admin/settings", { warn_min: "abc" })).status).toBe(400);
    expect((await admin.call("POST", "/api/admin/settings", { unbekannt: "1" })).status).toBe(400);
  });

  test("CSV und echtes XLSX, Formel-Schutz, Export im Journal", async () => {
    const { clock, client, site } = await setup(T(2026, 12, 14, 6, 0));
    const ben = client("ben"); await ben.login();
    await ben.call("POST", "/api/shift/start", { site_id: site("HAUS-2"), shift_type: "day", ...W, worker_name: "=HYPERLINK(1) Test" });
    clock.advance(20 * MIN);
    const admin = client("admin"); await admin.login();
    const csv = await admin.call("GET", "/api/admin/export/shifts?format=csv");
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(csv.data);
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text).toContain("'=HYPERLINK(1) Test");
    const x = await admin.call("GET", "/api/admin/export/violations?format=xlsx");
    const b = new Uint8Array(x.data);
    expect([b[0], b[1], b[2], b[3]]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(x.headers.get("content-disposition")).toContain(".xlsx");
    const logs = (await admin.call("GET", "/api/admin/audit?action=report.export")).data.rows;
    expect(logs.length).toBe(2);
  });

  test("Globale Suche nach Personal-Nr., Name und Objekt; Analytics", async () => {
    const { clock, client, site } = await setup(T(2026, 12, 14, 6, 0));
    const anna = client("anna"); await anna.login();
    const s = (await anna.call("POST", "/api/shift/start", { site_id: site("STREIFE-3"), shift_type: "day", ...W })).data.shift;
    clock.set(T(2026, 12, 14, 6, 10)); await anna.call("POST", "/api/shift/checkin", { request_id: reqId() });
    clock.set(T(2026, 12, 14, 6, 30)); await anna.call("POST", "/api/shift/checkin", { request_id: reqId() });
    clock.set(T(2026, 12, 14, 7, 0)); await anna.call("POST", `/api/shift/${s.id}/end`);
    const admin = client("admin"); await admin.login();
    expect((await admin.call("GET", "/api/admin/search?q=LS-0002")).data.results[0].title).toBe("Anna Test");
    expect((await admin.call("GET", "/api/admin/search?q=streife 3")).data.results[0].kind).toBe("object");
    const a = (await admin.call("GET", `/api/admin/analytics?from=${T(2026, 12, 1, 0, 0)}&to=${T(2026, 12, 15, 0, 0)}`)).data;
    expect(a.kpi.shifts).toBe(1);
    expect(a.kpi.confirmations).toBe(2);
    expect(a.kpi.punctuality).toBe(50);
    expect(a.kpi.violations).toBe(2);   // 06:30 verspätet + Frist 06:45 bis Dienstende verpasst
    expect(a.kpi.by_type).toMatchObject({ late_checkin: 1, missed_checkin: 1 });
    expect(a.series.length).toBe(14);
  });

  test("Mitarbeiter sieht eigene Übersicht, keine fremden Daten", async () => {
    const { client } = await setup();
    const anna = client("anna"); await anna.login();
    const o = await anna.call("GET", "/api/me/overview");
    expect(o.status).toBe(200);
    expect(o.data.sites.length).toBe(18);
    expect((await anna.call("GET", "/api/admin/employees")).status).toBe(403);
  });
});

describe("Sprachen", () => {
  test("Konto-Sprache steuert Push-Texte; Standardsprache Russisch einstellbar", async () => {
    const { clock, client, site, db } = await setup(T(2026, 12, 14, 6, 0));
    const { notificationTick } = await import("../server/lib/push");
    const anna = client("anna"); await anna.login();
    expect((await anna.call("POST", "/api/me/lang", { lang: "xx" })).status).toBe(400);
    expect((await anna.call("POST", "/api/me/lang", { lang: "ru" })).status).toBe(200);
    await anna.call("POST", "/api/shift/start", { site_id: site("HAUS-3"), shift_type: "day", ...W });
    clock.set(T(2026, 12, 14, 6, 15, 0));
    await notificationTick(db, clock, null);
    const n = db.query("SELECT title, body FROM notifications WHERE kind = 'reminder'").get() as any;
    expect(n.title).toBe("⏰ Пора отметиться · Дом 3");
    expect(n.body).toContain("15 минут прошло");
    const pend = (await anna.call("GET", "/api/push/pending")).data;
    expect(pend.lang).toBe("ru");
    const admin = client("admin"); await admin.login();
    expect((await admin.call("POST", "/api/admin/settings", { default_language: "ru" })).status).toBe(200);
    expect((await anna.call("GET", "/api/config")).data.default_language).toBe("ru");
  });
});

describe("Robustheit der API", () => {
  test("JSON ohne Objekt (null, Zahl, Liste, kaputt) → 400 statt Serverfehler", async () => {
    const { client } = await setup();
    const admin = client("admin"); await admin.login();
    for (const raw of ["null", "42", "[]", "\"text\"", "{kaputt"]) {
      const r = await admin.call("POST", "/api/admin/employees", undefined, raw, { "content-type": "application/json" });
      expect(r.status).toBe(400);
      expect(r.data.error).toBe("invalid_json");
    }
    const g = client("anna"); await g.login();
    const r = await g.call("POST", "/api/shift/checkin", undefined, "null", { "content-type": "application/json" });
    expect(r.status).toBe(400);
  });
});

describe("Gemeinsames Leitstellen-Konto", () => {
  test("gemeinsamer Login: jeder kann sich anmelden, Konto bleibt fixiert", async () => {
    const { db, clock, client } = await setup();
    const { ensureSharedAdminPassword } = await import("../server/lib/lion");
    const SECRET = "Gemeinsam-Test-7"; // im Betrieb: Cloudflare-Secret SHARED_ADMIN_PASSWORD
    await ensureSharedAdminPassword(db as any, "Leitstelle1", SECRET, clock.now());
    const h1 = (db.query("SELECT password_hash h FROM users WHERE username = 'Leitstelle1'").get() as any).h;
    await ensureSharedAdminPassword(db as any, "Leitstelle1", SECRET, clock.now());
    expect((db.query("SELECT password_hash h FROM users WHERE username = 'Leitstelle1'").get() as any).h).toBe(h1); // unchanged secret: no re-hash

    // two devices, any spelling of the login, no forced password change, no 2FA step
    const a = client("leitstelle1"); const r1 = await a.login(SECRET);
    expect(r1.status).toBe(200);
    const b = client("LEITSTELLE1"); expect((await b.login(SECRET)).status).toBe(200);
    expect((await b.login(SECRET.toLowerCase())).status).toBe(401); // password is case-sensitive
    const me = (await a.call("GET", "/api/me")).data;
    expect(me.user.must_change_pw).toBeFalsy();
    expect(me.shared).toBe(true);
    expect((await a.call("GET", "/api/admin/dashboard")).status).toBe(200);

    // nobody can lock the others out
    expect((await a.call("POST", "/api/auth/password", { current: SECRET, next: "Anderes-Passwort-1" })).status).toBe(403);
    expect((await a.call("POST", "/api/auth/2fa/setup")).status).toBe(403);
    const id = (db.query("SELECT id FROM users WHERE username = 'Leitstelle1'").get() as any).id;
    const admin = client("admin"); await admin.login();
    expect((await admin.call("POST", `/api/admin/admins/${id}/password`, { password: "Anderes-Passwort-1" })).status).toBe(403);
    expect((await admin.call("POST", `/api/admin/admins/${id}`, { status: "suspended" })).status).toBe(403);
    expect((await admin.call("POST", `/api/admin/admins/${id}`, { admin_role: "auditor" })).status).toBe(403);
    expect((await admin.call("POST", `/api/admin/employees/${id}/password`, { password: "Anderes-Passwort-1" })).status).toBe(403);

    // even if changed directly in the database, the next start restores it
    db.query("UPDATE users SET status = 'suspended', active = 0, password_hash = 'x', must_change_pw = 1 WHERE id = ?").run(id);
    await ensureSharedAdminPassword(db as any, "Leitstelle1", SECRET, clock.now());
    expect((await client("Leitstelle1").login(SECRET)).status).toBe(200);
    expect((db.query("SELECT COUNT(*) n FROM users WHERE username = 'Leitstelle1' COLLATE NOCASE").get() as any).n).toBe(1);
  });
});
