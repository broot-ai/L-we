// Sammelt alle übersetzbaren deutschen Texte aus der Oberfläche und vom Server und meldet fehlende Übersetzungen.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : /\.(tsx?|js)$/.test(f) ? [p] : []; });
const keys = new Set<string>();
const add = (s: string) => { s = s.replace(/\\"/g, '"'); if (s.trim()) keys.add(s); };
for (const f of walk("web/src")) {
  if (f.includes("i18n-dict") || f.includes("icons.tsx") || f.includes("/demo/")) continue;
  const src = readFileSync(f, "utf8");
  for (const m of src.matchAll(/\bt\(\s*"((?:[^"\\]|\\.)*)"/g)) if (m[1] !== "Deutscher Text {x}") add(m[1]);
  // Werte in Tabellen/Listen, die später über t(...) laufen (Labels mit Großbuchstaben oder Umlauten/Leerzeichen)
  for (const m of src.matchAll(/(?<![\w.])"([A-ZÄÖÜa-zäöüß][^"\\{}<>=/]*)"/g)) {
    const s = m[1];
    if (/^[a-z_.\-0-9]+$/.test(s)) continue;               // Schlüssel, Klassen
    if (/^(btn|badge|input|row|kpi|tag|lb|sk|icon|card|panel|seg|chip|modal|alert)\b/.test(s)) continue;
    if (/^[A-Z][A-Z_]+$/.test(s)) continue;                 // SAFE, PENDING…
    if (!/[A-ZÄÖÜäöüß ]/.test(s)) continue;
    if (/^[a-z][a-z0-9]*[A-Z]\w*$/.test(s)) continue;           // Symbolnamen (checkCircle)
    if (/^[a-z][\w-]*( [a-z][\w-]*)+$/.test(s) && s.includes("-")) continue; // Klassenlisten
    if (/^(Arrow\w+|Enter|Escape|Notification|PushManager|serviceWorker|wakeLock|ringG|Demo|Deutsch|English|T\d\d:\d\d:\d\dZ?|[a-z]{2}-[A-Z]{2}|rotate\(.*\)|[A-Za-z0-9]{40,})$/.test(s)) continue;
    if (/^(mono|lead|pre|kpis|fgrid|nowrap|num|pop|spin|role|tile|auth|ls|count|dot|empty|health|avatar|appbar|content|checklist|sheet|site|dd|audit)\b/.test(s)) continue;
    add(s);
  }
}
const server = new Set<string>();
for (const f of walk("server")) {
  const src = readFileSync(f, "utf8");
  for (const m of src.matchAll(/(?:bad|conflict|forbidden|notFound)\(\s*(?:"[^"]*",\s*)?"((?:[^"\\]|\\.)+)"/g)) server.add(m[1]);
  for (const m of src.matchAll(/(?:bad|conflict|forbidden|notFound)\(\s*"((?:[^"\\]|\\.)+)"\s*\)/g)) server.add(m[1]);
  for (const m of src.matchAll(/ApiError\(\d+,\s*"[^"]*",\s*"((?:[^"\\]|\\.)+)"/g)) server.add(m[1]);
  for (const m of src.matchAll(/(?:title|body|description|comment): "((?:[^"\\]|\\.)+)"/g)) server.add(m[1]);
}
const mode = process.argv[2];
const { DICT, PATTERNS } = await import("../web/src/i18n-dict.ts") as { DICT: Record<string, [string, string]>; PATTERNS: [RegExp, unknown][] };
const all = [...new Set([...keys, ...server])].sort();
const missing = all.filter((k) => !DICT[k] && !/^[a-z]+(_[a-z]+)+$/.test(k) && !PATTERNS.some(([re]) => re.test(k) || re.test(k + "x")));
if (mode === "json") console.log(JSON.stringify(missing, null, 1));
else { console.log(`Texte: ${all.length} · übersetzt: ${all.length - missing.length} · fehlend: ${missing.length}`); for (const k of missing) console.log("  – " + k); }
if (mode === "check" && missing.length) process.exit(1);
