// Leitstelle: push notifications on this device (escalations when a guard does not check in) + app install.
import { useEffect, useState } from "react";
import { api } from "../api";
import { getPushState, enablePush, disablePush, type PushState } from "../push";
import { useInstall, isIOS, isStandalone, usePref } from "../prefs";
import { t, useLang } from "../i18n";
import { Icon } from "../icons";
import { Panel } from "./common";

let vapidKey: Promise<string | null> | null = null;
const key = () => (vapidKey ??= api<any>("GET", "/api/config").then((c) => c.vapid_public_key ?? null).catch(() => null));

export function usePush() {
  const [st, setSt] = useState<PushState | null>(null);
  const refresh = () => getPushState().then(setSt).catch(() => setSt(null));
  useEffect(() => { refresh(); }, []);
  return { st, refresh };
}

/** Full panel for "Profil & Sicherheit". */
export function DevicePush() {
  useLang();
  const { st, refresh } = usePush();
  const inst = useInstall();
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [info, setInfo] = useState<string | null>(null);
  const on = st?.kind === "on";
  const iosNeedsInstall = isIOS() && !isStandalone();
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); setErr(null); setInfo(null); try { await fn(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); refresh(); } };
  return (
    <Panel title="Benachrichtigungen auf diesem Gerät" icon="bell">
      <div className={`health-main ${on ? "ok" : "warn"}`}>
        <Icon n={on ? "bell" : "bellOff"} s={22} />
        <div><b>{st ? t(st.text) : t("Prüfe…")}</b><small>{t("Meldet sich, wenn ein Mitarbeiter seine Kontrollmeldung versäumt – auch bei geschlossener App.")}</small></div>
      </div>
      {iosNeedsInstall && <div className="alert alert-info"><Icon n="install" s={16} /><span>{t("iPhone/iPad: zuerst über „Teilen → Zum Home-Bildschirm“ installieren, dann hier Push einschalten.")}</span></div>}
      <div className="btn-row">
        {st?.kind === "off" && <button className="btn btn-primary" disabled={busy} onClick={() => run(async () => { const k = await key(); if (!k) throw new Error(t("Push nicht aktiv: auf dem Server nicht eingerichtet.")); await enablePush(k); })}><Icon n="bell" s={16} />{t("Push aktivieren")}</button>}
        {on && <button className="btn btn-secondary" disabled={busy} onClick={() => run(async () => { const r = await api<any>("POST", "/api/push/test"); setInfo(r.sent ? t("Test gesendet.") : t("Kein Gerät erreicht.")); })}><Icon n="send" s={16} />{t("Test senden")}</button>}
        {on && <button className="btn btn-ghost" disabled={busy} onClick={() => run(disablePush)}>{t("Push deaktivieren")}</button>}
        {inst.canPrompt && !isStandalone() && <button className="btn btn-secondary" onClick={inst.prompt}><Icon n="install" s={16} />{t("App installieren")}</button>}
      </div>
      {st?.kind === "denied" && <p className="hint">{t("Benachrichtigungen sind im Browser blockiert. In den Website-Einstellungen für diese Seite wieder erlauben.")}</p>}
      {err && <div className="alert alert-danger"><Icon n="alertOctagon" s={16} /><span>{err}</span></div>}
      {info && <p className="hint">{info}</p>}
    </Panel>
  );
}

/** Small prompt on the dashboard while this device gets no alarms (dismissable). */
export function PushNudge({ onOpen }: { onOpen: () => void }) {
  useLang();
  const { st } = usePush();
  const [hide, setHide] = usePref("ls_push_nudge", "0");
  if (hide === "1" || !st || st.kind === "on" || st.kind === "server_off") return null;
  return (
    <div className="alert alert-info push-nudge">
      <Icon n="bellOff" s={16} />
      <span>{t("Dieses Gerät bekommt keine Alarme bei versäumten Kontrollmeldungen.")}</span>
      <button className="btn btn-sm btn-primary" onClick={onOpen}>{t("Einrichten")}</button>
      <button className="icon-btn" aria-label={t("Schließen")} onClick={() => setHide("1")}><Icon n="x" s={15} /></button>
    </div>
  );
}
