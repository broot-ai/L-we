import { mkdtempSync } from "node:fs";
import { hashPassword } from "../server/lib/password";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb, seedSites } from "../server/lib/db";
import { Database } from "bun:sqlite";
import { DoDB } from "../server/lib/dosql";
import { migrateWith } from "../server/lib/dbcore";
import { MIGRATIONS } from "../server/migrations.gen";

/** Nachbau der Durable-Object-SQL-Schnittstelle (exec/toArray/transactionSync) über bun:sqlite. */
export function doDb() {
  const raw = new Database(":memory:");
  raw.exec("PRAGMA foreign_keys = OFF;");
  const storage = {
    sql: { exec: (q: string, ...b: any[]) => {
      const args = b.map((x) => (x instanceof ArrayBuffer ? new Uint8Array(x) : x));
      const rows = raw.query(q).all(...args) as any[];
      return { toArray: () => rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Uint8Array ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) : v]))), one: () => rows[0] };
    } },
    transactionSync: <T>(fn: () => T) => raw.transaction(fn)(),
  };
  const db = new DoDB(storage);
  migrateWith(db, MIGRATIONS, Date.now());
  return db;
}
import { TestClock, berlinToUtc } from "../server/lib/time";
import { createApp } from "../server/app";
import { resetLoginThrottle } from "../server/lib/auth";

export const PW = "Test-Passwort-123";
/** Pflichtangaben bei der Dienstanmeldung */
export const W = { worker_name: "Max Mustermann", worker_phone: "0151 2345678" };
export const T = (y: number, m: number, d: number, h: number, mi: number, s = 0) => berlinToUtc(y, m, d, h, mi) + s * 1000;

export async function setup(start = T(2026, 12, 14, 6, 0)) {
  resetLoginThrottle();
  const dir = mkdtempSync(join(tmpdir(), "prosafe-"));
  // USE_DO=1: gleiche Tests über den Cloudflare-Durable-Object-Adapter (Fremdschlüssel AUS = strengster Fall)
  const db = process.env.USE_DO === "1" ? doDb() : openDb(":memory:");
  const clock = new TestClock(start);
  seedSites(db, clock.now());
  const hash = await hashPassword(PW);
  const mk = (u: string, n: string, r: string) =>
    Number(db.query("INSERT INTO users (username, display_name, password_hash, role, active, must_change_pw, created_at) VALUES (?,?,?,?,1,0,?)").run(u, n, hash, r, clock.now()).lastInsertRowid);
  mk("admin", "Leitstelle Test", "admin"); mk("anna", "Anna Test", "guard"); mk("ben", "Ben Test", "guard");
  db.query("UPDATE users SET admin_role = 'super_admin', first_name = 'Leitstelle', last_name = 'Test' WHERE username = 'admin'").run();
  // Mitarbeiter auf alle aktiven Objekte zuweisen (wie die Migration es für Bestandskonten tut)
  db.query("INSERT OR IGNORE INTO employee_object_assignments (user_id, site_id, assigned_at) SELECT u.id, s.id, ? FROM users u, sites s WHERE u.role = 'guard' AND s.active = 1").run(clock.now());
  const app = createApp(db, clock, { secureCookies: false, demo: true, vapid: null });
  const site = (code: string) => (db.query("SELECT id FROM sites WHERE code = ?").get(code) as any).id as number;
  return { db, clock, app, dir, site, client: (u: string) => new Client(app, u) };
}

let rid = 0;
export const reqId = () => `req-${Date.now()}-${++rid}-abcdef`;

/** Simuliert ein Gerät (eigener Cookie). */
export class Client {
  cookie = "";
  constructor(private app: (r: Request) => Promise<Response>, public username: string) {}
  async login(pw = PW) {
    const r = await this.call("POST", "/api/auth/login", { username: this.username, password: pw });
    return r;
  }
  async call(method: string, path: string, body?: unknown, raw?: BodyInit, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { "x-prosafe": "1", ...headers };
    if (this.cookie) h.cookie = this.cookie;
    if (body !== undefined) h["content-type"] = "application/json";
    const res = await this.app(new Request("http://test" + path, { method, headers: h, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined) }));
    const sc = res.headers.get("set-cookie");
    if (sc) this.cookie = sc.split(";")[0];
    const ct = res.headers.get("content-type") ?? "";
    const data = ct.includes("json") ? await res.json() : await res.arrayBuffer();
    return { status: res.status, data: data as any, headers: res.headers };
  }
}
