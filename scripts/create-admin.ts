// Ersten Admin anlegen:  bun run create-admin -- <benutzername> "<Anzeigename>"
// Das Passwort wird interaktiv abgefragt (nicht in der Shell-Historie).
import { join, resolve } from "node:path";
import { openDb, seedSites } from "../server/lib/db";
import { hashPassword } from "../server/lib/password";

const [username, displayName] = process.argv.slice(2);
if (!username || !displayName) {
  console.error('Aufruf: bun run create-admin -- <benutzername> "<Anzeigename>"');
  process.exit(1);
}
const password = prompt("Startpasswort (min. 10 Zeichen):") ?? "";
if (password.length < 10) { console.error("Passwort zu kurz."); process.exit(1); }
const db = openDb(join(resolve(process.env.DATA_DIR ?? join(import.meta.dir, "..", "data")), "prosafe.sqlite"));
seedSites(db, Date.now());
try {
  db.query("INSERT INTO users (username, display_name, password_hash, role, active, must_change_pw, created_at, uid, first_name, status, admin_role, source) VALUES (?,?,?,'admin',1,1,?,?,?,'active','super_admin','admin')")
    .run(username, displayName, await hashPassword(password), Date.now(), crypto.randomUUID(), displayName);
  console.log(`Admin "${username}" angelegt. Beim ersten Login muss das Passwort geändert werden.`);
} catch (e: any) {
  console.error(String(e.message).includes("UNIQUE") ? "Benutzername existiert bereits." : e.message);
  process.exit(1);
}
