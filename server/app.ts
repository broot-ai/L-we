import type { DB } from "./lib/dbcore";
import { getSettings } from "./lib/dbcore";
import type { Clock } from "./lib/time";
import { OffsetClock } from "./lib/time";
import { ApiError, bad, forbidden, notFound } from "./lib/errors";
import * as S from "./lib/services";
import * as A from "./lib/auth";
import type { VapidKeys } from "./lib/push";
import { sendPushToUser } from "./lib/push";

export interface AppConfig {
  secureCookies: boolean;
  /** Liefert die App-Dateien (HTML/JS/CSS). Bun: aus dist/, Cloudflare: Workers Assets. */
  serveStatic?: (req: Request) => Promise<Response>;
  demo: boolean;
  vapid: VapidKeys | null;
  testTimeControl?: boolean;  // nur für E2E-Tests
}

const MAX_PHOTO = 1.8 * 1024 * 1024;   // Fotos liegen in der Datenbank; der Browser verkleinert vorher auf ~0,3 MB
const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });

const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "permissions-policy": "geolocation=(), microphone=(), camera=(self)",
  "content-security-policy": "default-src 'self'; img-src 'self' blob: data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

function sniffImage(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}


export function createApp(db: DB, clock: Clock, cfg: AppConfig) {
  const deleteFile = (name: string) => { db.query("DELETE FROM photos WHERE name = ?").run(name); };

  async function body(req: Request): Promise<any> {
    try { return await req.json(); } catch { throw bad("invalid_json", "Ungültige Anfrage."); }
  }
  const num = (v: string | null | undefined) => (v && /^\d+$/.test(v) ? parseInt(v, 10) : undefined);

  async function api(req: Request, url: URL, ip: string): Promise<Response> {
    const p = url.pathname; const m = req.method;
    // CSRF-Schutz: schreibende Anfragen müssen den eigenen Header tragen (fremde Seiten können ihn nicht setzen).
    if (m !== "GET" && m !== "HEAD" && req.headers.get("x-prosafe") !== "1") throw forbidden("Ungültige Anfrage-Herkunft.");

    if (p === "/api/config" && m === "GET") {
      const s = getSettings(db);
      return json({ demo: cfg.demo, server_time: clock.now(), vapid_public_key: cfg.vapid?.publicKey ?? null,
        shift_windows: { day: [s.day_start, s.day_end], night: [s.night_start, s.night_end] }, checkin_interval_min: +s.checkin_interval_min });
    }
    // ─── Testzeit (nur E2E) ───
    if (cfg.testTimeControl && clock instanceof OffsetClock && p === "/api/test/advance" && m === "POST") {
      const b = await body(req); clock.offset += Number(b.ms) || 0; return json({ server_time: clock.now() });
    }
    if (p === "/api/auth/login" && m === "POST") {
      const b = await body(req);
      const r = await A.login(db, clock, b.username, b.password, ip);
      return json({ user: r.user }, 200, { "set-cookie": A.cookieHeader(r.token, cfg.secureCookies) });
    }

    const token = A.readCookie(req);
    const user = await A.sessionUser(db, clock, token);
    if (p === "/api/auth/logout" && m === "POST") {
      // Abmelden beendet NIEMALS den Dienst.
      await A.logout(db, clock, token, user);
      return json({ ok: true }, 200, { "set-cookie": A.cookieHeader("", cfg.secureCookies, 0) });
    }
    if (!user) throw new ApiError(401, "unauthenticated", "Bitte anmelden.");

    if (p === "/api/me" && m === "GET") return json({ user, server_time: clock.now() });
    if (p === "/api/auth/password" && m === "POST") {
      const b = await body(req); await A.changePassword(db, clock, user, b.current, b.next, token!);
      return json({ ok: true });
    }
    if (user.must_change_pw) throw new ApiError(403, "must_change_password", "Bitte zuerst das Passwort ändern.");

    // ─── Push ───
    if (p === "/api/push/subscribe" && m === "POST") {
      const b = await body(req);
      const ep = String(b.endpoint ?? "");
      if (!/^https:\/\//.test(ep) || ep.length > 1000) throw bad("invalid_endpoint", "Ungültiges Push-Abo.");
      db.query("INSERT INTO push_subscriptions (user_id, endpoint, created_at) VALUES (?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id")
        .run(user.id, ep, clock.now());
      return json({ ok: true });
    }
    if (p === "/api/push/unsubscribe" && m === "POST") {
      const b = await body(req);
      db.query("DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?").run(user.id, String(b.endpoint ?? ""));
      return json({ ok: true });
    }
    if (p === "/api/push/status" && m === "GET") {
      const n = (db.query("SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?").get(user.id) as any).n;
      return json({ server_configured: !!cfg.vapid, subscriptions: n });
    }
    if (p === "/api/push/test" && m === "POST") {
      db.query("INSERT INTO notifications (user_id, kind, title, body, created_at) VALUES (?,?,?,?,?)")
        .run(user.id, "test", "Löwe Service · Test", "Push-Benachrichtigungen funktionieren auf diesem Gerät.", clock.now());
      return json(await sendPushToUser(db, cfg.vapid, user.id, clock.now()));
    }
    if (p === "/api/push/pending" && m === "GET") {
      const rows = db.query(`SELECT n.id, n.kind, n.title, n.body, n.created_at, n.due_at, s.next_due_at, s.ended_at FROM notifications n
                             LEFT JOIN shifts s ON s.id = n.shift_id
                             WHERE n.user_id = ? AND n.delivered = 0 AND n.created_at > ? ORDER BY n.id`).all(user.id, clock.now() - 3_600_000) as any[];
      if (rows.length) db.query(`UPDATE notifications SET delivered = 1 WHERE id IN (${rows.map(() => "?").join(",")})`).run(...rows.map((r) => r.id));
      // Erinnerungen, die inzwischen erledigt sind (schon bestätigt / Dienst beendet), nicht mehr anzeigen.
      const live = rows.filter((r) => !(r.kind === "prewarn" || r.kind.startsWith("reminder")) || (r.ended_at == null && r.next_due_at === r.due_at));
      // Pro Art nur die neueste anzeigen (sonst stapeln sich Wiederholungen)
      const latest = new Map<string, any>();
      for (const r of live) latest.set(r.kind.startsWith("reminder") ? "reminder" : r.kind === "escalation" ? "esc-" + r.id : r.kind, r);
      return json({ notifications: [...latest.values()].map(({ id, kind, title, body, created_at, due_at }) => ({ id, kind, title, body, created_at, due_at })), server_time: clock.now() });
    }

    // ─── Mitarbeiter ───
    if (p === "/api/sites" && m === "GET") return json({ sites: S.listSites(db) });
    if (p === "/api/shift/current" && m === "GET") return json({ shift: S.getActiveShift(db, clock, user.id), last_contact: S.lastContact(db, user.id), server_time: clock.now() });
    if (p === "/api/shift/start" && m === "POST") {
      const b = await body(req); return json({ shift: S.startShift(db, clock, user, Number(b.site_id), b.shift_type, { name: b.worker_name, phone: b.worker_phone }), server_time: clock.now() });
    }
    if (p === "/api/shift/checkin" && m === "POST") {
      const b = await body(req); const r = S.checkin(db, clock, user, b.request_id);
      return json({ ...r, server_time: clock.now() });
    }
    let mm = p.match(/^\/api\/shift\/(\d+)\/end$/);
    if (mm && m === "POST") return json({ shift: S.endShift(db, clock, user, +mm[1]), server_time: clock.now() });
    if (p === "/api/shifts/mine" && m === "GET") return json({ shifts: S.myShifts(db, clock, user), server_time: clock.now() });
    mm = p.match(/^\/api\/shifts\/(\d+)$/);
    if (mm && m === "GET") return json({ shift: S.shiftDetail(db, clock, user, +mm[1]), server_time: clock.now() });

    if (p === "/api/incidents" && m === "GET") return json({ incidents: S.listIncidents(db, user, { status: url.searchParams.get("status") ?? undefined }) });
    if (p === "/api/incidents" && m === "POST") {
      if (user.role !== "guard") throw forbidden();
      const ct = req.headers.get("content-type") ?? "";
      let fields: any; let photo: File | null = null;
      if (ct.startsWith("multipart/form-data")) {
        const fd = await req.formData();
        fields = { category: fd.get("category"), urgency: fd.get("urgency"), description: fd.get("description") };
        const f = fd.get("photo"); if (f && typeof f !== "string" && f.size > 0) photo = f;
      } else fields = await body(req);
      let photo_file: string | null = null, photo_mime: string | null = null;
      if (photo) {
        if (photo.size > MAX_PHOTO) throw bad("photo_too_large", "Foto ist zu groß (max. 1,8 MB).");
        const bytes = new Uint8Array(await photo.arrayBuffer());
        photo_mime = sniffImage(bytes);
        if (!photo_mime) throw bad("photo_type", "Nur JPEG, PNG oder WebP.");
        photo_file = Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString("hex");
        db.query("INSERT INTO photos (name, mime, data) VALUES (?, ?, ?)").run(photo_file, photo_mime, bytes);
      }
      try {
        return json({ incident: S.createIncident(db, clock, user, { ...fields, photo_file, photo_mime }) }, 201);
      } catch (e) { if (photo_file) deleteFile(photo_file); throw e; }
    }
    mm = p.match(/^\/api\/incidents\/(\d+)$/);
    if (mm && m === "GET") return json({ incident: S.getIncident(db, user, +mm[1]) });
    mm = p.match(/^\/api\/incidents\/(\d+)\/photo$/);
    if (mm && m === "GET") {
      const ph = S.incidentPhoto(db, user, +mm[1]);
      const row = db.query("SELECT data FROM photos WHERE name = ?").get(ph.file) as any;
      if (!row) throw notFound();
      return new Response(new Uint8Array(row.data), { headers: { "content-type": ph.mime, "cache-control": "private, no-store", "content-disposition": "inline" } });
    }

    if (p === "/api/handover" && m === "GET") {
      const site = num(url.searchParams.get("site_id"));
      if (!site) throw bad("site_required", "Objekt fehlt.");
      return json({ notes: S.listHandover(db, clock, user, site) });
    }
    if (p === "/api/handover" && m === "POST") { const b = await body(req); return json({ notes: S.addHandover(db, clock, user, b.body) }, 201); }

    // ─── Leitstelle (Admin) – jede Route prüft die Rolle serverseitig ───
    if (p.startsWith("/api/admin/")) {
      if (user.role !== "admin") throw forbidden();
      const q = url.searchParams;
      if (p === "/api/admin/overview" && m === "GET")
        return json(S.overview(db, clock, { site_id: num(q.get("site_id")), status: q.get("status") || undefined, date: q.get("date") || undefined, shift_type: q.get("shift_type") || undefined }));
      mm = p.match(/^\/api\/admin\/shifts\/(\d+)\/ack$/);
      if (mm && m === "POST") { const b = await body(req); return json({ shift: S.acknowledge(db, clock, user, +mm[1], b.comment) }); }
      mm = p.match(/^\/api\/admin\/shifts\/(\d+)\/delete$/);
      if (mm && m === "POST") return json(S.adminDeleteShift(db, clock, user, +mm[1]));
      mm = p.match(/^\/api\/admin\/shifts\/(\d+)\/close$/);
      if (mm && m === "POST") { const b = await body(req); return json({ shift: S.adminCloseShift(db, clock, user, +mm[1], b.reason) }); }
      const jf = { site_id: num(q.get("site_id")), user_id: num(q.get("user_id")), date_from: q.get("date_from") || undefined, date_to: q.get("date_to") || undefined, shift_type: q.get("shift_type") || undefined, status: q.get("status") || undefined };
      if (p === "/api/admin/journal" && m === "GET") return json({ shifts: S.journal(db, clock, jf), server_time: clock.now() });
      if (p === "/api/admin/journal.csv" && m === "GET") {
        return new Response(S.journalCsv(db, clock, jf), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="prosafe-schichten.csv"`, "cache-control": "no-store" } });
      }
      mm = p.match(/^\/api\/admin\/incidents\/(\d+)$/);
      if (mm && m === "POST") { const b = await body(req); return json({ incident: S.updateIncident(db, clock, user, +mm[1], b) }); }
      if (p === "/api/admin/users" && m === "GET") return json({ users: S.listUsers(db) });
      if (p === "/api/admin/users" && m === "POST") { const b = await body(req); return json(await S.createUser(db, clock, user, b), 201); }
      mm = p.match(/^\/api\/admin\/users\/(\d+)$/);
      if (mm && m === "POST") { const b = await body(req); return json(await S.updateUser(db, clock, user, +mm[1], b)); }
      if (p === "/api/admin/sites" && m === "GET") return json({ sites: S.listSites(db, true) });
      if (p === "/api/admin/sites" && m === "POST") { const b = await body(req); return json(S.createSite(db, clock, user, b.code), 201); }
      mm = p.match(/^\/api\/admin\/sites\/(\d+)$/);
      if (mm && m === "POST") { const b = await body(req); return json(S.setSiteActive(db, clock, user, +mm[1], !!b.active)); }
      if (p === "/api/admin/settings" && m === "GET") return json({ settings: getSettings(db) });
      if (p === "/api/admin/settings" && m === "POST") { const b = await body(req); return json({ settings: S.updateSettings(db, clock, user, b) }); }
      if (p === "/api/admin/retention/run" && m === "POST") return json(S.retentionCleanup(db, clock, deleteFile));
    }

    throw notFound("Unbekannter Endpunkt.");
  }



  return async function fetch(req: Request, server?: { requestIP(r: Request): { address: string } | null }): Promise<Response> {
    const url = new URL(req.url);
    const ip = req.headers.get("cf-connecting-ip") ?? server?.requestIP(req)?.address ?? "local";
    let res: Response;
    try {
      if (url.pathname.startsWith("/api/")) res = await api(req, url, ip);
      else if (cfg.serveStatic) res = await cfg.serveStatic(req);
      else res = new Response("Not found", { status: 404 });
    } catch (e) {
      if (e instanceof ApiError) res = json({ error: e.code, message: e.message }, e.status);
      else {
        console.error(e);
        res = json({ error: "server_error", message: "Interner Fehler. Bitte erneut versuchen." }, 500);
      }
    }
    res = new Response(res.body, res);                     // Kopfzeilen veränderbar machen
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.headers.set(k, v);
    return res;
  };
}

