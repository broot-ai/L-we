// Plattformneutraler Datenbank-Kern: funktioniert mit bun:sqlite UND mit dem SQLite eines Cloudflare Durable Objects.
import { SITE_CODES } from "./sites";
export { SITE_CODES };

export interface Stmt { get(...p: any[]): any; all(...p: any[]): any[]; run(...p: any[]): { changes: number; lastInsertRowid: number | bigint } }
export interface DB {
  query(sql: string): Stmt;
  exec(sql: string): void;
  transaction<T>(fn: () => T): { (): T; immediate(): T };
}

export const DEFAULT_SETTINGS: Record<string, string> = {
  day_start: "06:00",
  day_end: "18:00",
  night_start: "18:00",
  night_end: "06:00",
  checkin_interval_min: "15",
  reminder_enabled: "1",           // Push-Erinnerung an Mitarbeiter bei Fälligkeit
  prewarn_min: "1",                // Vorwarnung X min vor Ablauf (0 = aus)
  reminder_repeat_min: "3",        // Wiederholung alle X min, solange überfällig (0 = aus)
  escalation_enabled: "1",         // Benachrichtigung an Leitstelle bei Überfälligkeit
  escalation_after_min: "5",       // ... nach X Minuten Überfälligkeit
  retention_days: "180",           // Schichten, Meldungen, Fotos
  audit_retention_days: "730",     // (nicht genutzt: Admin-Journal wird nie automatisch gelöscht)
  warn_min: "3",                   // PENDING: weniger als X min bis zur Frist
  critical_after_min: "10",        // CRITICAL: X min nach Fristablauf ohne Meldung
  timezone: "Europe/Berlin",
  admin_session_idle_min: "480",   // Admin-Sitzung endet nach X min ohne Aktivität
  employee_session_days: "14",
  login_max_attempts: "5",
  require_2fa_super_admin: "0",    // 1 = Super Admins müssen 2FA einrichten
  self_registration: "1",          // Mitarbeiter dürfen sich selbst registrieren (mit Freigabe)
  require_assignment: "1",         // Dienst nur auf zugewiesenen Objekten
  default_language: "de",
  languages: "de,ru,en",
  notify_shift_events: "1",
};

/** SQL-Datei in einzelne Anweisungen teilen; PRAGMA-Zeilen auslassen (in Durable Objects nicht erlaubt). */
export function splitSql(sql: string): string[] {
  // Zeilenkommentare entfernen (außerhalb von '…'-Literalen), damit „…; -- Kommentar“ korrekt getrennt wird
  const strip = (l: string) => {
    let q = false;
    for (let i = 0; i < l.length; i++) {
      if (l[i] === "'") q = !q;
      else if (!q && l[i] === "-" && l[i + 1] === "-") return l.slice(0, i).trimEnd();
    }
    return l;
  };
  return sql.split("\n").map(strip).filter((l) => !/^\s*PRAGMA\b/i.test(l)).join("\n")
    .split(/;\s*(?:\n|$)/).map((s) => s.replace(/^(\s*--[^\n]*\n)+/g, "").trim()).filter((s) => s && !/^--/.test(s));
}

export function migrateWith(db: DB, migrations: { name: string; sql: string }[], now: number) {
  db.exec("CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)");
  const done = new Set((db.query("SELECT name FROM _migrations").all() as { name: string }[]).map((r) => r.name));
  for (const m of [...migrations].sort((a, b) => a.name.localeCompare(b.name))) {
    if (done.has(m.name)) continue;
    db.transaction(() => {
      for (const st of splitSql(m.sql)) db.exec(st);
      db.query("INSERT INTO _migrations (name, applied_at) VALUES (?, ?)").run(m.name, now);
    })();
  }
  const ins = db.query("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)");
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, v);
}

export function seedSites(db: DB, now: number) {
  const has = new Set((db.query("SELECT code FROM sites").all() as { code: string }[]).map((r) => r.code));
  let hasUid = true;
  try { db.query("SELECT uid FROM sites LIMIT 0").all(); } catch { hasUid = false; }
  const cols = new Set(hasUid ? ["uid"] : []);
  const ins = cols.has("uid")
    ? db.query("INSERT OR IGNORE INTO sites (code, active, created_at, uid, status, updated_at) VALUES (?, 1, ?, ?, 'active', ?)")
    : db.query("INSERT OR IGNORE INTO sites (code, active, created_at) VALUES (?, 1, ?)");
  db.transaction(() => { for (const c of SITE_CODES) if (!has.has(c)) cols.has("uid") ? ins.run(c, now, crypto.randomUUID(), now) : ins.run(c, now); })();
}

export function getSettings(db: DB): Record<string, string> {
  const rows = db.query("SELECT key, value FROM settings").all() as { key: string; value: string }[];
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

/** Atomarer Ablauf (BEGIN IMMEDIATE in Bun, transactionSync im Durable Object). */
export function tx<T>(db: DB, fn: () => T): T {
  return db.transaction(fn).immediate();
}

/** Kleiner Schlüssel-Wert-Speicher für interne Werte (z. B. VAPID-Schlüssel). */
export const kvGet = (db: DB, k: string): string | null => (db.query("SELECT value FROM kv WHERE key = ?").get(k) as any)?.value ?? null;
export const kvSet = (db: DB, k: string, v: string) => db.query("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(k, v);
