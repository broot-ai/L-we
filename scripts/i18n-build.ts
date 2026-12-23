// Erzeugt web/src/i18n-dict.ts aus scripts/i18n/dict.txt und patterns.txt (Trenner „ ‖ “).
import { readFileSync, writeFileSync } from "node:fs";
const rows = (f: string) => readFileSync(f, "utf8").split("\n").filter((l) => l.trim() && !l.startsWith("#")).map((l) => l.split(" ‖ "));
const dict: Record<string, [string, string]> = {};
for (const r of rows("scripts/i18n/dict.txt")) { if (r.length !== 3) throw new Error("Zeile kaputt: " + r.join(" | ")); dict[r[0].trim()] = [r[1].trim(), r[2].trim()]; }
// Objekt-Bezeichnungen (Haus → Дом / Building …)
const SITE = { Haus: ["Дом", "Building"], Eingang: ["Вход", "Entrance"], Ausgang: ["Выход", "Exit"], Streife: ["Патруль", "Patrol"] } as Record<string, [string, string]>;
for (const [k, v] of Object.entries(SITE)) dict[k] = v;
const pats = rows("scripts/i18n/patterns.txt").map((r) => { if (r.length !== 3) throw new Error("Muster kaputt: " + r.join(" | ")); return [r[0].trim(), r[1].trim(), r[2].trim()]; });
const out = `// AUTOMATISCH ERZEUGT aus scripts/i18n/*.txt – nicht von Hand bearbeiten (bun scripts/i18n-build.ts).
export const DICT: Record<string, [string, string]> = ${JSON.stringify(dict, null, 0).replace(/\],"/g, '],\n"')};
export const PATTERNS: [RegExp, [string, string]][] = [
${pats.map(([re, ru, en]) => `  [/${re}/, [${JSON.stringify(ru)}, ${JSON.stringify(en)}]],`).join("\n")}
];
`;
writeFileSync("web/src/i18n-dict.ts", out);
console.log(`Wörterbuch: ${Object.keys(dict).length} Einträge, ${pats.length} Muster`);
