import { useEffect, useRef, useState, type ReactNode } from "react";
import { serverNow } from "./api";
import { MARK_URL } from "./brand";

/** Tickt jede Sekunde und liefert die aktuelle SERVERzeit. */
export function useServerNow(intervalMs = 1000) {
  const [now, setNow] = useState(serverNow());
  useEffect(() => {
    const t = setInterval(() => setNow(serverNow()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export function useOnline() {
  const [on, setOn] = useState(navigator.onLine);
  useEffect(() => {
    const a = () => setOn(true), b = () => setOn(false);
    addEventListener("online", a); addEventListener("offline", b);
    return () => { removeEventListener("online", a); removeEventListener("offline", b); };
  }, []);
  return on;
}

/** Ruft fn sofort, dann periodisch und beim Zurückkehren in die App auf. */
export function usePoll(fn: () => void, ms: number, deps: unknown[] = []) {
  const ref = useRef(fn); ref.current = fn;
  useEffect(() => {
    ref.current();
    const t = setInterval(() => ref.current(), ms);
    const vis = () => { if (document.visibilityState === "visible") ref.current(); };
    document.addEventListener("visibilitychange", vis);
    addEventListener("online", vis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", vis); removeEventListener("online", vis); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms, ...deps]);
}

/** Datumsauswahl komplett auf Deutsch (unabhängig von der Sprache des Browsers): Liste der letzten Tage. */
export function DateSelect({ value, onChange, allLabel, days = 62, label }: { value: string; onChange: (v: string) => void; allLabel: string; days?: number; label: string }) {
  const opts = (() => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(serverNow()).map((x) => [x.type, x.value]));
    const wd = new Intl.DateTimeFormat("de-DE", { timeZone: "UTC", weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" });
    const out: [string, string][] = [];
    for (let i = 0; i < days; i++) {
      const d = new Date(Date.UTC(+p.year, +p.month - 1, +p.day - i, 12));
      const iso = d.toISOString().slice(0, 10);
      out.push([iso, (i === 0 ? "Heute · " : i === 1 ? "Gestern · " : "") + wd.format(d)]);
    }
    return out;
  })();
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      <option value="">{allLabel}</option>
      {value && !opts.some(([v]) => v === value) && <option value={value}>{value.split("-").reverse().join(".")}</option>}
      {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

export function Dialog(props: { title: string; children: ReactNode; onClose: () => void; actions: ReactNode; tone?: "danger" | "default" }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") props.onClose(); };
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  }, [props.onClose]);
  return (
    <div className="overlay" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <div className={`dialog ${props.tone === "danger" ? "dialog-danger" : ""}`} role="dialog" aria-modal="true" aria-labelledby="dlg-title">
        <h2 id="dlg-title">{props.title}</h2>
        <div className="dialog-body">{props.children}</div>
        <div className="dialog-actions">{props.actions}</div>
      </div>
    </div>
  );
}

export function TopBar(props: { title: string; onBack?: () => void; right?: ReactNode }) {
  return (
    <header className="topbar">
      {props.onBack ? <button className="icon-btn" onClick={props.onBack} aria-label="Zurück">‹</button> : <img className="brand-img" src={MARK_URL} alt="" aria-hidden />}
      <h1>{props.title}</h1>
      <div className="topbar-right">{props.right}</div>
    </header>
  );
}

export function ErrorText({ error }: { error?: string | null }) {
  return error ? <p className="error" role="alert">{error}</p> : null;
}

export const StatusPill = ({ status }: { status: string }) => {
  const cls = status === "Überfällig" ? "pill-red" : status === "Im Dienst" ? "pill-green" : status === "Nicht besetzt" ? "pill-grey"
    : status === "Neu" ? "pill-amber" : status === "In Bearbeitung" ? "pill-blue" : status === "Erledigt" ? "pill-green" : "pill-grey";
  const icon = status === "Überfällig" ? "⚠ " : status === "Im Dienst" ? "● " : status === "Erledigt" ? "✓ " : "";
  return <span className={`pill ${cls}`}>{icon}{status}</span>;
};

/** Kurzer Signalton (nur möglich, wenn die App offen ist). */
export function beep() {
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    const ctx = new Ctx(); const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
    g.gain.setValueAtTime(0.25, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
    o.start(); o.stop(ctx.currentTime + 0.6);
  } catch { /* kein Audio */ }
}
