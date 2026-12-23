import { createPortal } from "react-dom";
// Bausteine der Leitstelle: Datenabruf, Echtzeit, Tabellen, Status, Dialoge, Leer-/Ladezustände, Downloads.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api, ApiErr, serverNow } from "../api";
import { t, tr, useLang, locale } from "../i18n";
import { Icon } from "../icons";
import { useOverlay } from "../ui";
import { siteLabel } from "../../../server/lib/sites";

export type Perms = Set<string>;
export interface Ctx { perms: Perms; me: any; nav: (p: string) => void; toast: (s: string, tone?: "ok" | "err") => void; live: number }

// ── Echtzeit: WebSocket mit Wiederverbindung; Fallback = Abfrage alle 15 s ──
type Listener = (ev: any) => void;
const listeners = new Set<Listener>();
let wsState: "connecting" | "open" | "closed" = "closed";
const stateSubs = new Set<() => void>();
let started = false;
let stopRt: (() => void) | null = null;
/** Ends the live connection (logout / shell unmount) – no reconnect loop with a dead session. */
export function stopRealtime() { stopRt?.(); stopRt = null; started = false; wsState = "closed"; stateSubs.forEach((f) => f()); }
export function startRealtime() {
  if (started) return; started = true;
  let delay = 1000; let ws: WebSocket | null = null; let ping: any; let retry: any = null; let alive = true;
  // back online / tab visible again → reconnect at once instead of waiting for the backoff
  const now = () => { if (alive && wsState === "closed") { clearTimeout(retry); delay = 1000; connect(); } };
  const vis = () => { if (document.visibilityState === "visible") now(); };
  addEventListener("online", now); document.addEventListener("visibilitychange", vis);
  stopRt = () => {
    alive = false; clearTimeout(retry); clearInterval(ping);
    removeEventListener("online", now); document.removeEventListener("visibilitychange", vis);
    if (ws) { ws.onclose = null; ws.onerror = null; ws.onmessage = null; try { ws.close(); } catch { /* */ } }
  };
  const connect = () => {
    if (!alive) return;
    wsState = "connecting"; stateSubs.forEach((f) => f());
    try { ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/api/ws"); } catch { schedule(); return; }
    ws.onopen = () => { wsState = "open"; delay = 1000; stateSubs.forEach((f) => f()); ping = setInterval(() => { try { ws?.send("ping"); } catch { /* */ } }, 25_000); };
    ws.onmessage = (m) => { try { const ev = JSON.parse(m.data); listeners.forEach((l) => l(ev)); } catch { /* */ } };
    ws.onclose = () => { clearInterval(ping); wsState = "closed"; stateSubs.forEach((f) => f()); schedule(); };
    ws.onerror = () => { try { ws?.close(); } catch { /* */ } };
  };
  const schedule = () => { if (!alive) return; clearTimeout(retry); retry = setTimeout(connect, delay); delay = Math.min(delay * 2, 30_000); };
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
    return () => { listeners.delete(l); clearInterval(iv); clearTimeout(tmr); document.removeEventListener("visibilitychange", vis); };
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

/** Ref callback for dropdowns/popovers: after opening, nudge the menu sideways so it never leaves the screen. */
export function fitMenu(el: HTMLElement | null) {
  if (!el) return;
  el.style.transform = "";
  const r = el.getBoundingClientRect(), pad = 8, W = document.documentElement.clientWidth;
  let dx = 0;
  if (r.right > W - pad) dx = W - pad - r.right;
  if (r.left + dx < pad) dx = pad - r.left;
  if (dx) el.style.transform = `translateX(${Math.round(dx)}px)`;
  if (r.width > W - 2 * pad) el.style.maxWidth = `${W - 2 * pad}px`;
}

// Double-click guard for every action: the button that triggered act() is disabled (with spinner) until the
// server answers; a second act() from the same button while it is busy is ignored.
let lastPressed: { el: HTMLButtonElement; at: number } | null = null;
if (typeof document !== "undefined") document.addEventListener("click", (e) => {
  const b = (e.target as Element | null)?.closest?.("button");
  lastPressed = b ? { el: b as HTMLButtonElement, at: performance.now() } : null;
}, true);
const busyButtons = new WeakSet<HTMLButtonElement>();
export async function act(ctx: Ctx, fn: () => Promise<unknown>, ok?: string) {
  const btn = lastPressed && performance.now() - lastPressed.at < 400 ? lastPressed.el : null;
  if (btn && busyButtons.has(btn)) return undefined;
  const wasDisabled = btn?.disabled ?? false;
  if (btn) { busyButtons.add(btn); btn.disabled = true; btn.classList.add("is-busy"); btn.setAttribute("aria-busy", "true"); }
  try { const r = await fn(); if (ok) ctx.toast(t(ok), "ok"); return r ?? true; }
  catch (e) { ctx.toast(e instanceof ApiErr ? e.message : (e as Error).message, "err"); return undefined; }
  finally { if (btn) { busyButtons.delete(btn); btn.disabled = wasDisabled; btn.classList.remove("is-busy"); btn.removeAttribute("aria-busy"); } }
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

// ── Formatierung (Sprache aus i18n, Zeitzone Europe/Berlin) ──
const TZ = "Europe/Berlin";
const df = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale(), { timeZone: TZ, ...o });
export const fDT = (ms?: number | null) => (ms ? df({ day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(ms) : "–");
export const fDTs = (ms?: number | null) => (ms ? df({ day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(ms) : "–");
export const fT = (ms?: number | null) => (ms ? df({ hour: "2-digit", minute: "2-digit" }).format(ms) : "–");
export const fD = (ms?: number | null) => (ms ? df({ day: "2-digit", month: "2-digit", year: "numeric" }).format(ms) : "–");
export const fDur = (ms?: number | null) => { const m = Math.max(0, Math.round((ms ?? 0) / 60000)); return t("{h} h {m} min", { h: Math.floor(m / 60), m: String(m % 60).padStart(2, "0") }); };
export const fMin = (ms?: number | null) => { const s = Math.round((ms ?? 0) / 1000); if (s < 60) return t("{s} s", { s }); const m = Math.floor(s / 60); return m < 60 ? (s % 60 ? t("{m} min {s} s", { m, s: s % 60 }) : t("{n} min", { n: m })) : fDur(ms); };
export const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); const p = (n: number) => String(n).padStart(2, "0"); return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`; };
export const pct = (v: number | null | undefined) => (v == null ? "–" : `${new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(v)} %`);
export const num = (v: number) => new Intl.NumberFormat(locale()).format(v);
/** Objektbezeichnung: eigener Name, sonst übersetzter Standardname (Haus 1 → Дом 1). */
export const siteName = (s: { name?: string | null; code: string }) => s.name || tr(siteLabel(s.code));
export const initials = (name?: string | null) => (name ?? "?").split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]!.toUpperCase()).join("") || "?";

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
export function LiveBadge({ s, plain }: { s: string; plain?: boolean }) {
  useLang();
  return <span className={`lb lb-${s.toLowerCase()}`} title={s}><i />{plain ? s : t(LIVE_LABEL[s] ?? s)}</span>;
}
export const V_TYPE: Record<string, string> = { missed_checkin: "Kontrollmeldung verpasst", late_checkin: "Verspätete Meldung", unauthorized_end: "Unberechtigtes Schichtende", invalid_shift: "Ungültige Schicht", manual: "Manuell erfasst" };
export const V_STATUS: Record<string, string> = { new: "Neu", under_review: "In Prüfung", confirmed: "Bestätigt", disputed: "Angefochten", resolved: "Erledigt" };
export const E_STATUS: Record<string, string> = { active: "aktiv", pending: "wartet auf Freigabe", suspended: "gesperrt", archived: "archiviert" };
export const O_STATUS: Record<string, string> = { active: "aktiv", inactive: "inaktiv", maintenance: "Wartung" };
export const S_STATUS: Record<string, string> = { active: "läuft", completed: "abgeschlossen", interrupted: "unterbrochen", invalid: "ungültig" };
const TONE: Record<string, string> = {
  new: "warning", under_review: "info", confirmed: "danger", disputed: "violet", resolved: "success",
  active: "success", pending: "warning", suspended: "danger", archived: "muted", inactive: "muted", maintenance: "warning",
  completed: "muted", interrupted: "warning", invalid: "danger",
};
export function Tag({ v, map, tone }: { v: string; map?: Record<string, string>; tone?: string }) {
  useLang();
  return <span className={`badge badge-${tone ?? TONE[v] ?? "muted"}`}><i className="dot" />{t(map?.[v] ?? v)}</span>;
}
export function Avatar({ name, size = "md", tone }: { name?: string | null; size?: "sm" | "md" | "lg"; tone?: string }) {
  return <span className={`avatar avatar-${size} ${tone ? "avatar-" + tone : ""}`} aria-hidden>{initials(name)}</span>;
}
export function Person({ name, sub, size = "md" }: { name: string; sub?: ReactNode; size?: "sm" | "md" }) {
  return <span className="person"><Avatar name={name} size={size} /><span><b>{name}</b>{sub && <small>{sub}</small>}</span></span>;
}

// ── Layout-Bausteine ──
export function Page({ title, sub, actions, children, icon, back }: { title: string; sub?: ReactNode; actions?: ReactNode; children: ReactNode; icon?: string; back?: () => void }) {
  useLang();
  return (
    <section className="pg">
      <header className="pg-head">
        <div className="pg-title">
          {back && <button className="icon-btn icon-btn-box" onClick={back} aria-label={t("Zurück")}><Icon n="chevronLeft" s={18} /></button>}
          {icon && !back && <span className="pg-ic"><Icon n={icon} s={20} /></span>}
          <div><h1>{t(title)}</h1>{sub && <div className="pg-sub">{sub}</div>}</div>
        </div>
        {actions && <div className="pg-actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}
export function Panel({ title, actions, children, tone, icon, flush, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; tone?: "red" | "amber"; icon?: string; flush?: boolean; className?: string }) {
  return (
    <div className={`panel ${tone ? "panel-" + tone : ""} ${flush ? "panel-flush" : ""} ${className ?? ""}`}>
      {(title || actions) && <div className="panel-head"><h2>{icon && <Icon n={icon} s={15} />}{typeof title === "string" ? t(title) : title}</h2>{actions && <div className="panel-actions">{actions}</div>}</div>}
      {children}
    </div>
  );
}
export function Empty({ text, icon = "inbox", sub, action }: { text?: string; icon?: string; sub?: string; action?: ReactNode }) {
  useLang();
  return <div className="empty"><div className="empty-ic"><Icon n={icon} s={24} /></div><div className="empty-t">{t(text ?? "Keine Einträge.")}</div>{sub && <div className="empty-s">{t(sub)}</div>}{action}</div>;
}
export function Loading({ rows = 5 }: { rows?: number }) {
  return <div className="sk-table" aria-busy="true" aria-label={t("Wird geladen…")}>{Array.from({ length: rows }, (_, i) => <div key={i} className="sk sk-row" style={{ animationDelay: `${i * 70}ms` }} />)}</div>;
}
export function Err({ e, retry }: { e: string | null; retry?: () => void }) {
  useLang();
  return e ? <div className="alert alert-danger" role="alert"><Icon n="alertOctagon" s={16} /><span>{e}</span>{retry && <button className="btn btn-ghost btn-sm" onClick={retry}><Icon n="refresh" s={14} />{t("Erneut versuchen")}</button>}</div> : null;
}

export interface Col<T> { h: string; c: (r: T) => ReactNode; cls?: string; w?: string }
export function Table<T>({ rows, cols, onRow, rowCls, empty, emptyIcon }: { rows: T[]; cols: Col<T>[]; onRow?: (r: T) => void; rowCls?: (r: T) => string; empty?: string; emptyIcon?: string }) {
  useLang();
  if (!rows.length) return <Empty text={empty} icon={emptyIcon} />;
  return (
    <div className="tw">
      <table className="tb">
        <thead><tr>{cols.map((c, i) => <th key={i} className={c.cls} style={c.w ? { width: c.w } : undefined}>{c.h ? t(c.h) : ""}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={`${onRow ? "click" : ""} ${rowCls?.(r) ?? ""}`} onClick={onRow ? () => onRow(r) : undefined}
              tabIndex={onRow ? 0 : undefined} onKeyDown={onRow ? (e) => { if (e.key === "Enter") onRow(r); } : undefined}>
              {cols.map((c, j) => <td key={j} className={c.cls} data-label={c.h ? t(c.h) : ""}>{c.c(r)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Modal({ title, onClose, children, actions, wide, icon, tone }: { title: string; onClose: () => void; children: ReactNode; actions?: ReactNode; wide?: boolean; icon?: string; tone?: "danger" }) {
  useLang();
  useOverlay(onClose);
  return createPortal(
    <div className="modal-ov" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${wide ? "modal-wide" : ""} ${tone === "danger" ? "modal-danger" : ""}`} role="dialog" aria-modal="true" aria-label={t(title)}>
        <div className="modal-head">{icon && <span className="modal-ic"><Icon n={icon} s={18} /></span>}<h2>{t(title)}</h2><button className="icon-btn" onClick={onClose} aria-label={t("Schließen")}><Icon n="x" s={18} /></button></div>
        <div className="modal-body">{children}</div>
        {actions && <div className="modal-actions">{actions}</div>}
      </div>
    </div>, document.body
  );
}

export function F({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  useLang();
  return <label className="field"><span>{t(label)}</span>{children}{hint && <small className="hint">{t(hint)}</small>}</label>;
}

/** Einfache Bestätigungs-/Grund-Abfrage. */
export function ReasonModal({ title, label = "Grund", danger, onClose, onOk, okLabel = "Speichern", min = 3, text, icon }: { title: string; label?: string; danger?: boolean; onClose: () => void; onOk: (reason: string) => Promise<unknown>; okLabel?: string; min?: number; text?: ReactNode; icon?: string }) {
  useLang();
  const [v, setV] = useState(""); const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose} icon={icon ?? (danger ? "violation" : "pencil")} tone={danger ? "danger" : undefined} actions={<>
      <button className="btn btn-ghost" onClick={onClose}>{t("Abbrechen")}</button>
      <button className={`btn ${danger ? "btn-danger" : "btn-primary"}`} disabled={busy || v.trim().length < min} onClick={async () => { setBusy(true); const r = await onOk(v.trim()); setBusy(false); if (r !== undefined) onClose(); }}>{busy && <span className="spin" />}{t(okLabel)}</button>
    </>}>
      {text && <div className="modal-text">{text}</div>}
      <F label={label}><textarea className="input" rows={3} value={v} onChange={(e) => setV(e.target.value)} autoFocus /></F>
      {min > 0 && <small className="hint">{t("Mindestens {n} Zeichen.", { n: min })}</small>}
    </Modal>
  );
}

const startOfToday = (now: number) => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(now).map((x) => [x.type, x.value])); return now - ((+p.hour * 60 + +p.minute) * 60 + +p.second) * 1000; };
export function PeriodPicker({ value, onChange }: { value: { from: number; to: number; key: string }; onChange: (v: { from: number; to: number; key: string }) => void }) {
  useLang();
  const now = serverNow();
  const day = 86_400_000;
  const opts: [string, string, number][] = [["today", "Heute", 0], ["7", "7 Tage", 7], ["30", "30 Tage", 30], ["90", "90 Tage", 90]];
  const iso = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(ms);
  return (
    <div className="period">
      <div className="seg">
        {opts.map(([k, l, d]) => <button key={k} className={value.key === k ? "on" : ""} onClick={() => onChange({ key: k, from: d === 0 ? startOfToday(now) : now - d * day, to: now + 60_000 })}>{t(l)}</button>)}
      </div>
      <div className={`dates ${value.key === "custom" ? "on" : ""}`}>
        <Icon n="calendar" s={15} />
        <input type="date" className="input input-sm" aria-label={t("Von")} value={iso(value.from)} onChange={(e) => { const d = Date.parse(e.target.value + "T00:00:00"); if (d) onChange({ ...value, key: "custom", from: d }); }} />
        <span>–</span>
        <input type="date" className="input input-sm" aria-label={t("Bis")} value={iso(value.to - 1)} onChange={(e) => { const d = Date.parse(e.target.value + "T00:00:00"); if (d) onChange({ ...value, key: "custom", to: d + day }); }} />
      </div>
    </div>
  );
}

export function ExportButtons({ kind, query, perms }: { kind: string; query: Record<string, unknown>; perms: Perms }) {
  useLang();
  const [open, setOpen] = useState(false);
  if (!perms.has("reports.export")) return null;
  return (
    <div className="dd">
      <button className="btn btn-secondary" onClick={() => setOpen(!open)} aria-expanded={open}><Icon n="download" s={16} />{t("Export")}<Icon n="chevronDown" s={14} /></button>
      {open && <><div className="pop-ov" onClick={() => setOpen(false)} /><div className="dd-menu" ref={fitMenu}>
        <button onClick={() => { setOpen(false); download(`/api/admin/export/${kind}${qs({ ...query, format: "xlsx" })}`); }}><Icon n="fileText" s={16} /><span><b>Excel (.xlsx)</b><small>{t("Tabelle mit allen Spalten")}</small></span></button>
        <button onClick={() => { setOpen(false); download(`/api/admin/export/${kind}${qs({ ...query, format: "csv" })}`); }}><Icon n="fileText" s={16} /><span><b>CSV</b><small>{t("Für Excel, Numbers, Google Sheets")}</small></span></button>
        <button onClick={() => { setOpen(false); setTimeout(() => print(), 50); }}><Icon n="printer" s={16} /><span><b>{t("Drucken / PDF")}</b><small>{t("Aktuelle Ansicht")}</small></span></button>
      </div></>}
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  useLang();
  return <div className="input-ic input-search"><Icon n="search" s={16} /><input className="input input-sm" placeholder={t(placeholder ?? "Suchen…")} value={value} onChange={(e) => onChange(e.target.value)} />{value && <button className="input-act" onClick={() => onChange("")} aria-label={t("Leeren")}><Icon n="x" s={14} /></button>}</div>;
}

export const can = (ctx: Ctx, p: string) => ctx.perms.has(p);
