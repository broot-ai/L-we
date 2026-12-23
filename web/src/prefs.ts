// Geräte-Einstellungen (nur Komfort, keine privaten Daten): Ton, Bildschirm an, Design, zuletzt genutzte Objektcodes.
import { useEffect, useState } from "react";

const get = (k: string, d: string) => { try { return localStorage.getItem("ps_" + k) ?? d; } catch { return d; } };
const set = (k: string, v: string) => { try { localStorage.setItem("ps_" + k, v); } catch { /* privat */ } };

export function usePref(key: string, def: string): [string, (v: string) => void] {
  const [v, setV] = useState(() => get(key, def));
  return [v, (n: string) => { set(key, n); setV(n); }];
}

export type Theme = "auto" | "light" | "dark";
export function applyTheme(t: string) {
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  const dark = t === "dark" || (t !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0B0D10" : "#12161C");
}
applyTheme(get("theme", "dark"));   // Lion Security: dunkles Design als Standard

export function recentSites(): number[] {
  try { return JSON.parse(get("recent_sites", "[]")).filter((x: unknown) => Number.isInteger(x)).slice(0, 4); } catch { return []; }
}
export function rememberSite(id: number) {
  set("recent_sites", JSON.stringify([id, ...recentSites().filter((x) => x !== id)].slice(0, 4)));
}

/** Bildschirm bleibt an (Screen Wake Lock), solange aktiviert und die App sichtbar ist. */
export function useWakeLock(enabled: boolean) {
  const [active, setActive] = useState(false);
  const supported = "wakeLock" in navigator;
  useEffect(() => {
    if (!enabled || !supported) { setActive(false); return; }
    let lock: any = null; let stop = false;
    const req = async () => {
      try {
        lock = await (navigator as any).wakeLock.request("screen");
        setActive(true);
        lock.addEventListener?.("release", () => setActive(false));
      } catch { setActive(false); }
    };
    const vis = () => { if (document.visibilityState === "visible" && !stop) req(); };
    req(); document.addEventListener("visibilitychange", vis);
    return () => { stop = true; document.removeEventListener("visibilitychange", vis); lock?.release?.().catch?.(() => {}); };
  }, [enabled, supported]);
  return { supported, active };
}

// „App installieren“ (Android/Chrome); auf iPhone gibt es nur die Anleitung.
let deferredPrompt: any = null;
const listeners = new Set<() => void>();
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferredPrompt = e; listeners.forEach((l) => l()); });
export const isStandalone = () => matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;
export const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
export function useInstall() {
  const [, force] = useState(0);
  useEffect(() => { const l = () => force((x) => x + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  return {
    canPrompt: !!deferredPrompt,
    prompt: async () => { if (!deferredPrompt) return; deferredPrompt.prompt(); await deferredPrompt.userChoice.catch(() => {}); deferredPrompt = null; force((x) => x + 1); },
  };
}
