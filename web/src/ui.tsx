import { createPortal } from "react-dom";
// Gemeinsame Bausteine der Mitarbeiter-App (mobil) – gleiche Gestaltung wie die Leitstelle.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { serverNow } from "./api";
import { t, tr, useLang, LANGS, setLang, getLang } from "./i18n";
import { Icon } from "./icons";

/** Tickt periodisch und liefert die aktuelle SERVERzeit. */
export function useServerNow(intervalMs = 1000) {
  const [now, setNow] = useState(serverNow());
  useEffect(() => {
    const tm = setInterval(() => setNow(serverNow()), intervalMs);
    return () => clearInterval(tm);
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
    const tm = setInterval(() => ref.current(), ms);
    const vis = () => { if (document.visibilityState === "visible") ref.current(); };
    document.addEventListener("visibilitychange", vis);
    addEventListener("online", vis);
    return () => { clearInterval(tm); document.removeEventListener("visibilitychange", vis); removeEventListener("online", vis); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms, ...deps]);
}

// ── Overlays: one stack for all dialogs, sheets and menus ──
// Escape closes only the topmost one; while a blocking overlay is open the page underneath does not scroll,
// and its scroll position stays where it was. Registered once per mount (onClose kept in a ref).
const overlayStack: { id: number; close: () => void; lock: boolean }[] = [];
let overlaySeq = 0;
function syncScrollLock() {
  const d = document.documentElement;
  const locked = overlayStack.some((o) => o.lock);
  if (locked && !d.classList.contains("scroll-lock")) { d.style.setProperty("--sbw", `${Math.max(0, innerWidth - d.clientWidth)}px`); d.classList.add("scroll-lock"); }
  if (!locked && d.classList.contains("scroll-lock")) d.classList.remove("scroll-lock");
}
if (typeof window !== "undefined") addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !overlayStack.length) return;
  e.preventDefault(); e.stopPropagation();
  overlayStack[overlayStack.length - 1].close();
}, true);
export function useOverlay(onClose: () => void, opts: { active?: boolean; lock?: boolean } = {}) {
  const { active = true, lock = true } = opts;
  const ref = useRef(onClose); ref.current = onClose;
  useEffect(() => {
    if (!active) return;
    const id = ++overlaySeq;
    overlayStack.push({ id, close: () => ref.current(), lock });
    syncScrollLock();
    return () => { const i = overlayStack.findIndex((o) => o.id === id); if (i >= 0) overlayStack.splice(i, 1); syncScrollLock(); };
  }, [active, lock]);
}

export function Dialog(props: { title: string; children: ReactNode; onClose: () => void; actions: ReactNode; tone?: "danger" | "default" }) {
  useLang();
  useOverlay(props.onClose);
  return createPortal(
    <div className="modal-ov" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <div className={`modal modal-sheet ${props.tone === "danger" ? "modal-danger" : ""}`} role="dialog" aria-modal="true" aria-labelledby="dlg-title">
        <div className="modal-head">
          {props.tone === "danger" && <span className="modal-ic"><Icon n="violation" /></span>}
          <h2 id="dlg-title">{props.title}</h2>
        </div>
        <div className="modal-body">{props.children}</div>
        <div className="modal-actions">{props.actions}</div>
      </div>
    </div>, document.body
  );
}

export function TopBar(props: { title: string; onBack?: () => void; right?: ReactNode; sub?: ReactNode }) {
  useLang();
  return (
    <header className="appbar">
      {props.onBack ? <button className="icon-btn" onClick={props.onBack} aria-label={t("Zurück")}><Icon n="chevronLeft" s={22} /></button> : <img className="appbar-mark" src="/brand/shield.webp" alt="" aria-hidden />}
      <div className="appbar-t"><h1>{props.title}</h1>{props.sub && <span>{props.sub}</span>}</div>
      <div className="appbar-r">{props.right}</div>
    </header>
  );
}

export function ErrorText({ error }: { error?: string | null }) {
  return error ? <p className="alert alert-danger" role="alert"><Icon n="alertOctagon" s={16} /><span>{error}</span></p> : null;
}

export function Empty({ icon = "inbox", title, text, action }: { icon?: string; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-ic"><Icon n={icon} s={26} /></div>
      <div className="empty-t">{title}</div>
      {text && <div className="empty-s">{text}</div>}
      {action}
    </div>
  );
}

export function SkeletonList({ rows = 4 }: { rows?: number }) {
  return <div className="sk-list" aria-busy="true">{Array.from({ length: rows }, (_, i) => <div key={i} className="sk sk-card" style={{ animationDelay: `${i * 80}ms` }} />)}</div>;
}

const STATUS_TONE: Record<string, string> = { "Überfällig": "danger", "Im Dienst": "success", "Nicht besetzt": "muted", "Neu": "warning", "In Bearbeitung": "info", "Erledigt": "success" };
export const StatusPill = ({ status }: { status: string }) => {
  useLang();
  return <span className={`badge badge-${STATUS_TONE[status] ?? "muted"}`}><i className="dot" />{tr(status)}</span>;
};

export function LangSwitch({ compact }: { compact?: boolean }) {
  useLang();
  return (
    <div className={`langsw ${compact ? "langsw-c" : ""}`} role="radiogroup" aria-label={t("Sprache")}>
      {LANGS.map((l) => <button key={l.code} role="radio" aria-checked={getLang() === l.code} className={getLang() === l.code ? "on" : ""} onClick={() => setLang(l.code)} title={l.label}>{l.short}</button>)}
    </div>
  );
}

/** Kurzer Signalton (nur möglich, wenn die App offen ist). */
// ── Sound ──
// One shared AudioContext, unlocked by the first tap (iOS/Safari only allow audio that a gesture started once).
let audio: AudioContext | null = null;
function audioCtx(): AudioContext | null {
  try {
    if (!audio) { const C = (window as any).AudioContext || (window as any).webkitAudioContext; if (!C) return null; audio = new C(); }
    if (audio!.state === "suspended") audio!.resume().catch(() => {});
    return audio;
  } catch { return null; }
}
if (typeof window !== "undefined") {
  const unlock = () => {
    const c = audioCtx(); if (!c) return;
    // a silent blip inside the gesture unlocks playback for later alarms
    const o = c.createOscillator(), g = c.createGain(); g.gain.value = 0.0001; o.connect(g); g.connect(c.destination); o.start(); o.stop(c.currentTime + 0.02);
    removeEventListener("pointerdown", unlock, true); removeEventListener("keydown", unlock, true);
  };
  addEventListener("pointerdown", unlock, true); addEventListener("keydown", unlock, true);
}
function tones(seq: [freq: number, start: number, dur: number][], vol: number, type: OscillatorType) {
  const c = audioCtx(); if (!c) return;
  const t0 = c.currentTime + 0.02;
  for (const [f, s, d] of seq) {
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.value = f; o.connect(g); g.connect(c.destination);
    g.gain.setValueAtTime(0.0001, t0 + s); g.gain.exponentialRampToValueAtTime(vol, t0 + s + 0.02);
    g.gain.setValueAtTime(vol, t0 + s + d - 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t0 + s + d);
    o.start(t0 + s); o.stop(t0 + s + d + 0.02);
  }
}
/** "alarm": check-in due / overdue – three rising tones, twice, clearly audible. "soft": 1-minute heads-up. */
export function beep(kind: "alarm" | "soft" = "alarm") {
  try {
    if (kind === "soft") return tones([[660, 0, 0.18], [880, 0.22, 0.28]], 0.35, "sine");
    const r: [number, number, number][] = [];
    for (const k of [0, 0.85]) r.push([880, k, 0.2], [1175, k + 0.24, 0.2], [1568, k + 0.48, 0.3]);
    tones(r, 0.6, "square");
  } catch { /* kein Audio */ }
}
