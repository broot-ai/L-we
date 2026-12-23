// Mehrsprachige Oberfläche: Deutsch (Quelle), Русский, English.
// t("Deutscher Text {x}", { x }) → Übersetzung der gewählten Sprache. Fehlt eine Übersetzung, erscheint der deutsche Text.
// tr() übersetzt Texte, die vom Server kommen (Fehlermeldungen, Benachrichtigungen), auch mit Mustern.
import { useEffect, useState } from "react";
import { DICT, PATTERNS } from "./i18n-dict";

export type Lang = "de" | "ru" | "en";
export const LANGS: { code: Lang; label: string; short: string }[] = [
  { code: "de", label: "Deutsch", short: "DE" },
  { code: "ru", label: "Русский", short: "RU" },
  { code: "en", label: "English", short: "EN" },
];
const IDX: Record<Lang, number> = { de: -1, ru: 0, en: 1 };

const stored = (): Lang | null => { try { const v = localStorage.getItem("ls_lang"); return v === "de" || v === "ru" || v === "en" ? v : null; } catch { return null; } };
const fromBrowser = (): Lang => { const l = (navigator.language || "de").slice(0, 2); return l === "ru" ? "ru" : l === "en" ? "en" : "de"; };
let lang: Lang = stored() ?? fromBrowser();
document.documentElement.lang = lang;
const subs = new Set<() => void>();
const changeHooks = new Set<(l: Lang) => void>();

export const getLang = () => lang;
export function setLang(l: Lang, persist = true) {
  if (persist) try { localStorage.setItem("ls_lang", l); } catch { /* privat */ }
  if (l === lang) { changeHooks.forEach((f) => f(l)); return; }
  lang = l;
  document.documentElement.lang = l;
  subs.forEach((f) => f());
  changeHooks.forEach((f) => f(l));
}
/** Standardsprache aus den Server-Einstellungen, solange der Nutzer selbst noch nichts gewählt hat. */
export function applyDefaultLang(l: string | undefined) { if (!stored() && (l === "de" || l === "ru" || l === "en")) setLang(l, false); }
export function onLangChange(f: (l: Lang) => void) { changeHooks.add(f); return () => { changeHooks.delete(f); }; }
export function useLang() {
  const [, set] = useState(0);
  useEffect(() => { const f = () => set((x) => x + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  return lang;
}

const fill = (s: string, v?: Record<string, unknown>) => (v ? s.replace(/\{(\w+)\}/g, (_, k) => (v[k] === undefined || v[k] === null ? "" : String(v[k]))) : s);

export function t(key: string, vars?: Record<string, unknown>): string {
  const i = IDX[lang];
  const hit = i >= 0 ? DICT[key]?.[i] : undefined;
  return fill(hit ?? key, vars);
}

/** Text vom Server (deutsch) übersetzen: zuerst exakt, dann über Muster mit Platzhaltern. */
export function tr(s: string | null | undefined): string {
  if (!s) return "";
  const i = IDX[lang];
  if (i < 0) return s;
  const exact = DICT[s]?.[i];
  if (exact) return exact;
  for (const [re, out] of PATTERNS) {
    const m = s.match(re);
    if (m) return out[i].replace(/\$(\d)/g, (_, n) => { const g = m[+n] ?? ""; return tr(g) || g; });
  }
  return s;
}

export const locale = () => (lang === "ru" ? "ru-RU" : lang === "en" ? "en-GB" : "de-DE");
