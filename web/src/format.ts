const TZ = "Europe/Berlin";
const time = new Intl.DateTimeFormat("de-DE", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const timeS = new Intl.DateTimeFormat("de-DE", { timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit" });
const dateTime = new Intl.DateTimeFormat("de-DE", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const date = new Intl.DateTimeFormat("de-DE", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" });
const isoDate = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });

export const fTime = (ms?: number | null) => (ms ? time.format(ms) : "–");
export const fTimeS = (ms?: number | null) => (ms ? timeS.format(ms) : "–");
export const fDateTime = (ms?: number | null) => (ms ? dateTime.format(ms) : "–");
export const fDate = (ms?: number | null) => (ms ? date.format(ms) : "–");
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
  return `${Math.floor(m / 60)} h ${p2(m % 60)} min`;
}
/** Verspätung einer Meldung, z. B. „+4 min“ oder „pünktlich“ */
export function fLate(ms: number) {
  if (ms <= 0) return "pünktlich";
  const s = Math.round(ms / 1000);
  if (s < 60) return `+${s} s`;
  const m = Math.floor(s / 60), r = s % 60;
  return r ? `+${m} min ${r} s` : `+${m} min`;
}
export const shiftTypeLabel = (t: string) => (t === "night" ? "Nachtschicht" : "Tagschicht");
