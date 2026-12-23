// Bettet die SQL-Migrationen als Text in server/migrations.gen.ts ein (Cloudflare hat kein Dateisystem).
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
const dir = resolve(import.meta.dir, "../server/migrations");
const list = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().map((name) => ({ name, sql: readFileSync(join(dir, name), "utf8") }));
writeFileSync(resolve(import.meta.dir, "../server/migrations.gen.ts"),
  "// AUTOMATISCH ERZEUGT von scripts/gen-migrations.ts – nicht von Hand ändern.\nexport const MIGRATIONS: { name: string; sql: string }[] = " + JSON.stringify(list, null, 1) + ";\n");
console.log("Migrationen eingebettet:", list.map((m) => m.name).join(", "));
