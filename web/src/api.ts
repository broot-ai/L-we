import { t, tr } from "./i18n";
// Dünner API-Client. Server ist die einzige Zeitquelle:
// Wir merken uns (Serverzeit, performance.now()) und rechnen monoton weiter.
// Verstellt jemand die Handyuhr, ändert das nichts an Fristen oder Anzeige.

let base = { server: Date.now(), perf: performance.now(), synced: false };
export function syncServerTime(serverMs: number, rttMs = 0) {
  base = { server: serverMs + rttMs / 2, perf: performance.now(), synced: true };
}
export const serverNow = () => base.server + (performance.now() - base.perf);
export const isTimeSynced = () => base.synced;

export class ApiErr extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
export class OfflineErr extends Error { constructor() { super(t("Keine Verbindung zum Server.")); } }

let onUnauthorized: (() => void) | null = null;
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { "x-prosafe": "1" };
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) { headers["content-type"] = "application/json"; payload = JSON.stringify(body); }
  const t0 = performance.now();
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body: payload, credentials: "same-origin", cache: "no-store" });
  } catch {
    throw new OfflineErr();
  }
  const rtt = performance.now() - t0;
  let data: any = null;
  try { data = await res.json(); } catch { /* leer */ }
  if (data && typeof data.server_time === "number") syncServerTime(data.server_time, rtt);
  if (!res.ok) {
    if (res.status === 401 && onUnauthorized && !path.startsWith("/api/auth/login")) onUnauthorized();
    // 502/503/504 vom Proxy = Server nicht erreichbar → wie offline behandeln
    if (res.status >= 502 && res.status <= 504) throw new OfflineErr();
    throw new ApiErr(res.status, data?.error ?? "error", data?.message ? tr(data.message) : t("Fehler {n}", { n: res.status }));
  }
  return data as T;
}

export const newRequestId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
