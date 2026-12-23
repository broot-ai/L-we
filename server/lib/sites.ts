// Objekte: Code = feste Kennung (z. B. HAUS-1), Anzeige = „Haus 1“.
// Gruppen ergeben sich aus dem Code-Präfix. Neue Codes wie HAUS-9 landen automatisch in ihrer Gruppe.

export const SITE_CODES = [
  "HAUS-1", "HAUS-2", "HAUS-3", "HAUS-4", "HAUS-5", "HAUS-6", "HAUS-7", "HAUS-8",
  "EINGANG-1", "EINGANG-2",
  "AUSGANG-1", "AUSGANG-2",
  "STREIFE-1", "STREIFE-2", "STREIFE-3", "STREIFE-4", "STREIFE-5", "STREIFE-6",
] as const;

/** [Präfix, Überschrift des Blocks, Einzelbezeichnung] – Reihenfolge = Reihenfolge auf dem Bildschirm */
export const SITE_GROUPS: [string, string, string][] = [
  ["HAUS", "Häuser", "Haus"],
  ["EINGANG", "Eingang allgemein", "Eingang"],     // Überschrift „… allgemein“ = nur Gruppenname, nicht wählbar
  ["AUSGANG", "Ausgang allgemein", "Ausgang"],
  ["STREIFE", "Streife", "Streife"],
];

function parse(code: string) {
  const m = /^([A-Z]+)(?:-(\d+))?$/.exec(code ?? "");
  const g = m ? SITE_GROUPS.find((x) => x[0] === m[1]) : undefined;
  return g ? { group: g, n: m![2] ? +m![2] : 0 } : null;          // n = 0: allgemeiner Posten des Blocks
}

/** „HAUS-1“ → „Haus 1“; unbekannte Codes bleiben wie sie sind. */
export function siteLabel(code: string | null | undefined): string {
  if (!code) return "–";
  const p = parse(code);
  return p ? (p.n === 0 ? `${p.group[2]} allgemein` : `${p.group[2]} ${p.n}`) : code;
}

/** Objekte in Blöcke einteilen, Nummern natürlich sortiert (2 vor 10). */
export function groupSites<T extends { code: string }>(sites: T[]): { title: string; sites: T[] }[] {
  const blocks = SITE_GROUPS.map(([prefix, title]) => ({ prefix, title, sites: [] as T[] }));
  const rest: T[] = [];
  for (const s of sites) {
    const p = parse(s.code);
    if (p) blocks.find((b) => b.prefix === p.group[0])!.sites.push(s); else rest.push(s);
  }
  const num = (s: T) => parse(s.code)?.n ?? 0;
  for (const b of blocks) b.sites.sort((a, b2) => num(a) - num(b2));
  rest.sort((a, b) => a.code.localeCompare(b.code, "de", { numeric: true }));
  const out = blocks.filter((b) => b.sites.length).map(({ title, sites }) => ({ title, sites }));
  if (rest.length) out.push({ title: "Weitere", sites: rest });
  return out;
}

/** Sortierschlüssel in Block-Reihenfolge: Haus 1…8, Eingang, Ausgang, Streife, danach unbekannte Codes. */
export function siteOrder(code: string): string {
  const p = parse(code);
  return p ? `${SITE_GROUPS.indexOf(p.group)}-${String(p.n).padStart(4, "0")}` : `9-${code}`;
}

/** Überschrift des Blocks zu einem Code („Häuser“, „Eingang“ …) oder „Weitere“. */
export function siteGroupTitle(code: string): string {
  return parse(code)?.group[1] ?? "Weitere";
}

/** Allgemeiner Posten eines Blocks (z. B. „Eingang allgemein“) – wird über die ganze Breite gezeigt. */
export const isGeneralSite = (code: string) => parse(code)?.n === 0;

/** Spaltenzahl im Raster: 8 → 4, 6 → 3, 2 → 2 (allgemeiner Posten zählt nicht mit). */
export function gridCols(sites: { code: string }[]): number {
  const n = sites.filter((s) => !isGeneralSite(s.code)).length || 1;
  return n % 3 === 0 && n % 4 !== 0 ? 3 : Math.min(4, n);
}
