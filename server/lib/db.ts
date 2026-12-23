// Bun-Variante: SQLite-Datei auf dem Server.
import { Database } from "bun:sqlite";
import { readdirSync, readFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { migrateWith, seedSites, getSettings, tx, SITE_CODES, DEFAULT_SETTINGS } from "./dbcore";
import type { DB } from "./dbcore";
export { seedSites, getSettings, tx, SITE_CODES, DEFAULT_SETTINGS };
export type { DB };

export function readMigrations() {
  const dir = join(import.meta.dir, "..", "migrations");
  return readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().map((name) => ({ name, sql: readFileSync(join(dir, name), "utf8") }));
}

export function openDb(path: string): DB {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true, strict: true });
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  migrateWith(db as unknown as DB, readMigrations(), Date.now());
  return db as unknown as DB;
}
