export const TZ = "Europe/Berlin";

/** Uhr ist injizierbar, damit Tests 06:00 → 06:15 → 06:19 exakt nachstellen können. */
export interface Clock { now(): number }
export const systemClock: Clock = { now: () => Date.now() };

export class TestClock implements Clock {
  constructor(public t: number) {}
  now() { return this.t; }
  set(t: number) { this.t = t; }
  advance(ms: number) { this.t += ms; }
}

/** Uhr mit verstellbarem Versatz (nur für E2E-Tests mit TEST_TIME_CONTROL=1). */
export class OffsetClock implements Clock {
  offset = 0;
  now() { return Date.now() + this.offset; }
}

const partsFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ, hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

export function berlinParts(ms: number) {
  const p = Object.fromEntries(partsFmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
}

function offsetAt(ms: number) {
  const p = berlinParts(ms);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** Berliner Wandzeit → UTC-ms (korrekt über Sommer-/Winterzeit). */
export function berlinToUtc(y: number, m: number, d: number, h: number, mi: number): number {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let t = guess - offsetAt(guess);
  t = guess - offsetAt(t);
  return t;
}

function addDays(y: number, m: number, d: number, n: number) {
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

const hm = (s: string) => { const [h, mi] = s.split(":").map(Number); return { h, mi, min: h * 60 + mi }; };

/**
 * Soll-Fenster einer Schicht, abhängig vom tatsächlichen Start.
 * Nachtschicht 18:00–06:00: Start um 01:00 gehört zum Fenster, das am Vortag 18:00 begann.
 */
export function plannedWindow(type: "day" | "night", startMs: number, s: Record<string, string>) {
  const a = hm(type === "day" ? s.day_start : s.night_start);
  const b = hm(type === "day" ? s.day_end : s.night_end);
  const p = berlinParts(startMs);
  const nowMin = p.h * 60 + p.mi;
  const overnight = b.min <= a.min;
  let startDay = { y: p.y, m: p.m, d: p.d };
  if (overnight && nowMin < b.min + 6 * 60 && nowMin < a.min - 6 * 60) {
    // früh am Morgen gestartete Nachtschicht → Fenster begann gestern
    startDay = addDays(p.y, p.m, p.d, -1);
  }
  const endDay = overnight ? addDays(startDay.y, startDay.m, startDay.d, 1) : startDay;
  return {
    planned_start: berlinToUtc(startDay.y, startDay.m, startDay.d, a.h, a.mi),
    planned_end: berlinToUtc(endDay.y, endDay.m, endDay.d, b.h, b.mi),
  };
}
