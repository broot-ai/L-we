import { describe, test, expect } from "bun:test";
import { hashPassword } from "../server/lib/password";
import { setup, T, reqId, PW, W } from "./helpers";
import { notificationTick } from "../server/lib/push";
import { createApp } from "../server/app";
import { openDb, seedSites } from "../server/lib/db";
import { TestClock } from "../server/lib/time";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MIN = 60_000;

describe("Kernablauf 06:00 → 06:15 → 06:19 → 06:34", () => {
  test("Beispiel aus dem Lastenheft", async () => {
    const { clock, client, site } = await setup(T(2026, 12, 14, 6, 0));
    const anna = client("anna"); await anna.login();
    const start = await anna.call("POST", "/api/shift/start", { site_id: site("HAUS-1"), shift_type: "day", ...W });
    expect(start.status).toBe(200);
    expect(start.data.shift.next_due_at).toBe(T(2026, 12, 14, 6, 15));
    expect(start.data.shift.status).toBe("Im Dienst");


    // 06:19 – Überfällig seit 00:04 (ab 06:15, nicht ab Schichtbeginn)
    clock.set(T(2026, 12, 14, 6, 19));
    const cur = await anna.call("GET", "/api/shift/current");
    expect(cur.data.shift.status).toBe("Überfällig");
    expect(cur.data.shift.overdue_ms).toBe(4 * MIN);

    const ci = await anna.call("POST", "/api/shift/checkin", { request_id: reqId() });
    expect(ci.status).toBe(200);
    expect(ci.data.checkin.overdue_ms).toBe(4 * MIN);
    expect(ci.data.checkin.due_at).toBe(T(2026, 12, 14, 6, 15));
    expect(ci.data.shift.next_due_at).toBe(T(2026, 12, 14, 6, 34));
    expect(ci.data.shift.status).toBe("Im Dienst");

    // Verlauf behält die 4 Minuten
    const mine = await anna.call("GET", "/api/shifts/mine");
    expect(mine.data.shifts[0].checkins).toEqual([{ due_at: T(2026, 12, 14, 6, 15), checked_at: T(2026, 12, 14, 6, 19), overdue_ms: 4 * MIN }]);
  });

  test("Neuladen / zweites Gerät: Fristen kommen vom Server und bleiben gleich", async () => {
    const { clock, client, site } = await setup();
    const phone1 = client("anna"); await phone1.login();
    await phone1.call("POST", "/api/shift/start", { site_id: site("HAUS-2"), shift_type: "day", ...W });
    clock.advance(7 * MIN);
    const phone2 = client("anna"); await phone2.login();                     // anderes Telefon
    const a = await phone1.call("GET", "/api/shift/current");
    const b = await phone2.call("GET", "/api/shift/current");
    expect(a.data.shift.next_due_at).toBe(b.data.shift.next_due_at);
    expect(b.data.shift.next_due_at).toBe(T(2026, 12, 14, 6, 15));
    expect(b.data.server_time).toBe(T(2026, 12, 14, 6, 7));                // Client rechnet mit Serverzeit, nicht Handyuhr
  });

  test("Client-Zeitstempel werden ignoriert (keine Rückdatierung nach Offline)", async () => {
    const { clock, client, site } = await setup();
    const anna = client("anna"); await anna.login();
    await anna.call("POST", "/api/shift/start", { site_id: site("HAUS-3"), shift_type: "day", ...W });
    clock.set(T(2026, 12, 14, 6, 30));                                       // war offline, sendet erst jetzt
    const ci = await anna.call("POST", "/api/shift/checkin", { request_id: reqId(), checked_at: T(2026, 12, 14, 6, 15) });
    expect(ci.data.checkin.checked_at).toBe(T(2026, 12, 14, 6, 30));
    expect(ci.data.checkin.overdue_ms).toBe(15 * MIN);
  });
});

describe("Meldung jederzeit möglich", () => {
  test("vorzeitige Meldung um 06:10 zählt, nächste Frist 06:25; 10-s-Sperre gegen Mehrfachtippen", async () => {
    const { clock, client, site } = await setup(T(2026, 12, 14, 6, 0));
    const anna = client("anna"); await anna.login();
    await anna.call("POST", "/api/shift/start", { site_id: site("HAUS-1"), shift_type: "day", ...W });
    clock.set(T(2026, 12, 14, 6, 10));
    const r = await anna.call("POST", "/api/shift/checkin", { request_id: reqId() });
    expect(r.status).toBe(200);
    expect(r.data.checkin.overdue_ms).toBe(0);
    expect(r.data.shift.next_due_at).toBe(T(2026, 12, 14, 6, 25));
    clock.set(T(2026, 12, 14, 6, 10, 5));
    expect((await anna.call("POST", "/api/shift/checkin", { request_id: reqId() })).status).toBe(409);
    clock.set(T(2026, 12, 14, 6, 10, 11));
    expect((await anna.call("POST", "/api/shift/checkin", { request_id: reqId() })).data.shift.next_due_at).toBe(T(2026, 12, 14, 6, 25, 11));
  });

  test("Name mit Vor- und Nachname und Telefon sind Pflicht; Leitstelle sieht beides", async () => {
    const { client, site } = await setup();
    const anna = client("anna"); await anna.login();
    const s = (x: any) => anna.call("POST", "/api/shift/start", { site_id: site("EINGANG-1"), shift_type: "day", ...x });
    expect((await s({})).status).toBe(400);
    expect((await s({ worker_name: "Max", worker_phone: "0151 2345678" })).data.message).toContain("Vor- und Nachnamen");
    expect((await s({ worker_name: "Max Mustermann", worker_phone: "123" })).data.message).toContain("Telefonnummer");
    expect((await s({ worker_name: "  Max   Mustermann ", worker_phone: "+49 (151) 234-5678" })).status).toBe(200);
    const admin = client("admin"); await admin.login();
    const row = (await admin.call("GET", "/api/admin/overview")).data.rows.find((r: any) => r.site_code === "EINGANG-1");
    expect(row.user_name).toBe("Max Mustermann");
    expect(row.worker_phone).toBe("+49 (151) 234-5678");
    // nächstes Mal vorausgefüllt
    expect((await anna.call("GET", "/api/shift/current")).data.last_contact).toEqual({ name: "Max Mustermann", phone: "+49 (151) 234-5678" });
  });
});

describe("Doppeltipp und gleichzeitige Anfragen", () => {
  test("gleiche request_id zweimal → ein Eintrag, Frist einmal verschoben", async () => {
    const { clock, client, site, db } = await setup();
    const anna = client("anna"); await anna.login();
    await anna.call("POST", "/api/shift/start", { site_id: site("HAUS-4"), shift_type: "day", ...W });
    clock.set(T(2026, 12, 14, 6, 16));
    const id = reqId();
    const [a, b] = await Promise.all([anna.call("POST", "/api/shift/checkin", { request_id: id }), anna.call("POST", "/api/shift/checkin", { request_id: id })]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect([a.data.duplicate, b.data.duplicate].sort()).toEqual([false, true]);
    expect((db.query("SELECT COUNT(*) n FROM checkins").get() as any).n).toBe(1);
    expect(b.data.shift.next_due_at).toBe(T(2026, 12, 14, 6, 31));
  });

  test("zwei verschiedene Anfragen gleichzeitig über echten HTTP-Server → genau eine zählt", async () => {
    const dir = mkdtempSync(join(tmpdir(), "prosafe-http-"));
    const file = join(dir, "db.sqlite");
    const clock = new TestClock(T(2026, 12, 14, 6, 0));
    const db = openDb(file); seedSites(db, clock.now());
    db.query("INSERT INTO users (username, display_name, password_hash, role, active, must_change_pw, created_at) VALUES ('anna','Anna',?, 'guard',1,0,0)").run(await hashPassword(PW));
    db.query("INSERT INTO employee_object_assignments (user_id, site_id, assigned_at) SELECT 1, id, 0 FROM sites WHERE code = 'HAUS-5'").run();
    // zwei Server-Instanzen mit EIGENEN DB-Verbindungen auf dieselbe Datei (wie zwei Prozesse)
    const mk = () => Bun.serve({ port: 0, fetch: createApp(openDb(file), clock, { secureCookies: false, demo: false, vapid: null }) });
    const s1 = mk(), s2 = mk();
    try {
      const login = await fetch(`http://localhost:${s1.port}/api/auth/login`, { method: "POST", headers: { "x-prosafe": "1", "content-type": "application/json" }, body: JSON.stringify({ username: "anna", password: PW }) });
      const cookie = login.headers.get("set-cookie")!.split(";")[0];
      const h = { "x-prosafe": "1", "content-type": "application/json", cookie };
      const site = (db.query("SELECT id FROM sites WHERE code='HAUS-5'").get() as any).id;
      await fetch(`http://localhost:${s1.port}/api/shift/start`, { method: "POST", headers: h, body: JSON.stringify({ site_id: site, shift_type: "day", ...W }) });
      clock.set(T(2026, 12, 14, 6, 15, 30));
      const rs = await Promise.all([s1, s2, s1, s2].map((s) => fetch(`http://localhost:${s.port}/api/shift/checkin`, { method: "POST", headers: h, body: JSON.stringify({ request_id: reqId() }) })));
      const codes = rs.map((r) => r.status).sort();
      expect(codes).toEqual([200, 409, 409, 409]);
      expect((db.query("SELECT COUNT(*) n FROM checkins").get() as any).n).toBe(1);
      expect((db.query("SELECT next_due_at FROM shifts").get() as any).next_due_at).toBe(T(2026, 12, 14, 6, 30, 30));
    } finally { s1.stop(true); s2.stop(true); }
  });

  test("zwei gleichzeitige Dienst-Anmeldungen → nur ein offener Dienst", async () => {
    const { client, site, db } = await setup();
    const anna = client("anna"); await anna.login();
    const rs = await Promise.all([
      anna.call("POST", "/api/shift/start", { site_id: site("HAUS-1"), shift_type: "day", ...W }),
      anna.call("POST", "/api/shift/start", { site_id: site("HAUS-2"), shift_type: "day", ...W }),
    ]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((db.query("SELECT COUNT(*) n FROM shifts WHERE ended_at IS NULL").get() as any).n).toBe(1);
  });
});

describe("Nacht und Zeitumstellung", () => {
  test("Nachtschicht über Mitternacht und Winterzeit-Umstellung bleibt ein Datensatz", async () => {
    // 24.10.2026 18:00 → 25.10.2026 06:00, in der Nacht 03:00 → 02:00 (Winterzeit)
    const { clock, client, site, db } = await setup(T(2026, 10, 24, 18, 0));
    const anna = client("anna"); await anna.login();
    const st = await anna.call("POST", "/api/shift/start", { site_id: site("EINGANG-1"), shift_type: "night", ...W });
    expect(st.data.shift.planned_start).toBe(T(2026, 10, 24, 18, 0));
    expect(st.data.shift.planned_end).toBe(T(2026, 10, 25, 6, 0));
    expect(st.data.shift.planned_end - st.data.shift.planned_start).toBe(13 * 60 * MIN);   // 13 echte Stunden
    // Meldungen im 15-Minuten-Takt bis zum Ende
    let n = 0;
    for (let t = T(2026, 10, 24, 18, 15); t <= T(2026, 10, 25, 6, 0); t += 15 * MIN) {
      clock.set(t); const r = await anna.call("POST", "/api/shift/checkin", { request_id: reqId() }); expect(r.status).toBe(200); n++;
    }
    expect(n).toBe(52);                                                       // 13 h × 4
    const sh = (await anna.call("GET", "/api/shift/current")).data.shift;
    const end = await anna.call("POST", `/api/shift/${sh.id}/end`);
    expect(end.data.shift.ended_at - end.data.shift.started_at).toBe(13 * 60 * MIN);
    expect((db.query("SELECT COUNT(*) n FROM shifts").get() as any).n).toBe(1);
    expect((db.query("SELECT MAX(overdue_ms) m FROM checkins").get() as any).m).toBe(0);
  });

  test("Nachtschicht nach Mitternacht gestartet gehört zum Fenster ab Vortag 18:00", async () => {
    const { client, site } = await setup(T(2026, 12, 15, 1, 30));
    const anna = client("anna"); await anna.login();
    const st = await anna.call("POST", "/api/shift/start", { site_id: site("EINGANG-2"), shift_type: "night", ...W });
    expect(st.data.shift.planned_start).toBe(T(2026, 12, 14, 18, 0));
    expect(st.data.shift.planned_end).toBe(T(2026, 12, 15, 6, 0));
  });

  test("Sommerzeit-Umstellung (29.03.2026) verschiebt keine Frist", async () => {
    const { clock, client, site } = await setup(T(2026, 3, 29, 1, 50));
    const anna = client("anna"); await anna.login();
    const st = await anna.call("POST", "/api/shift/start", { site_id: site("AUSGANG-1"), shift_type: "night", ...W });
    expect(st.data.shift.next_due_at - st.data.shift.started_at).toBe(15 * MIN);
    clock.set(st.data.shift.next_due_at);                                      // Wandzeit springt 02:00→03:00, Frist bleibt 15 echte Minuten
    expect((await anna.call("POST", "/api/shift/checkin", { request_id: reqId() })).data.checkin.overdue_ms).toBe(0);
  });

  test("Einstellbare Schichtzeiten", async () => {
    const { client, site } = await setup(T(2026, 12, 14, 7, 0));
    const admin = client("admin"); await admin.login();
    await admin.call("POST", "/api/admin/settings", { day_start: "07:00", day_end: "19:00", checkin_interval_min: "20" });
    const anna = client("anna"); await anna.login();
    const st = await anna.call("POST", "/api/shift/start", { site_id: site("AUSGANG-2"), shift_type: "day", ...W });
    expect(st.data.shift.planned_start).toBe(T(2026, 12, 14, 7, 0));
    expect(st.data.shift.planned_end).toBe(T(2026, 12, 14, 19, 0));
    expect(st.data.shift.next_due_at).toBe(T(2026, 12, 14, 7, 20));
  });
});

describe("Ausloggen ≠ Dienst abmelden", () => {
  test("Logout lässt den Dienst offen, Leitstelle sieht Überfälligkeit weiter", async () => {
    const { clock, client, site } = await setup();
    const anna = client("anna"); await anna.login();
    await anna.call("POST", "/api/shift/start", { site_id: site("STREIFE-1"), shift_type: "day", ...W });
    expect((await anna.call("POST", "/api/auth/logout")).status).toBe(200);
    expect((await anna.call("GET", "/api/shift/current")).status).toBe(401);
    clock.set(T(2026, 12, 14, 6, 25));
    const admin = client("admin"); await admin.login();
    const ov = await admin.call("GET", "/api/admin/overview");
    const row = ov.data.rows[0];
    expect(row.site_code).toBe("STREIFE-1");
    expect(row.status).toBe("Überfällig");
    expect(row.overdue_ms).toBe(10 * MIN);
    await anna.login();
    expect((await anna.call("GET", "/api/shift/current")).data.shift.site_code).toBe("STREIFE-1");
  });

  test("Objekt nicht während des Dienstes wechselbar; nach Abmelden neuer Dienst möglich", async () => {
    const { client, site } = await setup();
    const anna = client("anna"); await anna.login();
    const a = await anna.call("POST", "/api/shift/start", { site_id: site("STREIFE-2"), shift_type: "day", ...W });
    expect((await anna.call("POST", "/api/shift/start", { site_id: site("STREIFE-3"), shift_type: "day", ...W })).status).toBe(409);
    await anna.call("POST", `/api/shift/${a.data.shift.id}/end`);
    expect((await anna.call("POST", "/api/shift/start", { site_id: site("STREIFE-3"), shift_type: "day", ...W })).status).toBe(200);
  });
});

describe("Leitstelle", () => {
  test("zwei Mitarbeiter auf einem Objekt: getrennte Fristen, Überfällige oben, Nicht besetzt", async () => {
    const { clock, client, site } = await setup();
    const anna = client("anna"); await anna.login();
    const ben = client("ben"); await ben.login();
    await anna.call("POST", "/api/shift/start", { site_id: site("HAUS-7"), shift_type: "day", ...W, worker_name: "Anna Test" });
    clock.set(T(2026, 12, 14, 6, 5));
    await ben.call("POST", "/api/shift/start", { site_id: site("HAUS-7"), shift_type: "day", ...W, worker_name: "Ben Test" });
    clock.set(T(2026, 12, 14, 6, 17));
    const admin = client("admin"); await admin.login();
    const ov = (await admin.call("GET", "/api/admin/overview")).data;
    const zw = ov.rows.filter((r: any) => r.site_code === "HAUS-7");
    expect(zw.length).toBe(2);
    expect(ov.rows[0].user_name).toBe("Anna Test");
    expect(ov.rows[0].status).toBe("Überfällig");
    expect(ov.rows[1].user_name).toBe("Ben Test");
    expect(ov.rows[1].status).toBe("Im Dienst");
    expect(ov.rows[1].next_due_at).toBe(T(2026, 12, 14, 6, 20));
    // alle übrigen 17 Objekte sind unbesetzt; alte Codes sind deaktiviert und erscheinen nicht
    expect(ov.rows.find((r: any) => r.site_code === "HAUS-8").status).toBe("Nicht besetzt");
    expect(ov.rows.every((r: any) => /^(HAUS|EINGANG|AUSGANG|STREIFE)(-\d)?$/.test(r.site_code))).toBe(true);
    expect(ov.counts).toEqual({ overdue: 1, active: 2, empty: 17 });
    const onlyOverdue = (await admin.call("GET", "/api/admin/overview?status=%C3%9Cberf%C3%A4llig")).data.rows;
    expect(onlyOverdue.length).toBe(1);
  });

  test("„Zur Kenntnis genommen“ setzt den Timer NICHT zurück", async () => {
    const { clock, client, site, db } = await setup();
    const anna = client("anna"); await anna.login();
    const s = (await anna.call("POST", "/api/shift/start", { site_id: site("STREIFE-4"), shift_type: "day", ...W })).data.shift;
    clock.set(T(2026, 12, 14, 6, 22));
    const admin = client("admin"); await admin.login();
    const r = await admin.call("POST", `/api/admin/shifts/${s.id}/ack`, { comment: "Telefonisch versucht" });
    expect(r.status).toBe(200);
    expect(r.data.shift.status).toBe("Überfällig");
    expect(r.data.shift.next_due_at).toBe(T(2026, 12, 14, 6, 15));
    expect(r.data.shift.acknowledged.comment).toBe("Telefonisch versucht");
    expect((db.query("SELECT COUNT(*) n FROM checkins").get() as any).n).toBe(0);
  });

  test("vergessene Schicht schließen nur mit Grund; Verlauf bleibt erhalten", async () => {
    const { clock, client, site, db } = await setup();
    const anna = client("anna"); await anna.login();
    const s = (await anna.call("POST", "/api/shift/start", { site_id: site("STREIFE-5"), shift_type: "day", ...W })).data.shift;
    clock.set(T(2026, 12, 14, 6, 15)); await anna.call("POST", "/api/shift/checkin", { request_id: reqId() });
    clock.set(T(2026, 12, 14, 19, 0));
    const admin = client("admin"); await admin.login();
    expect((await admin.call("POST", `/api/admin/shifts/${s.id}/close`, { reason: "" })).status).toBe(400);
    const r = await admin.call("POST", `/api/admin/shifts/${s.id}/close`, { reason: "Abmeldung vergessen, telefonisch bestätigt" });
    expect(r.data.shift.end_reason).toBe("admin");
    expect(r.data.shift.closed_by_name).toBe("Leitstelle Test");
    expect(r.data.shift.checkins.length).toBe(1);
    expect(r.data.shift.close_reason).toBe("Abmeldung vergessen, telefonisch bestätigt");
  });

  test("CSV-Export mit Filter, Semikolon, BOM und Schutz vor Formeln", async () => {
    const { clock, client, site, db } = await setup();
    // Name mit Formel-Zeichen wird in der CSV entschärft
    const anna = client("anna"); await anna.login(); const ben = client("ben"); await ben.login();
    await anna.call("POST", "/api/shift/start", { site_id: site("HAUS-1"), shift_type: "day", ...W });
    await ben.call("POST", "/api/shift/start", { site_id: site("HAUS-2"), shift_type: "day", ...W, worker_name: "=HYPERLINK(1) Test" });
    clock.advance(MIN);
    const admin = client("admin"); await admin.login();
    const r = await admin.call("GET", `/api/admin/journal.csv?site_id=${site("HAUS-2")}`);
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(r.data);
    expect(text.charCodeAt(0)).toBe(0xfeff);
    const lines = text.trim().split("\r\n");
    expect(lines.length).toBe(2);
    expect(lines[1]).toContain("Haus 2;'=HYPERLINK(1) Test;0151 2345678;Tagschicht");
  });

  test("Meldeintervall ändern: neue Dienste sofort; laufende nur mit apply_running, ohne rückwirkende Überfälligkeit", async () => {
    const { clock, client, site } = await setup(T(2026, 12, 14, 6, 0));
    const anna = client("anna"); await anna.login();
    await anna.call("POST", "/api/shift/start", { site_id: site("HAUS-4"), shift_type: "day", ...W });
    const admin = client("admin"); await admin.login();
    await admin.call("POST", "/api/admin/settings", { checkin_interval_min: "30" });
    expect((await anna.call("GET", "/api/shift/current")).data.shift.next_due_at).toBe(T(2026, 12, 14, 6, 15));   // unverändert
    clock.set(T(2026, 12, 14, 6, 5));
    await admin.call("POST", "/api/admin/settings", { checkin_interval_min: "10", apply_running: true });
    expect((await anna.call("GET", "/api/shift/current")).data.shift.next_due_at).toBe(T(2026, 12, 14, 6, 10));   // Beginn + 10
    clock.set(T(2026, 12, 14, 6, 40));
    await admin.call("POST", "/api/admin/settings", { checkin_interval_min: "20", apply_running: true });
    const s = (await anna.call("GET", "/api/shift/current")).data.shift;
    expect(s.next_due_at).toBe(T(2026, 12, 14, 6, 40));                                                            // frühestens jetzt
    expect(s.interval_min).toBe(20);
    expect((await admin.call("POST", "/api/admin/settings", { checkin_interval_min: "0" })).status).toBe(400);
  });

  test("Leitstelle kann eine Schicht löschen (auch laufend); Mitarbeiter darf das nicht", async () => {
    const { clock, client, site, db } = await setup();
    const anna = client("anna"); await anna.login();
    const s = (await anna.call("POST", "/api/shift/start", { site_id: site("HAUS-3"), shift_type: "day", ...W })).data.shift;
    clock.set(T(2026, 12, 14, 6, 15)); await anna.call("POST", "/api/shift/checkin", { request_id: reqId() });
    await anna.call("POST", "/api/incidents", { category: "Sonstiges", urgency: "niedrig", description: "bleibt erhalten" });
    expect((await anna.call("POST", `/api/admin/shifts/${s.id}/delete`)).status).toBe(403);
    const admin = client("admin"); await admin.login();
    expect((await admin.call("POST", `/api/admin/shifts/${s.id}/delete`)).status).toBe(200);
    expect((db.query("SELECT COUNT(*) n FROM shifts").get() as any).n).toBe(0);
    expect((db.query("SELECT COUNT(*) n FROM checkins").get() as any).n).toBe(0);
    expect((db.query("SELECT COUNT(*) n FROM incidents").get() as any).n).toBe(1);
    expect((await anna.call("GET", "/api/shift/current")).data.shift).toBeNull();      // Mitarbeiter kann neu anmelden
    expect((await admin.call("POST", `/api/admin/shifts/${s.id}/delete`)).status).toBe(404);
  });

  test("kein Ereignis-/Audit-Journal mehr", async () => {
    const { client, db } = await setup();
    const admin = client("admin"); await admin.login();
    expect((await admin.call("GET", "/api/admin/events")).status).toBe(404);
    expect(db.query("SELECT name FROM sqlite_master WHERE name = 'events'").get()).toBeNull();
  });
});

describe("Zugriffsschutz", () => {
  test("Mitarbeiter sieht keine fremden Schichten, Meldungen, Fotos, Admin-Routen", async () => {
    const { client, site } = await setup();
    const anna = client("anna"); await anna.login(); const ben = client("ben"); await ben.login();
    const s = (await anna.call("POST", "/api/shift/start", { site_id: site("HAUS-3"), shift_type: "day", ...W })).data.shift;
    const fd = new FormData();
    fd.set("category", "Sachschaden"); fd.set("urgency", "mittel"); fd.set("description", "Tor beschädigt");
    fd.set("photo", new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], "x.jpg", { type: "image/jpeg" }));
    const inc = (await anna.call("POST", "/api/incidents", undefined, fd)).data.incident;
    expect((await ben.call("GET", `/api/shifts/${s.id}`)).status).toBe(404);
    expect((await ben.call("GET", `/api/incidents/${inc.id}`)).status).toBe(404);
    expect((await ben.call("GET", `/api/incidents/${inc.id}/photo`)).status).toBe(404);
    expect((await ben.call("GET", "/api/incidents")).data.incidents).toEqual([]);
    for (const p of ["/api/admin/overview", "/api/admin/journal", "/api/admin/users", "/api/admin/events", "/api/admin/journal.csv"])
      expect((await ben.call("GET", p)).status).toBe(403);
    expect((await ben.call("POST", `/api/admin/shifts/${s.id}/close`, { reason: "Hack-Versuch" })).status).toBe(403);
    expect((await ben.call("POST", `/api/shift/${s.id}/end`)).status).toBe(404);
    // Handover: Ben hat keinen Dienst auf MG480 → kein Zugriff
    expect((await ben.call("GET", `/api/handover?site_id=${site("HAUS-3")}`)).status).toBe(403);
  });

  test("ohne Anmeldung und ohne CSRF-Header kein Zugriff", async () => {
    const { client, app } = await setup();
    const anon = client("niemand");
    expect((await anon.call("GET", "/api/shift/current")).status).toBe(401);
    const anna = client("anna"); await anna.login();
    const r = await app(new Request("http://test/api/shift/start", { method: "POST", headers: { cookie: anna.cookie, "content-type": "application/json" }, body: "{}" }));
    expect(r.status).toBe(403);
  });

  test("falsches Passwort, Sperre nach 5 Versuchen, deaktiviertes Konto", async () => {
    const { client, db } = await setup();
    const x = client("anna");
    for (let i = 0; i < 5; i++) expect((await x.login("falsch")).status).toBe(401);
    expect((await x.login()).status).toBe(429);
    db.query("UPDATE users SET active = 0, status = 'suspended' WHERE username = 'ben'").run();
    expect((await client("ben").login()).status).toBe(403);
  });

  test("Erstes Login erzwingt Passwortwechsel", async () => {
    const { client, db } = await setup();
    db.query("UPDATE users SET must_change_pw = 1 WHERE username = 'anna'").run();
    const anna = client("anna"); await anna.login();
    expect((await anna.call("GET", "/api/shift/current")).status).toBe(403);
    expect((await anna.call("POST", "/api/auth/password", { current: PW, next: "Ganz-Neues-Pw-9" })).status).toBe(200);
    expect((await anna.call("GET", "/api/shift/current")).status).toBe(200);
  });
});

describe("Vorkommnisse und Übergabe", () => {
  test("Meldung mit Foto: Objekt automatisch, Foto privat, Admin bearbeitet", async () => {
    const { client, site, app } = await setup();
    const anna = client("anna"); await anna.login();
    await anna.call("POST", "/api/shift/start", { site_id: site("HAUS-4"), shift_type: "day", ...W });
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const fd = new FormData();
    fd.set("category", "Unbefugter Zutritt"); fd.set("urgency", "hoch"); fd.set("description", "Person am Zaun");
    fd.set("photo", new File([png], "zaun.png", { type: "image/png" }));
    const r = await anna.call("POST", "/api/incidents", undefined, fd);
    expect(r.status).toBe(201);
    expect(r.data.incident.site_code).toBe("HAUS-4");
    expect(r.data.incident.has_photo).toBe(true);
    expect(r.data.incident.status).toBe("Neu");
    expect(JSON.stringify(r.data)).not.toContain("uploads");                 // keine Dateipfade/öffentlichen Links
    const own = await anna.call("GET", `/api/incidents/${r.data.incident.id}/photo`);
    expect(own.status).toBe(200);
    expect(own.headers.get("content-type")).toBe("image/png");
    expect(own.headers.get("cache-control")).toContain("no-store");
    const anon = await app(new Request(`http://test/api/incidents/${r.data.incident.id}/photo`));
    expect(anon.status).toBe(401);
    const admin = client("admin"); await admin.login();
    expect((await admin.call("GET", `/api/incidents/${r.data.incident.id}/photo`)).status).toBe(200);
    const u = await admin.call("POST", `/api/admin/incidents/${r.data.incident.id}`, { status: "In Bearbeitung", comment: "Streife informiert" });
    expect(u.data.incident.status).toBe("In Bearbeitung");
    const mine = await anna.call("GET", `/api/incidents/${r.data.incident.id}`);
    expect(mine.data.incident.comments[0].body).toBe("Streife informiert");
    await admin.call("POST", `/api/admin/incidents/${r.data.incident.id}`, { status: "Erledigt" });
    expect((await anna.call("GET", "/api/incidents")).data.incidents[0].status).toBe("Erledigt");
  });

  test("Foto mit falschem Inhalt wird abgelehnt (Prüfung der Bytes, nicht der Endung)", async () => {
    const { client, site } = await setup();
    const anna = client("anna"); await anna.login();
    await anna.call("POST", "/api/shift/start", { site_id: site("HAUS-5"), shift_type: "day", ...W });
    const fd = new FormData();
    fd.set("category", "Sonstiges"); fd.set("urgency", "niedrig"); fd.set("description", "Test");
    fd.set("photo", new File(["<script>alert(1)</script>"], "x.jpg", { type: "image/jpeg" }));
    expect((await anna.call("POST", "/api/incidents", undefined, fd)).status).toBe(400);
  });

  test("Schichtübergabe: nächste Schicht auf demselben Objekt sieht die Notiz, andere Objekte nicht", async () => {
    const { client, site, clock } = await setup();
    const anna = client("anna"); await anna.login(); const ben = client("ben"); await ben.login();
    const s = (await anna.call("POST", "/api/shift/start", { site_id: site("HAUS-8"), shift_type: "day", ...W })).data.shift;
    await anna.call("POST", "/api/handover", { body: "Tor 2 klemmt, Schlüssel im Tresor." });
    await anna.call("POST", `/api/shift/${s.id}/end`);
    clock.advance(12 * 60 * MIN);
    await ben.call("POST", "/api/shift/start", { site_id: site("HAUS-7"), shift_type: "night", ...W });
    expect((await ben.call("GET", `/api/handover?site_id=${site("HAUS-8")}`)).status).toBe(403);
    const b2 = (await ben.call("GET", "/api/shift/current")).data.shift;
    await ben.call("POST", `/api/shift/${b2.id}/end`);
    await ben.call("POST", "/api/shift/start", { site_id: site("HAUS-8"), shift_type: "night", ...W });
    const notes = (await ben.call("GET", `/api/handover?site_id=${site("HAUS-8")}`)).data.notes;
    expect(notes[0].body).toBe("Tor 2 klemmt, Schlüssel im Tresor.");
  });
});

describe("Benachrichtigungen", () => {
  test("Erinnerung bei Fälligkeit, Eskalation an Leitstelle nach X Minuten – je genau einmal; Quittung stoppt Eskalation", async () => {
    const { clock, client, site, db } = await setup();
    const anna = client("anna"); await anna.login(); const ben = client("ben"); await ben.login();
    await anna.call("POST", "/api/shift/start", { site_id: site("EINGANG-1"), shift_type: "day", ...W });
    const bs = (await ben.call("POST", "/api/shift/start", { site_id: site("EINGANG-2"), shift_type: "day", ...W })).data.shift;
    clock.set(T(2026, 12, 14, 6, 15));
    let c = await notificationTick(db, clock, null);
    expect(c.map((x) => x.kind).sort()).toEqual(["reminder", "reminder"]);
    expect(await notificationTick(db, clock, null)).toEqual([]);               // kein Doppelversand
    const admin = client("admin"); await admin.login();
    await admin.call("POST", `/api/admin/shifts/${bs.id}/ack`, { comment: "erreicht" });
    clock.set(T(2026, 12, 14, 6, 20));                                        // Eskalation nach 5 min (Standard)
    c = await notificationTick(db, clock, null);
    expect(c.filter((x) => x.kind === "escalation")).toEqual([{ user_id: 1, kind: "escalation" }]);   // nur für Anna; Ben ist quittiert
    const pend = await anna.call("GET", "/api/push/pending");
    expect(pend.data.notifications.length).toBe(1);                          // nur die neueste Erinnerung
    expect(pend.data.notifications[0].kind).toBe("reminder-1");
    expect((await anna.call("GET", "/api/push/pending")).data.notifications).toEqual([]);
  });

  test("Web Push: VAPID-Signatur gültig, Nutzlast leer, abgelaufene Abos werden entfernt", async () => {
    const { generateVapidKeys, vapidFromEnv, sendPushToUser } = await import("../server/lib/push");
    const { db, clock } = await setup();
    const k = await generateVapidKeys();
    const keys = vapidFromEnv({ VAPID_PUBLIC_KEY: k.publicKey, VAPID_PRIVATE_KEY: k.privateKey, VAPID_SUBJECT: "mailto:test@example.com" })!;
    db.query("INSERT INTO push_subscriptions (user_id, endpoint, created_at) VALUES (2, 'https://push.example.com/abc', 0), (2, 'https://push.example.com/gone', 0)").run();
    const seen: any[] = [];
    const r = await sendPushToUser(db, keys, 2, clock.now(), async (ep, init) => { seen.push({ ep, init }); return { status: ep.endsWith("gone") ? 410 : 201 }; });
    expect(r.sent).toBe(1);
    const auth = (seen[0].init.headers as any).Authorization as string;
    const [, jwt, pub] = auth.match(/^vapid t=([^,]+), k=(.+)$/)!;
    const [h, p, sig] = jwt.split(".");
    expect(JSON.parse(Buffer.from(p, "base64url").toString()).aud).toBe("https://push.example.com");
    const pubKey = await crypto.subtle.importKey("raw", Buffer.from(pub, "base64url"), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pubKey, Buffer.from(sig, "base64url"), new TextEncoder().encode(`${h}.${p}`))).toBe(true);
    expect(seen[0].init.body).toBeUndefined();
    expect((db.query("SELECT COUNT(*) n FROM push_subscriptions").get() as any).n).toBe(1);
  });
});

describe("Erinnerung nach 15 Minuten", () => {
  test("Vorwarnung 1 min vorher, Erinnerung exakt bei 15:00, Wiederholung alle 3 min, Stopp nach Bestätigung", async () => {
    const { clock, client, site, db } = await setup(T(2026, 12, 14, 6, 0));
    const anna = client("anna"); await anna.login();
    await anna.call("POST", "/api/shift/start", { site_id: site("STREIFE-2"), shift_type: "day", ...W });
    const kinds = async () => (await notificationTick(db, clock, null)).map((x) => x.kind);
    clock.set(T(2026, 12, 14, 6, 13, 59)); expect(await kinds()).toEqual([]);
    clock.set(T(2026, 12, 14, 6, 14, 0)); expect(await kinds()).toEqual(["prewarn"]);
    clock.set(T(2026, 12, 14, 6, 14, 59)); expect(await kinds()).toEqual([]);
    clock.set(T(2026, 12, 14, 6, 15, 0)); expect(await kinds()).toEqual(["reminder"]);
    clock.set(T(2026, 12, 14, 6, 17, 59)); expect(await kinds()).toEqual([]);
    clock.set(T(2026, 12, 14, 6, 18, 0)); expect(await kinds()).toEqual(["reminder-1"]);
    clock.set(T(2026, 12, 14, 6, 21, 0)); expect((await kinds()).filter((k) => k !== "escalation")).toEqual(["reminder-2"]);
    await anna.call("POST", "/api/shift/checkin", { request_id: reqId() });
    // ausstehende, bereits erledigte Erinnerungen werden nicht mehr angezeigt
    expect((await anna.call("GET", "/api/push/pending")).data.notifications).toEqual([]);
    clock.set(T(2026, 12, 14, 6, 22, 0)); expect(await kinds()).toEqual([]);
  });

  test("Erinnerungen abschaltbar; Wiederholung einstellbar", async () => {
    const { clock, client, site, db } = await setup(T(2026, 12, 14, 6, 0));
    const admin = client("admin"); await admin.login();
    await admin.call("POST", "/api/admin/settings", { prewarn_min: "0", reminder_repeat_min: "0", escalation_enabled: "0" });
    expect((await admin.call("POST", "/api/admin/settings", { reminder_repeat_min: "99" })).status).toBe(400);
    const anna = client("anna"); await anna.login();
    await anna.call("POST", "/api/shift/start", { site_id: site("STREIFE-3"), shift_type: "day", ...W });
    clock.set(T(2026, 12, 14, 6, 14, 30)); expect(await notificationTick(db, clock, null)).toEqual([]);
    clock.set(T(2026, 12, 14, 6, 30, 0)); expect((await notificationTick(db, clock, null)).map((x) => x.kind)).toEqual(["reminder"]);
  });

  test("VAPID-Schlüssel werden automatisch erzeugt und beim Neustart wiederverwendet", async () => {
    const { loadOrCreateVapid } = await import("../server/lib/push");
    const { db } = await setup();
    const a = await loadOrCreateVapid({}, db); const b = await loadOrCreateVapid({}, db);
    expect(a.publicKey).toBe(b.publicKey);
    expect(Buffer.from(a.publicKey, "base64url").length).toBe(65);
  });
});

describe("Objekte", () => {
  test("18 Objekte in 4 Blöcken, alte Codes inaktiv, Anzeige-Namen", async () => {
    const { client, db } = await setup();
    const { groupSites, siteLabel } = await import("../server/lib/sites");
    const anna = client("anna"); await anna.login();
    const sites = (await anna.call("GET", "/api/sites")).data.sites;
    expect(sites.length).toBe(18);
    const g = groupSites(sites).map((b) => [b.title, b.sites.map((s: any) => siteLabel(s.code)).join(",")]);
    expect(g).toEqual([
      ["Häuser", "Haus 1,Haus 2,Haus 3,Haus 4,Haus 5,Haus 6,Haus 7,Haus 8"],
      ["Eingang allgemein", "Eingang 1,Eingang 2"], ["Ausgang allgemein", "Ausgang 1,Ausgang 2"],
      ["Streife", "Streife 1,Streife 2,Streife 3,Streife 4,Streife 5,Streife 6"],
    ]);
    // bestehende Datenbank mit alten Objekten: nach Migration deaktiviert, Start dort abgelehnt
    db.query("INSERT INTO sites (code, active, created_at) VALUES ('MG110', 1, 0)").run();
    const { readFileSync } = await import("node:fs");
    db.exec(readFileSync(join(import.meta.dir, "../server/migrations/002_objekte_bloecke.sql"), "utf8"));
    const old = (db.query("SELECT id, active FROM sites WHERE code = 'MG110'").get() as any);
    expect(old.active).toBe(0);
    expect((await anna.call("POST", "/api/shift/start", { site_id: old.id, shift_type: "day", ...W })).status).toBe(400);
    expect(groupSites([{ code: "HAUS-10" }, { code: "HAUS-9" }, { code: "TOR" }] as any).map((b) => b.sites.map((s: any) => s.code).join())).toEqual(["HAUS-9,HAUS-10", "TOR"]);
  });
});

describe("Aufbewahrung", () => {
  test("alte beendete Schichten und erledigte Meldungen werden gelöscht, offene bleiben", async () => {
    const { clock, client, site, db, dir } = await setup();
    const { retentionCleanup } = await import("../server/lib/services");
    const anna = client("anna"); await anna.login();
    const s = (await anna.call("POST", "/api/shift/start", { site_id: site("AUSGANG-2"), shift_type: "day", ...W })).data.shift;
    await anna.call("POST", "/api/incidents", { category: "Sonstiges", urgency: "niedrig", description: "alt und erledigt" });
    await anna.call("POST", `/api/shift/${s.id}/end`);
    db.query("UPDATE incidents SET status = 'Erledigt'").run();
    clock.advance(10 * MIN);
    await anna.call("POST", "/api/shift/start", { site_id: site("STREIFE-1"), shift_type: "day", ...W });   // läuft noch
    clock.advance(181 * 86_400_000);
    const r = retentionCleanup(db, clock, () => {});
    expect(r.shifts).toBe(1); expect(r.incidents).toBe(1);
    expect((db.query("SELECT COUNT(*) n FROM shifts").get() as any).n).toBe(1);
  });
});
