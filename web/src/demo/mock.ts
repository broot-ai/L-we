// Browser-Demo: ersetzt den Server durch eine Simulation im Browser.
// NUR für die Vorführung. Daten bleiben auf diesem Gerät; kein echter Dienst, kein Push.
import { plannedWindow } from "../../../server/lib/time";

import { SITE_CODES, siteLabel, siteOrder } from "../../../server/lib/sites";
const KEY = "ps_demo_state_v5";                              // v2: neue Objekte (Haus/Eingang/Ausgang/Streife)
try { localStorage.removeItem("ps_demo_state_v1"); localStorage.removeItem("ps_demo_state_v2"); localStorage.removeItem("ps_demo_state_v3"); localStorage.removeItem("ps_demo_state_v4"); localStorage.removeItem("ps_recent_sites"); } catch { /* egal */ }
const MIN = 60_000;

interface State {
  offset: number; offline: boolean; session: number | null; seq: number;
  users: any[]; sites: any[]; settings: Record<string, string>;
  shifts: any[]; checkins: any[]; acks: any[]; incidents: any[]; comments: any[]; handover: any[]; events: any[];
}

let S: State;
const now = () => Date.now() + S.offset;
const id = () => ++S.seq;
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* egal */ } };

function fresh(): State {
  const t = Date.now();
  const st: State = {
    offset: 0, offline: false, session: null, seq: 100,
    users: [
      { id: 1, username: "demo.leitstelle", display_name: "Leitstelle Demo", role: "admin", active: 1, must_change_pw: 0, created_at: t },
      { id: 2, username: "demo.wache1", display_name: "Wache Eins (Demo)", role: "guard", active: 1, must_change_pw: 0, created_at: t },
      { id: 3, username: "demo.wache2", display_name: "Wache Zwei (Demo)", role: "guard", active: 1, must_change_pw: 0, created_at: t },
      { id: 4, username: "demo.wache3", display_name: "Wache Drei (Demo)", role: "guard", active: 1, must_change_pw: 0, created_at: t },
    ],
    sites: SITE_CODES.map((code, i) => ({ id: i + 1, code, active: 1 })),
    settings: { day_start: "06:00", day_end: "18:00", night_start: "18:00", night_end: "06:00", checkin_interval_min: "15",
      reminder_enabled: "1", prewarn_min: "1", reminder_repeat_min: "3", escalation_enabled: "1", escalation_after_min: "5", retention_days: "180", audit_retention_days: "730" },
    shifts: [], checkins: [], acks: [], incidents: [], comments: [], handover: [], events: [],
  };
  S = st;
  // Etwas Betrieb für die Leitstelle: Wache Zwei im Dienst, Wache Drei überfällig.
  const mk = (uid: number, code: string, startedAgoMin: number, checkins: number[], worker_name: string, worker_phone: string) => {
    const started = t - startedAgoMin * MIN;
    const site = st.sites.find((s) => s.code === code)!;
    const type = type_(started);
    const w = plannedWindow(type, started, st.settings);
    const sh = { id: id(), user_id: uid, site_id: site.id, shift_type: type, started_at: started, ...w, interval_min: 15, next_due_at: started + 15 * MIN, worker_name, worker_phone, last_checkin_at: null as number | null, ended_at: null, end_reason: null, closed_by: null, close_reason: null };
    for (const late of checkins) {
      const at = sh.next_due_at + late * MIN;
      st.checkins.push({ id: id(), shift_id: sh.id, user_id: uid, due_at: sh.next_due_at, checked_at: at, overdue_ms: late * MIN });
      sh.last_checkin_at = at; sh.next_due_at = at + 15 * MIN;
    }
    st.shifts.push(sh);
  };
  // Vorführ-Stand: ALLE Posten besetzt (fiktive Personen, Nummern aus dem ungenutzten Block 0151 0000 xxxx).
  const NAMES = ["Lukas Schneider", "Anna Becker", "Jonas Wagner", "Lea Hoffmann", "Felix Schulz", "Marie Koch", "Paul Richter", "Sophie Klein",
    "Leon Wolf", "Emma Schröder", "Finn Neumann", "Mia Schwarz", "Elias Zimmermann", "Hannah Braun", "Noah Krüger", "Lina Hartmann", "Ben Lange", "Laura Werner"];
  SITE_CODES.forEach((code, i) => {
    const u = { id: id(), username: "demo." + code.toLowerCase(), display_name: `Posten ${siteLabel(code)} (Demo)`, role: "guard", active: 1, must_change_pw: 0, created_at: t };
    st.users.push(u);
    const startedAgo = 50 + ((i * 37) % 120);                 // seit 50–170 min im Dienst
    const lastAgo = 1 + ((i * 5) % 13);                       // letzte Meldung vor 1–13 min → alle „Im Dienst“
    const n = Math.floor((startedAgo - lastAgo) / 15);        // bisherige Meldungen im 15-min-Takt
    const late = Array.from({ length: n }, (_, k) => (k === n - 1 ? 0 : (i + k) % 7 === 0 ? 2 : 0));
    const phone = `0151 0000 ${String(4100 + i * 37).padStart(4, "0")}`;
    mk(u.id, code, startedAgo, late, NAMES[i], phone);
    const sh = st.shifts[st.shifts.length - 1];               // letzte Meldung exakt auf „vor lastAgo min“ legen
    const lastAt = t - lastAgo * MIN;
    const own = st.checkins.filter((c) => c.shift_id === sh.id);
    if (own.length) { const c = own[own.length - 1]; c.checked_at = lastAt; c.overdue_ms = Math.max(0, lastAt - c.due_at); }
    sh.last_checkin_at = own.length ? lastAt : null;
    sh.next_due_at = (own.length ? lastAt : sh.started_at) + 15 * MIN;
  });
  st.handover.push({ id: id(), site_id: st.sites.find((s) => s.code === "HAUS-1")!.id, author_id: 3, body: "Tor 2 schließt schwer. Schlüssel liegt im Tresor.", created_at: t - 6 * 3600_000 });
  return st;
}
function type_(ms: number): "day" | "night" {
  const h = +new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", hourCycle: "h23" }).formatToParts(ms).find((p) => p.type === "hour")!.value;
  return h >= 6 && h < 18 ? "day" : "night";
}

try { S = JSON.parse(localStorage.getItem(KEY) || "null") || fresh(); } catch { S = fresh(); }
S.offline = false;

export const demo = {
  advance(ms: number) { S.offset += ms; save(); },
  setOffline(v: boolean) { S.offline = v; },
  isOffline: () => S.offline,
  reset() { try { localStorage.removeItem(KEY); } catch {} fresh(); save(); },
};

// ───────── Hilfen ─────────
class E extends Error { constructor(public status: number, public code: string, msg: string) { super(msg); } }
const user = () => S.users.find((u) => u.id === S.session && u.active) || null;
const site = (sid: number) => S.sites.find((s) => s.id === sid);
const uname = (uid: number) => S.users.find((u) => u.id === uid);
// Kein Ereignis-/Audit-Journal mehr (auf Wunsch entfernt) – Aufrufe bleiben wirkungslos.
const log = (_u: any, _action: string, _entity: string | null, _eid: number | null, _details?: unknown) => {};
const _unusedLog = (u: any, action: string, entity: string | null, eid: number | null, details?: unknown) =>
  S.events.unshift({ id: id(), at: now(), actor_id: u?.id ?? null, actor_role: u?.role ?? "system", actor_name: u?.display_name ?? null, action, entity, entity_id: eid, details: details === undefined ? null : JSON.stringify(details) });
function deco(s: any) {
  const t = now();
  const status = s.ended_at != null ? "Beendet" : t >= s.next_due_at ? "Überfällig" : "Im Dienst";
  const ack = s.ended_at == null ? S.acks.filter((a) => a.shift_id === s.id && a.due_at === s.next_due_at).slice(-1)[0] : null;
  const u = uname(s.user_id);
  return { ...s, site_code: site(s.site_id)?.code, user_name: s.worker_name ?? u?.display_name, username: u?.username, status, overdue_ms: status === "Überfällig" ? t - s.next_due_at : 0,
    acknowledged: ack ? { created_at: ack.created_at, comment: ack.comment, admin_name: uname(ack.admin_id)?.display_name } : null };
}
const checkinsOf = (sid: number) => S.checkins.filter((c) => c.shift_id === sid).sort((a, b) => a.checked_at - b.checked_at).map(({ due_at, checked_at, overdue_ms }) => ({ due_at, checked_at, overdue_ms }));
const openShift = (uid: number) => S.shifts.find((s) => s.user_id === uid && s.ended_at == null);
const detail = (s: any, admin: boolean) => ({ ...deco(s), closed_by_name: s.closed_by ? uname(s.closed_by)?.display_name : null, checkins: checkinsOf(s.id),
  acknowledgements: admin ? S.acks.filter((a) => a.shift_id === s.id).map((a) => ({ ...a, admin_name: uname(a.admin_id)?.display_name })) : [] });
const berlinDate = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
function incident(i: any) {
  return { ...i, site_code: site(i.site_id)?.code, user_name: uname(i.user_id)?.display_name, has_photo: !!i.photo_url,
    comments: S.comments.filter((c) => c.incident_id === i.id).map((c) => ({ body: c.body, created_at: c.created_at, author_name: uname(c.author_id)?.display_name, author_role: uname(c.author_id)?.role })) };
}
const fileToDataUrl = (f: File) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(f); });

// ───────── Routen ─────────
async function handle(method: string, path: string, q: URLSearchParams, body: any): Promise<any> {
  if (path === "/api/config") return { demo: true, server_time: now(), vapid_public_key: null, shift_windows: { day: [S.settings.day_start, S.settings.day_end], night: [S.settings.night_start, S.settings.night_end] }, checkin_interval_min: +S.settings.checkin_interval_min };
  if (path === "/api/test/advance") { S.offset += Number(body.ms) || 0; return { server_time: now() }; }
  if (path === "/api/auth/login") {
    const u = S.users.find((x) => x.username.toLowerCase() === String(body.username ?? "").trim().toLowerCase());
    if (!u || !u.active || body.password !== "demo") throw new E(401, "invalid_login", "Benutzername oder Passwort falsch. (Demo-Passwort: demo)");
    S.session = u.id; log(u, "auth.login", "user", u.id); return { user: u };
  }
  if (path === "/api/demo/posts") {
    const occ: Record<string, number> = {};
    for (const s of S.shifts.filter((x) => x.ended_at == null)) { const c = site(s.site_id)?.code; if (c) occ[c] = (occ[c] ?? 0) + 1; }
    return { occupied: occ };
  }
  if (path === "/api/demo/login-post") {
    // Leitstelle oder fiktiver Mitarbeiter dieses Postens (wird bei Bedarf angelegt)
    let u2 = body.code ? S.users.find((x) => x.username === "demo." + String(body.code).toLowerCase()) : S.users.find((x) => x.username === "demo.leitstelle");
    if (!u2 && body.code) {
      u2 = { id: id(), username: "demo." + String(body.code).toLowerCase(), display_name: `Posten ${siteLabel(body.code)} (Demo)`, role: "guard", active: 1, must_change_pw: 0, created_at: now() };
      S.users.push(u2);
    }
    S.session = u2.id; log(u2, "auth.login", "user", u2.id); return { user: u2 };
  }
  if (path === "/api/auth/logout") { const u = user(); if (u) log(u, "auth.logout", "user", u.id); S.session = null; return { ok: true }; }
  const u = user();
  if (!u) throw new E(401, "unauthenticated", "Bitte anmelden.");
  if (path === "/api/me") return { user: u, server_time: now() };
  if (path === "/api/auth/password") return { ok: true };
  if (path === "/api/push/status") return { server_configured: false, subscriptions: 0 };
  if (path === "/api/push/pending") return { notifications: [] };
  if (path === "/api/sites") return { sites: S.sites.filter((s) => s.active) };

  if (path === "/api/shift/current") {
    const s = openShift(u.id);
    const last = S.shifts.filter((x) => x.user_id === u.id && x.worker_name).sort((a, b) => b.started_at - a.started_at)[0];
    return { shift: s ? deco(s) : null, last_contact: last ? { name: last.worker_name, phone: last.worker_phone } : null, server_time: now() };
  }
  if (path === "/api/shift/start") {
    if (u.role !== "guard") throw new E(403, "forbidden", "Nur Mitarbeiter können Dienste anmelden.");
    if (openShift(u.id)) throw new E(409, "shift_open", "Es läuft bereits ein Dienst. Bitte zuerst abmelden.");
    const wn = String(body.worker_name ?? "").trim().replace(/\s+/g, " "), wp = String(body.worker_phone ?? "").trim();
    if (!/^\S{2,}( \S+)* \S{2,}$/.test(wn)) throw new E(400, "name_required", "Bitte Vor- und Nachnamen eingeben.");
    if (!/^\+?[\d ()/-]+$/.test(wp) || wp.replace(/\D/g, "").length < 6) throw new E(400, "phone_required", "Bitte eine gültige Telefonnummer eingeben.");
    const t = now(); const iv = +S.settings.checkin_interval_min;
    const s = { id: id(), user_id: u.id, site_id: Number(body.site_id), shift_type: body.shift_type, started_at: t, ...plannedWindow(body.shift_type, t, S.settings), interval_min: iv, next_due_at: t + iv * MIN, worker_name: wn, worker_phone: wp, last_checkin_at: null, ended_at: null, end_reason: null, closed_by: null, close_reason: null };
    S.shifts.push(s); log(u, "shift.start", "shift", s.id, { site: site(s.site_id)?.code, type: s.shift_type });
    return { shift: deco(s), server_time: t };
  }
  if (path === "/api/shift/checkin") {
    const s = openShift(u.id); const t = now();
    if (!s) throw new E(409, "no_shift", "Kein aktiver Dienst.");
    const prev = S.checkins.find((c) => c.shift_id === s.id && c.request_id === body.request_id);
    if (prev) return { duplicate: true, checkin: prev, shift: deco(s), server_time: t };
    if (s.last_checkin_at != null && t - s.last_checkin_at < 10_000) throw new E(409, "just_confirmed", "Gerade eben bestätigt.");
    const c = { id: id(), shift_id: s.id, user_id: u.id, request_id: body.request_id, due_at: s.next_due_at, checked_at: t, overdue_ms: Math.max(0, t - s.next_due_at) };
    S.checkins.push(c); s.last_checkin_at = t; s.next_due_at = t + s.interval_min * MIN;
    log(u, "checkin", "shift", s.id, { due_at: c.due_at, overdue_ms: c.overdue_ms });
    return { duplicate: false, checkin: c, shift: deco(s), server_time: t };
  }
  let m = path.match(/^\/api\/shift\/(\d+)\/end$/);
  if (m) {
    const s = S.shifts.find((x) => x.id === +m![1] && x.user_id === u.id);
    if (!s) throw new E(404, "not_found", "Dienst nicht gefunden.");
    s.ended_at = now(); s.end_reason = "user"; s.next_due_at = null; log(u, "shift.end", "shift", s.id);
    return { shift: detail(s, false), server_time: now() };
  }
  if (path === "/api/shifts/mine") return { shifts: S.shifts.filter((s) => s.user_id === u.id).sort((a, b) => b.started_at - a.started_at).map((s) => ({ ...deco(s), checkins: checkinsOf(s.id) })), server_time: now() };
  m = path.match(/^\/api\/shifts\/(\d+)$/);
  if (m) {
    const s = S.shifts.find((x) => x.id === +m![1]);
    if (!s || (u.role !== "admin" && s.user_id !== u.id)) throw new E(404, "not_found", "Nicht gefunden.");
    return { shift: detail(s, u.role === "admin"), server_time: now() };
  }

  if (path === "/api/incidents" && method === "GET") {
    let list = S.incidents.filter((i) => u.role === "admin" || i.user_id === u.id);
    if (q.get("status")) list = list.filter((i) => i.status === q.get("status"));
    return { incidents: list.sort((a, b) => (a.status === "Erledigt" ? 1 : 0) - (b.status === "Erledigt" ? 1 : 0) || b.created_at - a.created_at).map(incident) };
  }
  if (path === "/api/incidents" && method === "POST") {
    const s = openShift(u.id);
    if (!s) throw new E(409, "no_shift", "Vorkommnisse werden aus einem aktiven Dienst gemeldet.");
    const fd = body as FormData;
    const desc = String(fd.get("description") ?? "").trim();
    if (!fd.get("category")) throw new E(400, "x", "Bitte Kategorie wählen.");
    if (desc.length < 3) throw new E(400, "x", "Bitte kurz beschreiben, was passiert ist.");
    const f = fd.get("photo");
    const i = { id: id(), shift_id: s.id, site_id: s.site_id, user_id: u.id, category: fd.get("category"), urgency: fd.get("urgency"), description: desc,
      photo_url: f && typeof f !== "string" ? await fileToDataUrl(f) : null, status: "Neu", created_at: now(), updated_at: now() };
    S.incidents.push(i); log(u, "incident.create", "incident", i.id, { category: i.category, urgency: i.urgency, photo: !!i.photo_url });
    return { incident: incident(i) };
  }
  m = path.match(/^\/api\/incidents\/(\d+)$/);
  if (m) {
    const i = S.incidents.find((x) => x.id === +m![1]);
    if (!i || (u.role !== "admin" && i.user_id !== u.id)) throw new E(404, "not_found", "Meldung nicht gefunden.");
    return { incident: incident(i) };
  }
  if (path === "/api/handover" && method === "GET") {
    const sid = Number(q.get("site_id"));
    if (u.role !== "admin" && openShift(u.id)?.site_id !== sid) throw new E(403, "forbidden", "Übergabe-Notizen sind nur während eines Dienstes auf diesem Objekt sichtbar.");
    return { notes: S.handover.filter((h) => h.site_id === sid).sort((a, b) => b.created_at - a.created_at).map((h) => ({ ...h, author_name: uname(h.author_id)?.display_name, site_code: site(h.site_id)?.code })) };
  }
  if (path === "/api/handover" && method === "POST") {
    const s = openShift(u.id); if (!s) throw new E(409, "no_shift", "Übergabe nur aus einem aktiven Dienst.");
    S.handover.push({ id: id(), site_id: s.site_id, shift_id: s.id, author_id: u.id, body: String(body.body).trim(), created_at: now() });
    return handle("GET", "/api/handover", new URLSearchParams({ site_id: String(s.site_id) }), null);
  }

  if (path.startsWith("/api/admin/")) {
    if (u.role !== "admin") throw new E(403, "forbidden", "Keine Berechtigung.");
    if (path === "/api/admin/overview") {
      const active = S.shifts.filter((s) => s.ended_at == null).map(deco);
      const occ = new Set(active.map((s) => s.site_id));
      let rows: any[] = [...active.map((s) => ({ kind: "shift", ...s })), ...S.sites.filter((x) => x.active && !occ.has(x.id)).map((x) => ({ kind: "empty", site_id: x.id, site_code: x.code, status: "Nicht besetzt", overdue_ms: 0 }))];
      if (q.get("site_id")) rows = rows.filter((r) => r.site_id === +q.get("site_id")!);
      if (q.get("status")) rows = rows.filter((r) => r.status === q.get("status"));
      if (q.get("shift_type")) rows = rows.filter((r) => r.shift_type === q.get("shift_type"));
      if (q.get("date")) rows = rows.filter((r) => r.kind === "shift" && berlinDate(r.started_at) === q.get("date"));
      const rank = (r: any) => (r.status === "Überfällig" ? 0 : r.status === "Im Dienst" ? 1 : 2);
      rows.sort((a, b) => rank(a) - rank(b) || b.overdue_ms - a.overdue_ms || siteOrder(String(a.site_code)).localeCompare(siteOrder(String(b.site_code))));
      return { server_time: now(), counts: { overdue: active.filter((s) => s.status === "Überfällig").length, active: active.length, empty: S.sites.filter((x) => x.active && !occ.has(x.id)).length }, rows };
    }
    m = path.match(/^\/api\/admin\/shifts\/(\d+)\/delete$/);
    if (m) {
      const sid = +m[1];
      if (!S.shifts.some((x) => x.id === sid)) throw new E(404, "not_found", "Schicht nicht gefunden.");
      S.shifts = S.shifts.filter((x) => x.id !== sid);
      S.checkins = S.checkins.filter((c) => c.shift_id !== sid);
      S.acks = S.acks.filter((a) => a.shift_id !== sid);
      return { ok: true };
    }
    m = path.match(/^\/api\/admin\/shifts\/(\d+)\/(ack|close)$/);
    if (m) {
      const s = S.shifts.find((x) => x.id === +m![1] && x.ended_at == null);
      if (!s) throw new E(404, "not_found", "Kein aktiver Dienst.");
      if (m[2] === "ack") { S.acks.push({ shift_id: s.id, due_at: s.next_due_at, admin_id: u.id, comment: body.comment || null, created_at: now() }); log(u, "admin.acknowledge", "shift", s.id, { comment: body.comment }); }
      else {
        if (String(body.reason ?? "").trim().length < 3) throw new E(400, "reason_required", "Bitte einen Grund angeben.");
        const before = { ...s }; s.ended_at = now(); s.end_reason = "admin"; s.closed_by = u.id; s.close_reason = body.reason; s.next_due_at = null;
        log(u, "admin.close_shift", "shift", s.id, { reason: body.reason, before });
      }
      return { shift: detail(s, true) };
    }
    if (path === "/api/admin/journal") {
      let list = S.shifts.slice().sort((a, b) => b.started_at - a.started_at);
      if (q.get("site_id")) list = list.filter((s) => s.site_id === +q.get("site_id")!);
      if (q.get("shift_type")) list = list.filter((s) => s.shift_type === q.get("shift_type"));
      if (q.get("date_from")) list = list.filter((s) => berlinDate(s.started_at) >= q.get("date_from")!);
      if (q.get("date_to")) list = list.filter((s) => berlinDate(s.started_at) <= q.get("date_to")!);
      let rows = list.map((s) => { const cs = S.checkins.filter((c) => c.shift_id === s.id); return { ...deco(s), checkin_count: cs.length, late_count: cs.filter((c) => c.overdue_ms > 0).length, max_overdue_ms: Math.max(0, ...cs.map((c) => c.overdue_ms)) }; });
      if (q.get("status")) rows = rows.filter((r) => r.status === q.get("status"));
      return { shifts: rows, server_time: now() };
    }
    m = path.match(/^\/api\/admin\/incidents\/(\d+)$/);
    if (m) {
      const i = S.incidents.find((x) => x.id === +m![1]); if (!i) throw new E(404, "not_found", "Nicht gefunden.");
      if (body.status && body.status !== i.status) { log(u, "admin.incident_status", "incident", i.id, { from: i.status, to: body.status }); i.status = body.status; }
      if (body.comment?.trim()) { S.comments.push({ incident_id: i.id, author_id: u.id, body: body.comment.trim(), created_at: now() }); log(u, "admin.incident_comment", "incident", i.id); }
      i.updated_at = now(); return { incident: incident(i) };
    }
    if (path === "/api/admin/users" && method === "GET") return { users: S.users.map((x) => ({ ...x, open_shifts: openShift(x.id) ? 1 : 0 })) };
    if (path === "/api/admin/users" && method === "POST") {
      if (!/^[a-zA-Z0-9._-]{3,40}$/.test(body.username ?? "")) throw new E(400, "x", "Benutzername: 3–40 Zeichen, Buchstaben/Ziffern/._-");
      if (S.users.some((x) => x.username === body.username)) throw new E(409, "x", "Benutzername existiert bereits.");
      const nu = { id: id(), username: body.username, display_name: body.display_name || body.username, role: body.role, active: 1, must_change_pw: 0, created_at: now() };
      S.users.push(nu); log(u, "admin.user_create", "user", nu.id, { username: nu.username }); return { id: nu.id };
    }
    m = path.match(/^\/api\/admin\/users\/(\d+)$/);
    if (m) { const x = S.users.find((y) => y.id === +m![1]); if (body.active !== undefined) x.active = body.active ? 1 : 0; log(u, "admin.user_update", "user", x.id, body.password ? { password_reset: true } : body); return { ok: true }; }
    if (path === "/api/admin/sites" && method === "GET") return { sites: S.sites };
    if (path === "/api/admin/sites" && method === "POST") {
      const code = String(body.code ?? "").trim().toUpperCase();
      if (!/^[A-Z0-9-]{2,20}$/.test(code)) throw new E(400, "x", "Objektcode: 2–20 Zeichen A–Z, 0–9, -");
      if (S.sites.some((s) => s.code === code)) throw new E(409, "x", "Objektcode existiert bereits.");
      S.sites.push({ id: id(), code, active: 1 }); return { ok: true };
    }
    m = path.match(/^\/api\/admin\/sites\/(\d+)$/);
    if (m) { const x = S.sites.find((y) => y.id === +m![1]); x.active = body.active ? 1 : 0; return { ok: true }; }
    if (path === "/api/admin/settings" && method === "GET") return { settings: S.settings };
    if (path === "/api/admin/settings" && method === "POST") {
      const { apply_running, ...rest } = body;
      const iv = +(rest.checkin_interval_min ?? S.settings.checkin_interval_min);
      if (!(iv >= 1 && iv <= 240)) throw new E(400, "invalid_setting", "Meldeintervall: 1–240 Minuten.");
      Object.assign(S.settings, Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, String(v)])));
      if (apply_running) for (const s of S.shifts.filter((x) => x.ended_at == null)) { s.interval_min = iv; s.next_due_at = Math.max((s.last_checkin_at ?? s.started_at) + iv * MIN, now()); }
      return { settings: S.settings };
    }
  }
  throw new E(404, "not_found", "In der Demo nicht verfügbar.");
}

// fetch für /api/* abfangen
const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (!url.pathname.startsWith("/api/")) return realFetch(input as any, init);
  await new Promise((r) => setTimeout(r, 120));                     // kleine Netz-Verzögerung
  if (S.offline) throw new TypeError("Netzwerk aus (Demo)");
  const method = (init?.method ?? "GET").toUpperCase();
  let body: any = null;
  if (init?.body instanceof FormData) body = init.body;
  else if (typeof init?.body === "string") { try { body = JSON.parse(init.body); } catch { body = {}; } }
  try {
    const data = await handle(method, url.pathname, url.searchParams, body ?? {});
    save();
    return new Response(JSON.stringify(data), { status: url.pathname === "/api/incidents" && method === "POST" ? 201 : 200, headers: { "content-type": "application/json" } });
  } catch (e) {
    save();
    if (e instanceof E) return new Response(JSON.stringify({ error: e.code, message: e.message }), { status: e.status, headers: { "content-type": "application/json" } });
    console.error(e);
    return new Response(JSON.stringify({ error: "server_error", message: "Fehler in der Demo." }), { status: 500, headers: { "content-type": "application/json" } });
  }
};

(window as any).__PROSAFE_DEMO__ = demo;
