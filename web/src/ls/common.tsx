// Bausteine der Leitstelle: Datenabruf, Echtzeit, Tabellen, Status-Abzeichen, Dialoge, Downloads.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api, ApiErr, serverNow } from "../api";
import { t, useLang } from "../i18n";

export type Perms = Set<string>;
export interface Ctx { perms: Perms; me: any; nav: (p: string) => void; toast: (s: string, tone?: "ok" | "err") => void; live: number }

// ── Echtzeit: WebSocket mit Wiederverbindung; Fallback = Abfrage alle 15 s ──
type Listener = (ev: any) => void;
const listeners = new Set<Listener>();
let wsState: "connecting" | "open" | "closed" = "closed";
const stateSubs = new Set<() => void>();
let started = false;
export function startRealtime() {
  if (started) return; started = true;
  let delay = 1000; let ws: WebSocket | null = null; let ping: any;
  const connect = () => {
    wsState = "connecting"; stateSubs.forEach((f) => f());
    try { ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/api/ws"); } catch { schedule(); return; }
    ws.onopen = () => { wsState = "open"; delay = 1000; stateSubs.forEach((f) => f()); ping = setInterval(() => { try { ws?.send("ping"); } catch { /* */ } }, 25_000); };
    ws.onmessage = (m) => { try { const ev = JSON.parse(m.data); listeners.forEach((l) => l(ev)); } catch { /* */ } };
    ws.onclose = () => { clearInterval(ping); wsState = "closed"; stateSubs.forEach((f) => f()); schedule(); };
    ws.onerror = () => { try { ws?.close(); } catch { /* */ } };
  };
  const schedule = () => { setTimeout(connect, delay); delay = Math.min(delay * 2, 30_000); };
  connect();
}
export function useRealtimeState() {
  const [s, set] = useState(wsState);
  useEffect(() => { const f = () => set(wsState); stateSubs.add(f); return () => { stateSubs.delete(f); }; }, []);
  return s;
}
/** Zähler, der bei jedem Echtzeit-Ereignis (gebündelt) und alle 15 s steigt → Seiten laden damit neu. */
export function useLiveTick(filter?: (ev: any) => boolean) {
  const [n, setN] = useState(0);
  const f = useRef(filter); f.current = filter;
  useEffect(() => {
    let tmr: any = null;
    const bump = () => { if (tmr) return; tmr = setTimeout(() => { tmr = null; setN((x) => x + 1); }, 400); };
    const l: Listener = (ev) => { if (ev.type !== "pong" && ev.type !== "hello" && (!f.current || f.current(ev))) bump(); };
    listeners.add(l);
    const iv = setInterval(() => setN((x) => x + 1), 15_000);
    const vis = () => { if (document.visibilityState === "visible") setN((x) => x + 1); };
    document.addEventListener("visibilitychange", vis);
    return () => { listeners.delete(l); clearInterval(iv); document.removeEventListener("visibilitychange", vis); };
  }, []);
  return n;
}
export function onRealtime(l: Listener) { listeners.add(l); return () => { listeners.delete(l); }; }

// ── Daten laden ──
export function useData<T = any>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!path) return;
    const my = ++seq.current; setLoading(true);
    try { const d = await api<T>("GET", path); if (my === seq.current) { setData(d); setErr(null); } }
    catch (e) { if (my === seq.current) setErr((e as Error).message); }
    finally { if (my === seq.current) setLoading(false); }
  }, [path]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load, ...deps]);
  return { data, err, loading, reload: load, setData };
}

export async function act(ctx: Ctx, fn: () => Promise<unknown>, ok?: string) {
  try { const r = await fn(); if (ok) ctx.toast(ok, "ok"); return r; }
  catch (e) { ctx.toast(e instanceof ApiErr ? e.message : (e as Error).message, "err"); return undefined; }
}

export const qs = (o: Record<string, unknown>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString(); return s ? "?" + s : "";
};

/** Download über einen normalen Link (Sitzungs-Cookie wird mitgeschickt, GET braucht keinen CSRF-Header). */
export function download(path: string) {
  const a = document.createElement("a"); a.href = path; a.rel = "noopener"; document.body.appendChild(a); a.click(); a.remove();
}

// ── Formatierung ──
const TZ = "Europe/Berlin";
const loc = () => (useLangValue() === "en" ? "en-GB" : "de-DE");
function useLangValue() { return (document.documentElement.lang as any) || "de"; }
export const fDT = (ms?: number | null) => (ms ? new Intl.DateTimeFormat(loc(), { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(ms) : "–");
export const fDTs = (ms?: number | null) => (ms ? new Intl.DateTimeFormat(loc(), { timeZone: TZ, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(ms) : "–");
export const fT = (ms?: number | null) => (ms ? new Intl.DateTimeFormat(loc(), { timeZone: TZ, hour: "2-digit", minute: "2-digit" }).format(ms) : "–");
export const fD = (ms?: number | null) => (ms ? new Intl.DateTimeFormat(loc(), { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" }).format(ms) : "–");
export const fDur = (ms?: number | null) => { const m = Math.max(0, Math.round((ms ?? 0) / 60000)); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`; };
export const fMin = (ms?: number | null) => { const s = Math.round((ms ?? 0) / 1000); if (s < 60) return `${s} s`; const m = Math.floor(s / 60); return m < 60 ? `${m} min ${s % 60 ? (s % 60) + " s" : ""}`.trim() : fDur(ms); };
export const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); const p = (n: number) => String(n).padStart(2, "0"); return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`; };
export const pct = (v: number | null | undefined) => (v == null ? "–" : `${String(v).replace(".", useLangValue() === "en" ? "." : ",")} %`);

/** Sekundengenauer Countdown/Überfälligkeit, rein aus Serverzeit. */
export function useNow(ms = 1000) {
  const [n, setN] = useState(serverNow());
  useEffect(() => { const i = setInterval(() => setN(serverNow()), ms); return () => clearInterval(i); }, [ms]);
  return n;
}
export function liveStatusAt(r: { next_due_at: number | null; ended_at?: number | null; warn_min?: number; critical_min?: number }, now: number) {
  if (r.ended_at != null || r.next_due_at == null) return "OFFLINE";
  if (now >= r.next_due_at + (r.critical_min ?? 10) * 60_000) return "CRITICAL";
  if (now >= r.next_due_at) return "OVERDUE";
  if (r.next_due_at - now <= (r.warn_min ?? 3) * 60_000) return "PENDING";
  return "SAFE";
}

// ── Abzeichen ──
const LIVE_LABEL: Record<string, string> = { SAFE: "Bestätigt", PENDING: "Bald fällig", OVERDUE: "Überfällig", CRITICAL: "Kritisch", OFFLINE: "Nicht im Dienst" };
export function LiveBadge({ s }: { s: string }) {
  useLang();
  return <span className={`lb lb-${s.toLowerCase()}`}><i />{t(s)}<small>{t(LIVE_LABEL[s] ?? "")}</small></span>;
}
export const V_TYPE: Record<string, string> = { missed_checkin: "Kontrollmeldung verpasst", late_checkin: "Verspätete Meldung", unauthorized_end: "Unberechtigtes Schichtende", invalid_shift: "Ungültige Schicht", manual: "Manuell erfasst" };
export const V_STATUS: Record<string, string> = { new: "Neu", under_review: "In Prüfung", confirmed: "Bestätigt", disputed: "Angefochten", resolved: "Erledigt" };
export const E_STATUS: Record<string, string> = { active: "aktiv", pending: "wartet auf Freigabe", suspended: "gesperrt", archived: "archiviert" };
export const O_STATUS: Record<string, string> = { active: "aktiv", inactive: "inaktiv", maintenance: "Wartung" };
export const S_STATUS: Record<string, string> = { active: "läuft", completed: "abgeschlossen", interrupted: "unterbrochen", invalid: "ungültig" };
const TONE: Record<string, string> = {
  new: "amber", under_review: "blue", confirmed: "red", disputed: "violet", resolved: "green",
  active: "green", pending: "amber", suspended: "red", archived: "grey", inactive: "grey", maintenance: "amber",
  completed: "grey", interrupted: "amber", invalid: "red",
};
export function Tag({ v, map, tone }: { v: string; map?: Record<string, string>; tone?: string }) {
  useLang();
  return <span className={`tag tag-${tone ?? TONE[v] ?? "grey"}`}>{t(map?.[v] ?? v)}</span>;
}

// ── Layout-Bausteine ──
export function Page({ title, sub, actions, children }: { title: string; sub?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  useLang();
  return (
    <section className="pg">
      <header className="pg-head"><div><h1>{t(title)}</h1>{sub && <p className="pg-sub">{sub}</p>}</div>{actions && <div className="pg-actions">{actions}</div>}</header>
      {children}
    </section>
  );
}
export function Panel({ title, actions, children, tone }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; tone?: "red" | "amber" }) {
  return (
    <div className={`pn ${tone ? "pn-" + tone : ""}`}>
      {(title || actions) && <div className="pn-head"><h2>{typeof title === "string" ? t(title) : title}</h2>{actions && <div className="pn-actions">{actions}</div>}</div>}
      {children}
    </div>
  );
}
export function Empty({ text }: { text?: string }) { useLang(); return <p className="empty">{t(text ?? "Keine Einträge.")}</p>; }
export function Loading() { useLang(); return <p className="empty">{t("Wird geladen…")}</p>; }
export function Err({ e }: { e: string | null }) { return e ? <p className="err" role="alert">{e}</p> : null; }

export interface Col<T> { h: string; c: (r: T) => ReactNode; cls?: string; w?: string }
export function Table<T>({ rows, cols, onRow, rowCls, empty }: { rows: T[]; cols: Col<T>[]; onRow?: (r: T) => void; rowCls?: (r: T) => string; empty?: string }) {
  useLang();
  if (!rows.length) return <Empty text={empty} />;
  return (
    <div className="tw">
      <table className="tb">
        <thead><tr>{cols.map((c, i) => <th key={i} className={c.cls} style={c.w ? { width: c.w } : undefined}>{t(c.h)}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={`${onRow ? "click" : ""} ${rowCls?.(r) ?? ""}`} onClick={onRow ? () => onRow(r) : undefined}
              tabIndex={onRow ? 0 : undefined} onKeyDown={onRow ? (e) => { if (e.key === "Enter") onRow(r); } : undefined}>
              {cols.map((c, j) => <td key={j} className={c.cls}>{c.c(r)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Modal({ title, onClose, children, actions, wide }: { title: string; onClose: () => void; children: ReactNode; actions?: ReactNode; wide?: boolean }) {
  useLang();
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [onClose]);
  return (
    <div className="md-ov" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`md ${wide ? "md-wide" : ""}`} role="dialog" aria-modal="true" aria-label={t(title)}>
        <div className="md-head"><h2>{t(title)}</h2><button className="x" onClick={onClose} aria-label={t("Schließen")}>×</button></div>
        <div className="md-body">{children}</div>
        {actions && <div className="md-actions">{actions}</div>}
      </div>
    </div>
  );
}

export function F({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  useLang();
  return <label className="fl"><span>{t(label)}</span>{children}{hint && <small>{hint}</small>}</label>;
}

/** Einfache Bestätigungs-/Grund-Abfrage. */
export function ReasonModal({ title, label = "Grund", danger, onClose, onOk, okLabel = "Speichern", min = 3, text }: { title: string; label?: string; danger?: boolean; onClose: () => void; onOk: (reason: string) => Promise<unknown>; okLabel?: string; min?: number; text?: ReactNode }) {
  const [v, setV] = useState(""); const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose} actions={<>
      <button className="b b-ghost" onClick={onClose}>{t("Abbrechen")}</button>
      <button className={`b ${danger ? "b-danger" : "b-gold"}`} disabled={busy || v.trim().length < min} onClick={async () => { setBusy(true); const r = await onOk(v.trim()); setBusy(false); if (r !== undefined) onClose(); }}>{t(okLabel)}</button>
    </>}>
      {text}
      <F label={label}><textarea className="in" rows={3} value={v} onChange={(e) => setV(e.target.value)} autoFocus /></F>
    </Modal>
  );
}

export function PeriodPicker({ value, onChange }: { value: { from: number; to: number; key: string }; onChange: (v: { from: number; to: number; key: string }) => void }) {
  useLang();
  const now = serverNow();
  const day = 86_400_000;
  const opts: [string, string, number][] = [["today", "Heute", 0], ["7", "7 Tage", 7], ["30", "30 Tage", 30], ["90", "90 Tage", 90]];
  const startToday = (() => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(now).map((x) => [x.type, x.value])); return now - ((+p.hour * 60 + +p.minute) * 60 + +p.second) * 1000; })();
  const iso = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(ms);
  return (
    <div className="sg-wrap">
      <div className="sg">
        {opts.map(([k, l, d]) => <button key={k} className={value.key === k ? "on" : ""} onClick={() => onChange({ key: k, from: d === 0 ? startToday : now - d * day, to: now + 60_000 })}>{t(l)}</button>)}
      </div>
      <input type="date" className="in in-sm" aria-label={t("Von")} value={iso(value.from)} onChange={(e) => { const d = Date.parse(e.target.value + "T00:00:00"); if (d) onChange({ ...value, key: "custom", from: d }); }} />
      <span className="muted">–</span>
      <input type="date" className="in in-sm" aria-label={t("Bis")} value={iso(value.to - 1)} onChange={(e) => { const d = Date.parse(e.target.value + "T00:00:00"); if (d) onChange({ ...value, key: "custom", to: d + day }); }} />
    </div>
  );
}

export function ExportButtons({ kind, query, perms }: { kind: string; query: Record<string, unknown>; perms: Perms }) {
  useLang();
  if (!perms.has("reports.export")) return null;
  return (
    <div className="btn-row">
      <button className="b b-ghost b-sm" onClick={() => download(`/api/admin/export/${kind}${qs({ ...query, format: "csv" })}`)}>⬇ {t("Export CSV")}</button>
      <button className="b b-ghost b-sm" onClick={() => download(`/api/admin/export/${kind}${qs({ ...query, format: "xlsx" })}`)}>⬇ {t("Export Excel")}</button>
      <button className="b b-ghost b-sm" onClick={() => print()}>⎙ {t("Drucken / PDF")}</button>
    </div>
  );
}

export const can = (ctx: Ctx, p: string) => ctx.perms.has(p);
