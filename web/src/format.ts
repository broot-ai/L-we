// Zeit- und Dauerformate in der gewählten Sprache; Zeitzone immer Europe/Berlin (Ort der Objekte).
import { locale, t } from "./i18n";
const TZ = "Europe/Berlin";
const cache = new Map<string, Intl.DateTimeFormat>();
const f = (opts: Intl.DateTimeFormatOptions) => {
  const k = locale() + JSON.stringify(opts);
  let x = cache.get(k);
  if (!x) { x = new Intl.DateTimeFormat(locale(), { timeZone: TZ, ...opts }); cache.set(k, x); }
  return x;
};
const isoDate = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });

export const fTime = (ms?: number | null) => (ms ? f({ hour: "2-digit", minute: "2-digit" }).format(ms) : "–");
export const fTimeS = (ms?: number | null) => (ms ? f({ hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(ms) : "–");
export const fDateTime = (ms?: number | null) => (ms ? f({ day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(ms) : "–");
export const fDate = (ms?: number | null) => (ms ? f({ day: "2-digit", month: "2-digit", year: "numeric" }).format(ms) : "–");
export const fDayLong = (ms: number) => f({ weekday: "long", day: "numeric", month: "long" }).format(ms);
export const berlinIsoDate = (ms: number) => isoDate.format(ms);

const p2 = (n: number) => String(n).padStart(2, "0");
/** mm:ss (Countdown) */
export function mmss(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${p2(m)}:${p2(r)}` : `${p2(m)}:${p2(r)}`;
}
/** hh:mm:ss (Überfälligkeit) */
export function hhmmss(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${p2(Math.floor(s / 3600))}:${p2(Math.floor((s % 3600) / 60))}:${p2(s % 60)}`;
}
/** Dauer als „12 h 05 min“ */
export function fDuration(ms: number) {
  const m = Math.max(0, Math.round(ms / 60000));
  return t("{h} h {m} min", { h: Math.floor(m / 60), m: p2(m % 60) });
}
/** Verspätung einer Meldung, z. B. „+4 min“ oder „pünktlich“ */
export function fLate(ms: number) {
  if (ms <= 0) return t("pünktlich");
  const s = Math.round(ms / 1000);
  if (s < 60) return t("+{s} s", { s });
  const m = Math.floor(s / 60), r = s % 60;
  return r ? t("+{m} min {s} s", { m, s: r }) : t("+{m} min", { m });
}
export const shiftTypeLabel = (x: string) => (x === "night" ? t("Nachtschicht") : t("Tagschicht"));
