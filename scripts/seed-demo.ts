// Demo-Konten mit ausschließlich fiktiven Namen. NUR für Test-/Demoinstallationen.
// Objekte werden ausschließlich aus der festen Codeliste angelegt (server/lib/db.ts).
import { join, resolve } from "node:path";
import { openDb, seedSites } from "../server/lib/db";

if (process.env.NODE_ENV === "production" && process.env.DEMO_MODE !== "1") {
  console.error("Abbruch: Demo-Daten nur mit DEMO_MODE=1."); process.exit(1);
}
const db = openDb(join(resolve(process.env.DATA_DIR ?? join(import.meta.dir, "..", "data")), "prosafe.sqlite"));
seedSites(db, Date.now());
const PW = "Demo-Passwort-2026";
const users = [
  ["demo.leitstelle", "Leitstelle Demo", "admin"],
  ["demo.wache1", "Wache Eins (Demo)", "guard"],
  ["demo.wache2", "Wache Zwei (Demo)", "guard"],
  ["demo.wache3", "Wache Drei (Demo)", "guard"],
] as const;
const hash = await hashPassword(PW);
for (const [u, n, r] of users)
  db.query("INSERT OR IGNORE INTO users (username, display_name, password_hash, role, active, must_change_pw, created_at) VALUES (?,?,?,?,1,0,?)").run(u, n, hash, r, Date.now());
console.log(`Demo-Konten: ${users.map((u) => u[0]).join(", ")}  ·  Passwort: ${PW}`);
