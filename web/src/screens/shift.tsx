import { createPortal } from "react-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, OfflineErr, newRequestId, serverNow, isTimeSynced } from "../api";
import { fTime, mmss, hhmmss, fLate, shiftTypeLabel, fDayLong } from "../format";
import { Dialog, ErrorText, useOverlay, useServerNow, usePoll, useOnline, beep, LangSwitch, SkeletonList, Empty } from "../ui";
import { getPushState, enablePush, localNotify, type PushState } from "../push";
import { usePref, rememberSite, applyTheme, useInstall, isIOS, isStandalone } from "../prefs";
import { siteLabel, groupSites, gridCols, isGeneralSite } from "../../../server/lib/sites";
import { BRAND } from "../brand";
import { SitePicker, type PickSite } from "../SitePicker";
import { t, tr, useLang } from "../i18n";
import { Icon } from "../icons";
import type { Nav, Cfg } from "../main";

const MIN = 60_000;
const siteName = (s: { code: string; name?: string | null }) => s.name || tr(siteLabel(s.code));

// ───────────────────────── Startseite Mitarbeiter ─────────────────────────

export function GuardHome({ nav, cfg, onLogout, me }: { nav: Nav; cfg: Cfg; onLogout: () => void; me?: any }) {
  useLang();
  const [shift, setShift] = useState<any | undefined>(undefined);
  const [lastContact, setLastContact] = useState<any>(null);
  const [lastSync, setLastSync] = useState<number | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  const load = async () => {
    try {
      const r = await api("GET", "/api/shift/current");
      setShift(r.shift); setLastContact(r.last_contact ?? null); setLastSync(Date.now()); setLoadErr(null);
    } catch (e) {
      setLoadErr(e instanceof OfflineErr ? "offline" : (e as Error).message);
    }
  };
  usePoll(load, 30_000);
  // Bestätigung aus der Benachrichtigung (Service Worker) → Anzeige sofort aktualisieren
  useEffect(() => {
    const h = (e: MessageEvent) => { if (e.data?.type === "checked-in") load(); };
    navigator.serviceWorker?.addEventListener("message", h);
    return () => navigator.serviceWorker?.removeEventListener("message", h);
  }, []);

  if (shift === undefined) return (
    <div className="screen"><main className="content">
      {loadErr ? <Empty icon={loadErr === "offline" ? "wifiOff" : "alertOctagon"} title={loadErr === "offline" ? t("Offline – keine Verbindung zum Server.") : loadErr} action={<button className="btn btn-secondary" onClick={load}><Icon n="refresh" s={16} />{t("Erneut versuchen")}</button>} /> : <SkeletonList rows={5} />}
    </main></div>
  );
  return shift
    ? <ActiveShift shift={shift} setShift={setShift} reload={load} nav={nav} cfg={cfg} onLogout={onLogout} stale={!!loadErr} lastSync={lastSync} />
    : <StartShift onStarted={setShift} nav={nav} cfg={cfg} onLogout={onLogout} lastContact={lastContact} me={me} />;
}

// ───────────────────────── Menü ─────────────────────────

function GuardMenu({ nav, onLogout, hasShift }: { nav: Nav; onLogout: () => void; hasShift: boolean }) {
  useLang();
  const [open, setOpen] = useState(false);
  const [confirmOut, setConfirmOut] = useState(false);
  const [theme, setTheme] = usePref("theme", "dark");
  useOverlay(() => setOpen(false), { active: open });
  const themes: [string, string, string][] = [["auto", "Auto", "gauge"], ["light", "Hell", "sun"], ["dark", "Dunkel", "moon"]];
  const items: [string, string, string][] = [
    ["/statistik", "Meine Statistik", "analytics"], ["/posteingang", "Benachrichtigungen", "inbox"], ["/schichten", "Meine Schichten", "shifts"],
    ["/meldungen", "Meine Meldungen", "clipboard"], ["/benachrichtigungen", "Erinnerungen & Push", "bell"], ["/passwort", "Passwort ändern", "key"],
  ];
  return (
    <>
      <button className="icon-btn" aria-label={t("Menü")} onClick={() => setOpen(true)}><Icon n="menu" s={22} /></button>
      {open && createPortal(
        <div className="sheet-ov" onClick={() => setOpen(false)}>
          <nav className="sheet" onClick={(e) => e.stopPropagation()} aria-label={t("Menü")}>
            <div className="sheet-grip" aria-hidden />
            <div className="sheet-list">
              {items.map(([p, l, ic]) => <button key={p} className="sheet-item" onClick={() => { setOpen(false); nav(p); }}><span className="sheet-ic"><Icon n={ic} s={18} /></span>{t(l)}<Icon n="chevronRight" s={16} className="sheet-go" /></button>)}
            </div>
            <div className="sheet-group">
              <span className="sheet-label">{t("Sprache")}</span>
              <LangSwitch />
            </div>
            <div className="sheet-group" role="radiogroup" aria-label={t("Darstellung")}>
              <span className="sheet-label">{t("Darstellung")}</span>
              <div className="seg seg-fill">
                {themes.map(([v, l, ic]) => (
                  <button key={v} role="radio" aria-checked={theme === v} className={theme === v ? "on" : ""} onClick={() => { setTheme(v); applyTheme(v); }}><Icon n={ic} s={15} />{t(l)}</button>
                ))}
              </div>
            </div>
            <button className="sheet-item sheet-danger" onClick={() => { setOpen(false); if (hasShift) setConfirmOut(true); else onLogout(); }}><span className="sheet-ic"><Icon n="logout" s={18} /></span>{t("Ausloggen")}</button>
          </nav>
        </div>, document.body
      )}
      {confirmOut && (
        <Dialog title={t("Dienst läuft weiter")} tone="danger" onClose={() => setConfirmOut(false)}
          actions={<>
            <button className="btn btn-secondary" onClick={() => setConfirmOut(false)}>{t("Abbrechen")}</button>
            <button className="btn btn-danger" onClick={onLogout}>{t("Trotzdem ausloggen")}</button>
          </>}>
          <p><strong>{t("Ausloggen beendet Ihren Dienst nicht.")}</strong></p>
          <p>{t("Die Meldefristen laufen weiter. Ohne Meldung zeigt die Leitstelle Sie als „Überfällig“. Erinnerungen kommen dann nicht mehr auf dieses Gerät.")}</p>
          <p>{t("Zum Beenden des Dienstes: „Dienst abmelden“.")}</p>
        </Dialog>
      )}
    </>
  );
}

// ───────────────────────── Dienst anmelden ─────────────────────────

const nameOk = (s: string) => /^\S{2,}( \S+)* \S{2,}$/.test(s.trim().replace(/\s+/g, " "));
const phoneOk = (s: string) => /^\+?[\d ()/-]+$/.test(s.trim()) && s.replace(/\D/g, "").length >= 6 && s.replace(/\D/g, "").length <= 20;

/** No object assigned yet: the worker picks his own (once; later changes only via the Leitstelle). */
function ChooseOwnSites({ onDone }: { onDone: (sites: any[]) => void }) {
  useLang();
  const [choices, setChoices] = useState<PickSite[] | null>(null);
  const [ids, setIds] = useState<number[]>([]);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const load = () => { setErr(null); api("GET", "/api/sites/choices").then((r) => setChoices(r.sites)).catch((e) => setErr((e as Error).message)); };
  useEffect(load, []);
  const save = async () => {
    if (!ids.length || busy) return;
    setBusy(true); setErr(null);
    try { onDone((await api("POST", "/api/me/sites", { site_ids: ids })).sites); }
    catch (e) { setErr(e instanceof OfflineErr ? t("Offline – bitte später erneut versuchen.") : (e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <div className="own-sites">
      <p className="own-sites-t"><Icon n="mapPin" s={16} />{t("Wählen Sie die Objekte, an denen Sie arbeiten.")}</p>
      <SitePicker sites={choices ?? []} loading={!choices && !err} value={ids} onChange={setIds} />
      <ErrorText error={err} />
      <button type="button" className="btn btn-primary btn-lg btn-block" disabled={!ids.length || busy} onClick={save}>
        {busy ? <span className="spin" /> : <Icon n="check" s={17} />}{t("Objekte übernehmen")}
      </button>
    </div>
  );
}

function StartShift({ onStarted, nav, cfg, onLogout, lastContact, me }: { onStarted: (s: any) => void; nav: Nav; cfg: Cfg; onLogout: () => void; lastContact?: { name: string; phone: string } | null; me?: any }) {
  useLang();
  // Profil mit Vor-/Nachname und Telefon → keine erneute Eingabe nötig (Server nimmt die Profildaten)
  const fromProfile = !!(me?.last_name && me?.phone);
  const [sites, setSites] = useState<{ id: number; code: string; name?: string | null }[]>([]);
  const [sitesLoaded, setSitesLoaded] = useState(false);
  const [q, setQ] = useState("");
  const [siteId, setSiteId] = useState<number | null>(null);
  const [name, setName] = useState(lastContact?.name ?? "");
  const [phone, setPhone] = useState(lastContact?.phone ?? "");
  const [touched, setTouched] = useState(false);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", hourCycle: "h23" }).formatToParts(serverNow()).find((x) => x.type === "hour")!.value);
  const [type, setType] = useState<"day" | "night">(hour >= 6 && hour < 18 ? "day" : "night");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api("GET", "/api/sites").then((r) => {
      setSites(r.sites); setSitesLoaded(true);
      let pre: string | null = null;
      try { pre = sessionStorage.getItem("ps_preselect_site"); sessionStorage.removeItem("ps_preselect_site"); } catch { /* egal */ }
      const hit = pre && r.sites.find((s: any) => s.code === pre);
      if (hit) setSiteId(hit.id);
    }).catch((e) => setErr(e.message));
  }, []);
  const filtered = useMemo(() => sites.filter((s) => (s.code + " " + siteName(s)).toLowerCase().includes(q.trim().toLowerCase())), [sites, q]);
  const many = sites.length > 30;                       // Suche nur bei sehr vielen Objekten
  const sel = sites.find((s) => s.id === siteId);
  const okName = fromProfile || nameOk(name), okPhone = fromProfile || phoneOk(phone);

  const start = async () => {
    setTouched(true);
    if (!siteId || !okName || !okPhone) return;
    setBusy(true); setErr(null);
    try {
      const r = await api("POST", "/api/shift/start", fromProfile ? { site_id: siteId, shift_type: type } : { site_id: siteId, shift_type: type, worker_name: name, worker_phone: phone });
      rememberSite(siteId); navigator.vibrate?.(60); onStarted(r.shift);
    }
    catch (e) { setErr(e instanceof OfflineErr ? t("Offline – Dienst wurde NICHT angemeldet. Bitte erneut versuchen.") : (e as Error).message); }
    finally { setBusy(false); }
  };
  const missing = !siteId ? t("Objekt wählen") : !okName ? t("Vor- und Nachname eingeben") : !okPhone ? t("Telefonnummer eingeben") : null;
  const greet = hour < 11 ? "Guten Morgen" : hour < 18 ? "Guten Tag" : "Guten Abend";

  return (
    <div className="screen">
      <header className="appbar">
        <img className="appbar-mark" src="/brand/shield.webp" alt="" aria-hidden />
        <div className="appbar-t"><h1>{t("Dienst anmelden")}</h1><span>{fDayLong(serverNow())}</span></div>
        <div className="appbar-r"><GuardMenu nav={nav} onLogout={onLogout} hasShift={false} /></div>
      </header>
      <main className="content">
        {fromProfile && (
          <section className="hello">
            <span className="avatar avatar-lg">{(me.first_name?.[0] ?? "?").toUpperCase()}{(me.last_name?.[0] ?? "").toUpperCase()}</span>
            <div><span className="hello-g">{t(greet)},</span><b>{me.first_name} {me.last_name}</b><small>{me.employee_no} · {me.phone}</small></div>
          </section>
        )}
        <section className="card">
          <h2 className="step"><span className="step-no">1</span>{t("Objekt")}{sel && <span className="step-chosen"><Icon n="check" s={14} />{siteName(sel)}</span>}</h2>
          {many && <div className="input-ic"><Icon n="search" s={17} /><input className="input" type="search" placeholder={t("Objekt suchen")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("Objekt suchen")} /></div>}
          {!sitesLoaded && <div className="site-grid cols-3">{Array.from({ length: 6 }, (_, i) => <div key={i} className="sk sk-site" />)}</div>}
          {groupSites(filtered).map((g) => (
            <div key={g.title} className="site-block" role="radiogroup" aria-label={tr(g.title)}>
              <div className="site-block-title">{tr(g.title)}</div>
              <div className={`site-grid cols-${gridCols(g.sites)}`}>{g.sites.map((s) => (
                <button key={s.id} role="radio" aria-checked={siteId === s.id} className={`site ${siteId === s.id ? "site-on" : ""} ${isGeneralSite(s.code) ? "site-wide" : ""}`} onClick={() => setSiteId(s.id)} data-code={s.code}>{siteName(s)}</button>
              ))}</div>
            </div>
          ))}
          {sitesLoaded && !filtered.length && sites.length > 0 && <Empty icon="building" title={t("Kein Objekt gefunden.")} />}
          {sitesLoaded && !sites.length && <ChooseOwnSites onDone={(list) => { setSites(list); if (list.length === 1) setSiteId(list[0].id); }} />}
        </section>
        {!fromProfile && <section className="card">
          <h2 className="step"><span className="step-no">2</span>{t("Ihre Angaben")}</h2>
          <label className="field"><span>{t("Vor- und Nachname")}</span>
            <input className={`input ${touched && !okName ? "input-bad" : ""}`} autoComplete="name" autoCapitalize="words" placeholder={t("z. B. Max Mustermann")} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => setTouched(true)} />
          </label>
          <label className="field"><span>{t("Telefonnummer")}</span>
            <input className={`input ${touched && !okPhone ? "input-bad" : ""}`} type="tel" inputMode="tel" autoComplete="tel" placeholder="0151 23456789" value={phone} onChange={(e) => setPhone(e.target.value)} onBlur={() => setTouched(true)} />
          </label>
          <p className="hint">{t("Die Leitstelle sieht Name und Nummer, um Sie bei einer offenen Meldung zu erreichen.")}</p>
        </section>}
        <section className="card">
          <h2 className="step"><span className="step-no">{fromProfile ? 2 : 3}</span>{t("Schicht")}</h2>
          <div className="shift-pick" role="radiogroup" aria-label={t("Schicht")}>
            {(["day", "night"] as const).map((x) => (
              <button key={x} role="radio" aria-checked={type === x} className={`shift-opt ${type === x ? "on" : ""}`} onClick={() => setType(x)}>
                <span className="shift-ic"><Icon n={x === "day" ? "sun" : "moon"} s={22} /></span>
                <b>{shiftTypeLabel(x)}</b>
                <small>{cfg.shift_windows[x][0]}–{cfg.shift_windows[x][1]}</small>
              </button>
            ))}
          </div>
        </section>
        <ErrorText error={err} />
      </main>
      {/* no objects yet: the own-choice block has its own save button – no start button until objects exist */}
      {!(sitesLoaded && !sites.length) && <footer className="bottom-bar">
        <button className="btn btn-primary btn-xl btn-block" disabled={busy} onClick={start}>
          {busy ? <span className="spin" /> : <Icon n="shieldCheck" s={20} />}
          {busy ? t("Wird gesendet…") : missing && touched ? missing : sel ? t("Dienst anmelden · {obj}", { obj: siteName(sel) }) : t("Dienst anmelden")}
        </button>
      </footer>}
    </div>
  );
}

// ───────────────────────── Aktiver Dienst ─────────────────────────

function Ring({ fraction, tone, children }: { fraction: number; tone: string; children: React.ReactNode }) {
  const R = 46, C = 2 * Math.PI * R;
  const f = Math.max(0, Math.min(1, fraction));
  return (
    <div className={`ring ring-${tone}`}>
      <svg viewBox="0 0 100 100" aria-hidden>
        <defs>
          <linearGradient id="ringG" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#F3D27A" /><stop offset="1" stopColor="#B8892C" /></linearGradient>
        </defs>
        <circle className="ring-track" cx="50" cy="50" r={R} />
        <circle className="ring-bar" cx="50" cy="50" r={R} strokeDasharray={C} strokeDashoffset={C * (1 - f)} transform="rotate(-90 50 50)" />
      </svg>
      <div className="ring-inner">{children}</div>
    </div>
  );
}

function ActiveShift({ shift, setShift, reload, nav, cfg, onLogout, stale, lastSync }:
  { shift: any; setShift: (s: any) => void; reload: () => void; nav: Nav; cfg: Cfg; onLogout: () => void; stale: boolean; lastSync: number | null }) {
  useLang();
  const now = useServerNow(250);
  const online = useOnline();
  const [send, setSend] = useState<"idle" | "sending" | "offline" | "error">("idle");
  const [msg, setMsg] = useState<string | null>(null);
  const [success, setSuccess] = useState<{ at: number; late: number; next: number } | null>(null);
  const pendingId = useRef<string | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [ending, setEnding] = useState(false);
  const [push, setPush] = useState<PushState | null>(null);
  const [sound, setSound] = usePref("sound", "1");
  const [hiddenAlarmFor, setHiddenAlarmFor] = useState<number | null>(null);
  const refreshPush = () => getPushState().then(setPush);
  useEffect(() => { refreshPush(); }, []);

  const site = shift.site_name || tr(siteLabel(shift.site_code));
  const due = shift.next_due_at as number;
  const interval = (shift.interval_min ?? 15) * MIN;
  const overdue = now >= due;
  const remaining = Math.min(due - now, interval);
  const soon = !overdue && remaining <= MIN;
  const tone = overdue ? "red" : soon ? "soon" : "gold";
  const showAlarm = overdue && hiddenAlarmFor !== due && send !== "sending";

  // Vorwarnung (1 min) und Alarm bei Fristende – je einmal pro Frist; danach alle 30 s Ton/Vibration, solange überfällig.
  const warned = useRef<number | null>(null), alerted = useRef<number | null>(null), lastBuzz = useRef(0);
  useEffect(() => {
    if (!isTimeSynced()) return;
    if (soon && warned.current !== due) { warned.current = due; navigator.vibrate?.(150); if (sound === "1") beep("soft"); }
    if (overdue && alerted.current !== due) {
      alerted.current = due; lastBuzz.current = Date.now();
      navigator.vibrate?.([500, 200, 500, 200, 500]); if (sound === "1") beep();
      (navigator as any).setAppBadge?.(1).catch?.(() => {});
      if (document.visibilityState !== "visible" && push?.kind !== "on") localNotify(t("Meldung fällig · {obj}", { obj: site }), t("{n} Minuten sind um. Bitte bestätigen.", { n: shift.interval_min ?? 15 }));
    } else if (overdue && document.visibilityState === "visible" && Date.now() - lastBuzz.current > 30_000) {
      lastBuzz.current = Date.now(); navigator.vibrate?.([400, 150, 400]); if (sound === "1") beep();
    }
  }, [now]);
  useEffect(() => { document.title = overdue ? `⚠ ${t("Überfällig")} · ${BRAND}` : `${mmss(remaining)} · ${BRAND}`; }, [Math.floor(now / 1000)]);
  useEffect(() => () => { document.title = BRAND; }, []);

  const checkin = async () => {
    if (send === "sending") return;                        // Doppeltipp abfangen
    pendingId.current ??= newRequestId();                  // bei Wiederholung dieselbe ID → Server zählt nur einmal
    setSend("sending"); setMsg(null);
    try {
      const r = await api("POST", "/api/shift/checkin", { request_id: pendingId.current });
      pendingId.current = null;
      setShift(r.shift); setSend("idle");
      setSuccess({ at: r.checkin.checked_at, late: r.checkin.overdue_ms, next: r.shift.next_due_at });
      navigator.vibrate?.(80);
      (navigator as any).clearAppBadge?.().catch?.(() => {});
      navigator.serviceWorker?.getRegistration().then((reg) => reg?.getNotifications({ tag: "prosafe-due" }).then((ns) => ns.forEach((n) => n.close()))).catch(() => {});
      setTimeout(() => setSuccess((s) => (s && s.at === r.checkin.checked_at ? { ...s, at: -s.at } : s)), 2200); // großes Häkchen ausblenden
    } catch (e) {
      if (e instanceof OfflineErr) { setSend("offline"); return; }
      pendingId.current = null; setSend("error");
      setMsg((e as Error).message);
      reload();
    }
  };

  const endShift = async () => {
    setEnding(true);
    try { await api("POST", `/api/shift/${shift.id}/end`); (navigator as any).clearAppBadge?.().catch?.(() => {}); setShift(null); nav("/schichten"); }
    catch (e) { setMsg(e instanceof OfflineErr ? t("Offline – Dienst wurde NICHT abgemeldet.") : (e as Error).message); setConfirmEnd(false); }
    finally { setEnding(false); }
  };

  const bigCheck = success && success.at > 0;

  return (
    <div className={`screen guard state-${tone}`}>
      <header className="appbar appbar-guard">
        <div className="appbar-t">
          <h1>{site}</h1>
          <span><Icon n={shift.shift_type === "night" ? "moon" : "sun"} s={13} />{shiftTypeLabel(shift.shift_type)} · {t("seit {t}", { t: fTime(shift.started_at) })}</span>
        </div>
        <span className={`badge badge-lg ${overdue ? "badge-danger" : "badge-success"}`}><i className="dot" /><span className="badge-t">{overdue ? t("Überfällig") : t("Im Dienst")}</span></span>
        <GuardMenu nav={nav} onLogout={onLogout} hasShift />
      </header>

      <main className="content guard-main">
        {(!online || stale) && <div className="alert alert-warning" role="status"><Icon n="wifiOff" s={16} /><span>{t("Offline · Uhr läuft mit der letzten Serverzeit weiter.")}{lastSync ? ` (${fTime(lastSync)})` : ""}</span></div>}


        <section className="clock-wrap" aria-live="polite">
          <Ring fraction={overdue ? 1 : remaining / interval} tone={tone}>
            {overdue ? (
              <>
                <div className="clock-label">{t("Überfällig seit")}</div>
                <div className="clock-digits" data-testid="clock">{hhmmss(now - due)}</div>
                <div className="clock-sub">{t("Frist war {t}", { t: fTime(due) })}</div>
              </>
            ) : (
              <>
                <div className="clock-label">{soon ? t("Gleich fällig") : t("Nächste Meldung in")}</div>
                <div className="clock-digits" data-testid="clock">{mmss(remaining)}</div>
                <div className="clock-sub">{t("um {t}", { t: fTime(due) })}</div>
              </>
            )}
          </Ring>
        </section>

        <button className={`btn-checkin ${overdue ? "pulse" : ""}`} disabled={send === "sending"} onClick={checkin} data-testid="checkin">
          <span className="btn-checkin-ic">{send === "sending" ? <span className="spin spin-lg" /> : <Icon n="check" s={30} />}</span>
          <span className="btn-checkin-t"><b>{send === "sending" ? t("Wird gesendet…") : t("Ich bin in Ordnung")}</b>
            {!overdue && send !== "sending" && <small>{t("jederzeit möglich · Frist {t}", { t: fTime(due) })}</small>}</span>
        </button>

        {send === "offline" && !showAlarm && <OfflineBanner onRetry={checkin} />}
        {send === "error" && <ErrorText error={msg} />}
        {send === "idle" && success && !overdue && (
          <div className="alert alert-success" role="status"><Icon n="checkCircle" s={16} /><span>{t("Bestätigt um {t}", { t: fTime(Math.abs(success.at)) })} · {success.late > 0 ? t("{x} verspätet", { x: fLate(success.late).slice(1) }) : t("pünktlich")}</span></div>
        )}

        <div className="stat-row">
          <div><span>{t("Letzte Meldung")}</span><b>{shift.last_checkin_at ? fTime(shift.last_checkin_at) : "–"}</b></div>
          <div><span>{t("Nächste Frist")}</span><b>{fTime(due)}</b></div>
          <div><span>{t("Intervall")}</span><b>{t("{n} min", { n: shift.interval_min ?? 15 })}</b></div>
        </div>

        {/* below the main action: it appears after an async push check and must not push the clock/button down */}
        {push && push.kind !== "on" && !(window as any).__PROSAFE_DEMO__ && <ReminderSetup push={push} cfg={cfg} onChange={refreshPush} />}

        <div className="toggle-row" role="group">
          <button className={`toggle ${push?.kind === "on" ? "on" : ""}`} onClick={() => nav("/benachrichtigungen")}>
            <Icon n={push?.kind === "on" ? "bell" : "bellOff"} s={18} /><span>{t("Erinnerung")}</span><b>{push?.kind === "on" ? t("an") : t("aus")}</b>
          </button>
          <button className={`toggle ${sound === "1" ? "on" : ""}`} aria-pressed={sound === "1"} onClick={() => { const n = sound === "1" ? "0" : "1"; setSound(n); if (n === "1") beep(); }}>
            <Icon n={sound === "1" ? "volume" : "volumeOff"} s={18} /><span>{t("Ton")}</span><b>{sound === "1" ? t("an") : t("aus")}</b>
          </button>
        </div>

        <div className="tile-row">
          <button className="tile" onClick={() => nav("/meldung/neu")}><span className="tile-ic tile-ic-warn"><Icon n="violation" s={20} /></span>{t("Vorkommnis melden")}</button>
          <button className="tile" onClick={() => nav(`/uebergabe/${shift.site_id}`)}><span className="tile-ic"><Icon n="notebook" s={20} /></span>{t("Schichtübergabe")}</button>
        </div>
        <button className="btn btn-danger-outline btn-lg btn-block" onClick={() => setConfirmEnd(true)}><Icon n="logout" s={18} />{t("Dienst abmelden")}</button>
        {msg && send !== "error" && <ErrorText error={msg} />}
      </main>

      {showAlarm && (
        <div className="alarm" role="alertdialog" aria-modal="true" aria-labelledby="alarm-t">
          <div className="alarm-top">
            <div className="alarm-site"><Icon n="mapPin" s={16} />{site}</div>
            <h2 id="alarm-t"><Icon n="siren" s={26} />{t("{n} Minuten sind um", { n: shift.interval_min ?? 15 })}</h2>
            <div className="alarm-label">{t("Überfällig seit")}</div>
            <div className="alarm-digits">{hhmmss(now - due)}</div>
          </div>
          <button className="alarm-btn" onClick={checkin} data-testid="alarm-checkin"><Icon n="check" s={64} /><span>{t("Ich bin in Ordnung")}</span></button>
          {send === "offline" && <OfflineBanner onRetry={checkin} />}
          <div className="alarm-foot">
            <button className="alarm-link" onClick={() => nav("/meldung/neu")}>{t("Vorkommnis melden")}</button>
            <button className="alarm-link" onClick={() => setHiddenAlarmFor(due)}>{t("Ausblenden")}</button>
          </div>
          <p className="alarm-note">{t("Bei akuter Gefahr: Notruf 112. Die App ersetzt keinen Notruf.")}</p>
        </div>
      )}

      {bigCheck && (
        <div className="success" role="status" onClick={() => setSuccess({ ...success!, at: -success!.at })}>
          <div className="success-check"><Icon n="check" s={64} /></div>
          <div className="success-t">{t("Bestätigt")}</div>
          <div className="success-s">{t("Nächste Meldung um {t}", { t: fTime(success!.next) })}</div>
        </div>
      )}

      {confirmEnd && (
        <Dialog title={t("Dienst abmelden?")} onClose={() => setConfirmEnd(false)}
          actions={<>
            <button className="btn btn-secondary" onClick={() => setConfirmEnd(false)}>{t("Abbrechen")}</button>
            <button className="btn btn-danger" disabled={ending} onClick={endShift}>{ending ? t("Wird gesendet…") : t("Ja, Dienst beenden")}</button>
          </>}>
          <p>{t("Objekt")} <strong>{site}</strong>, {shiftTypeLabel(shift.shift_type)}.</p>
          <p>{t("Ende wird mit der aktuellen Serverzeit gespeichert. Danach keine Meldefristen und Erinnerungen mehr.")}</p>
        </Dialog>
      )}
    </div>
  );
}

function OfflineBanner({ onRetry }: { onRetry: () => void }) {
  useLang();
  return (
    <div className="alert alert-danger alert-col" role="alert">
      <strong><Icon n="wifiOff" s={16} />{t("Offline · Bestätigung nicht übermittelt")}</strong>
      <span>{t("Die Meldung zählt erst, wenn der Server sie erhält – mit der Uhrzeit des Eingangs.")}</span>
      <button className="btn btn-secondary" onClick={onRetry}><Icon n="refresh" s={16} />{t("Erneut senden")}</button>
    </div>
  );
}

/** Große, verständliche Karte: Erinnerung einschalten (oder erklären, warum es nicht geht). */
function ReminderSetup({ push, cfg, onChange }: { push: PushState; cfg: Cfg; onChange: () => void }) {
  useLang();
  const install = useInstall();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const enable = async () => {
    setBusy(true); setErr(null);
    try { await enablePush(cfg.vapid_public_key!); } catch (e) { setErr((e as Error).message); }
    setBusy(false); onChange();
  };
  let body: React.ReactNode;
  if (push.kind === "off" && cfg.vapid_public_key) {
    body = <>
      <p>{t("Handy meldet sich, wenn die Meldezeit abläuft – auch bei gesperrtem Display.")}</p>
      <button className="btn btn-primary btn-block" disabled={busy} onClick={enable}>{busy ? <span className="spin" /> : <Icon n="bell" s={18} />}{busy ? t("Wird eingerichtet…") : t("Erinnerung einschalten")}</button>
    </>;
  } else if (push.kind === "unsupported" && isIOS() && !isStandalone()) {
    body = <>
      <p>{t("Auf dem iPhone geht das nur mit der installierten App:")}</p>
      <ol className="howto"><li>{t("Unten auf „Teilen“ tippen")}</li><li>{t("„Zum Home-Bildschirm“ wählen")}</li><li>{t("Die App vom Home-Bildschirm öffnen und hier einschalten")}</li></ol>
    </>;
  } else if (push.kind === "denied") {
    body = <p>{t("Benachrichtigungen sind für diese Seite blockiert. In den Browser-/Telefoneinstellungen für diese App erlauben, dann neu laden.")}</p>;
  } else {
    body = <p>{t(push.text)} {t("Bis dahin: App geöffnet lassen, Ton an.")}</p>;
  }
  return (
    <section className="card card-warn reminder" aria-label={t("Erinnerung einrichten")}>
      <h2><span className="reminder-ic"><Icon n="bellOff" s={18} /></span>{t("Erinnerung ist aus")}</h2>
      {body}
      {install.canPrompt && <button className="btn btn-secondary btn-block" onClick={install.prompt}><Icon n="install" s={16} />{t("App installieren")}</button>}
      <ErrorText error={err} />
    </section>
  );
}
