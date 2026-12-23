import { useEffect, useMemo, useRef, useState } from "react";
import { api, OfflineErr, newRequestId, serverNow, isTimeSynced } from "../api";
import { fTime, mmss, hhmmss, fLate, shiftTypeLabel } from "../format";
import { Dialog, ErrorText, useServerNow, usePoll, useOnline, beep } from "../ui";
import { getPushState, enablePush, localNotify, type PushState } from "../push";
import { usePref, rememberSite, applyTheme, useInstall, isIOS, isStandalone } from "../prefs";
import { siteLabel, groupSites, gridCols, isGeneralSite } from "../../../server/lib/sites";
import { BRAND, MARK_URL } from "../brand";
import type { Nav, Cfg } from "../main";

const MIN = 60_000;

// ───────────────────────── Startseite Mitarbeiter ─────────────────────────

export function GuardHome({ nav, cfg, onLogout, me }: { nav: Nav; cfg: Cfg; onLogout: () => void; me?: any }) {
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

  if (shift === undefined) return <div className="screen center"><p className="muted">{loadErr === "offline" ? "Offline – keine Verbindung zum Server." : loadErr ?? "Lade…"}</p></div>;
  return shift
    ? <ActiveShift shift={shift} setShift={setShift} reload={load} nav={nav} cfg={cfg} onLogout={onLogout} stale={!!loadErr} lastSync={lastSync} />
    : <StartShift onStarted={setShift} nav={nav} cfg={cfg} onLogout={onLogout} lastContact={lastContact} me={me} />;
}

// ───────────────────────── Menü ─────────────────────────

function GuardMenu({ nav, onLogout, hasShift }: { nav: Nav; onLogout: () => void; hasShift: boolean }) {
  const [open, setOpen] = useState(false);
  const [confirmOut, setConfirmOut] = useState(false);
  const [theme, setTheme] = usePref("theme", "auto");
  const themes: [string, string][] = [["auto", "Automatisch"], ["light", "Hell"], ["dark", "Dunkel (Nacht)"]];
  return (
    <>
      <button className="icon-btn" aria-label="Menü" onClick={() => setOpen(true)}>☰</button>
      {open && (
        <div className="overlay" onClick={() => setOpen(false)}>
          <nav className="sheet" onClick={(e) => e.stopPropagation()} aria-label="Menü">
            <div className="sheet-grip" aria-hidden />
            <button className="sheet-item" onClick={() => nav("/statistik")}><span>📊</span>Meine Statistik</button>
            <button className="sheet-item" onClick={() => nav("/posteingang")}><span>📨</span>Benachrichtigungen</button>
            <button className="sheet-item" onClick={() => nav("/schichten")}><span>🕘</span>Meine Schichten</button>
            <button className="sheet-item" onClick={() => nav("/meldungen")}><span>📋</span>Meine Meldungen</button>
            <button className="sheet-item" onClick={() => nav("/benachrichtigungen")}><span>🔔</span>Erinnerungen &amp; Push</button>
            <div className="sheet-group" role="radiogroup" aria-label="Darstellung">
              <span className="sheet-label">Darstellung</span>
              <div className="segmented small-seg">
                {themes.map(([v, l]) => (
                  <button key={v} role="radio" aria-checked={theme === v} className={theme === v ? "seg seg-on" : "seg"} onClick={() => { setTheme(v); applyTheme(v); }}>{l}</button>
                ))}
              </div>
            </div>
            <button className="sheet-item" onClick={() => nav("/passwort")}><span>🔑</span>Passwort ändern</button>
            <button className="sheet-item sheet-danger" onClick={() => { setOpen(false); if (hasShift) setConfirmOut(true); else onLogout(); }}><span>⎋</span>Ausloggen</button>
            <button className="sheet-item muted" onClick={() => setOpen(false)}>Schließen</button>
          </nav>
        </div>
      )}
      {confirmOut && (
        <Dialog title="Dienst läuft weiter" tone="danger" onClose={() => setConfirmOut(false)}
          actions={<>
            <button className="btn btn-secondary" onClick={() => setConfirmOut(false)}>Abbrechen</button>
            <button className="btn btn-danger" onClick={onLogout}>Trotzdem ausloggen</button>
          </>}>
          <p><strong>Ausloggen beendet Ihren Dienst nicht.</strong></p>
          <p>Die Meldefristen laufen weiter. Ohne Meldung zeigt die Leitstelle Sie als <strong>„Überfällig“</strong>. Erinnerungen kommen dann nicht mehr auf dieses Gerät.</p>
          <p>Zum Beenden des Dienstes: „Dienst abmelden“.</p>
        </Dialog>
      )}
    </>
  );
}

// ───────────────────────── Dienst anmelden ─────────────────────────

const nameOk = (s: string) => /^\S{2,}( \S+)* \S{2,}$/.test(s.trim().replace(/\s+/g, " "));
const phoneOk = (s: string) => /^\+?[\d ()/-]+$/.test(s.trim()) && s.replace(/\D/g, "").length >= 6 && s.replace(/\D/g, "").length <= 20;

function StartShift({ onStarted, nav, cfg, onLogout, lastContact, me }: { onStarted: (s: any) => void; nav: Nav; cfg: Cfg; onLogout: () => void; lastContact?: { name: string; phone: string } | null; me?: any }) {
  // Profil mit Vor-/Nachname und Telefon → keine erneute Eingabe nötig (Server nimmt die Profildaten)
  const fromProfile = !!(me?.last_name && me?.phone);
  const [sites, setSites] = useState<{ id: number; code: string }[]>([]);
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
  const filtered = useMemo(() => sites.filter((s) => s.code.toLowerCase().includes(q.trim().toLowerCase())), [sites, q]);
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
    catch (e) { setErr(e instanceof OfflineErr ? "Offline – Dienst wurde NICHT angemeldet. Bitte erneut versuchen." : (e as Error).message); }
    finally { setBusy(false); }
  };
  const SiteBtn = ({ s }: { s: { id: number; code: string } }) => (
    <button role="radio" aria-checked={siteId === s.id} className={`site ${siteId === s.id ? "site-on" : ""} ${isGeneralSite(s.code) ? "site-wide" : ""}`} onClick={() => setSiteId(s.id)} data-code={s.code}>{siteLabel(s.code)}</button>
  );
  const missing = !siteId ? "Objekt wählen" : !okName ? "Vor- und Nachname eingeben" : !okPhone ? "Telefonnummer eingeben" : null;

  return (
    <div className="screen">
      <header className="topbar"><img className="brand-img" src={MARK_URL} alt="" aria-hidden /><h1>Dienst anmelden</h1><div className="topbar-right"><GuardMenu nav={nav} onLogout={onLogout} hasShift={false} /></div></header>
      <main className="content">
        <section className="card">
          <h2 className="label"><span className="step-no">1</span> Objekt {sel && <span className="chosen">{siteLabel(sel.code)}</span>}</h2>
          {many && (
            <input className="input input-search" type="search" inputMode="search" autoCapitalize="characters" placeholder="🔍  Objekt suchen" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Objekt suchen" />
          )}
          {groupSites(filtered).map((g) => (
            <div key={g.title} className="site-block" role="radiogroup" aria-label={g.title}>
              <div className={`site-block-title ${g.title.endsWith("allgemein") ? "title-bar" : ""}`}>{g.title}</div>
              <div className={`site-grid cols-${gridCols(g.sites)}`}>{g.sites.map((s) => <SiteBtn key={s.id} s={s} />)}</div>
            </div>
          ))}
          {!filtered.length && <p className="muted">{!sitesLoaded ? "Objekte werden geladen…" : sites.length ? "Kein Objekt gefunden." : "Ihnen ist noch kein Objekt zugewiesen. Bitte an die Leitstelle wenden."}</p>}
        </section>
        {fromProfile ? (
          <section className="card card-me"><div className="me-line"><span className="me-av">{(me.first_name?.[0] ?? "?").toUpperCase()}</span><div><b>{me.first_name} {me.last_name}</b><div className="muted small">{me.employee_no} · {me.phone}</div></div></div></section>
        ) : <section className="card">
          <h2 className="label"><span className="step-no">2</span> Ihre Angaben</h2>
          <label className="field"><span>Vor- und Nachname</span>
            <input className={`input ${touched && !okName ? "input-bad" : ""}`} autoComplete="name" autoCapitalize="words" placeholder="z. B. Max Mustermann" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => setTouched(true)} />
          </label>
          <label className="field"><span>Telefonnummer</span>
            <input className={`input ${touched && !okPhone ? "input-bad" : ""}`} type="tel" inputMode="tel" autoComplete="tel" placeholder="z. B. 0151 23456789" value={phone} onChange={(e) => setPhone(e.target.value)} onBlur={() => setTouched(true)} />
          </label>
          <p className="muted small">Die Leitstelle sieht Name und Nummer, um Sie bei einer offenen Meldung zu erreichen.</p>
        </section>}
        <section className="card">
          <h2 className="label"><span className="step-no">{fromProfile ? 2 : 3}</span> Schicht</h2>
          <div className="segmented" role="radiogroup" aria-label="Schicht">
            {(["day", "night"] as const).map((t) => (
              <button key={t} role="radio" aria-checked={type === t} className={type === t ? "seg seg-big seg-on" : "seg seg-big"} onClick={() => setType(t)}>
                <span className="seg-icon" aria-hidden>{t === "day" ? "☀" : "☾"}</span>
                <span className="seg-title">{shiftTypeLabel(t)}</span>
                <span className="seg-sub">{cfg.shift_windows[t][0]}–{cfg.shift_windows[t][1]}</span>
              </button>
            ))}
          </div>
        </section>
        <ErrorText error={err} />
      </main>
      <footer className="bottom-bar">
        <button className="btn btn-primary btn-xl" disabled={busy} onClick={start}>
          {busy ? "Wird gesendet…" : missing && touched ? missing : sel ? `Dienst anmelden · ${siteLabel(sel.code)}` : "Dienst anmelden"}
        </button>
      </footer>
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
        <circle className="ring-track" cx="50" cy="50" r={R} />
        <circle className="ring-bar" cx="50" cy="50" r={R} strokeDasharray={C} strokeDashoffset={C * (1 - f)} transform="rotate(-90 50 50)" />
      </svg>
      <div className="ring-inner">{children}</div>
    </div>
  );
}

function ActiveShift({ shift, setShift, reload, nav, cfg, onLogout, stale, lastSync }:
  { shift: any; setShift: (s: any) => void; reload: () => void; nav: Nav; cfg: Cfg; onLogout: () => void; stale: boolean; lastSync: number | null }) {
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

  const due = shift.next_due_at as number;
  const interval = (shift.interval_min ?? 15) * MIN;
  const overdue = now >= due;
  const remaining = Math.min(due - now, interval);
  const soon = !overdue && remaining <= MIN;
  const tone = overdue ? "red" : soon ? "soon" : "amber";
  const showAlarm = overdue && hiddenAlarmFor !== due && send !== "sending";

  // Vorwarnung (1 min) und Alarm bei 15:00 – je einmal pro Frist; danach alle 30 s Ton/Vibration, solange überfällig.
  const warned = useRef<number | null>(null), alerted = useRef<number | null>(null), lastBuzz = useRef(0);
  useEffect(() => {
    if (!isTimeSynced()) return;
    if (soon && warned.current !== due) { warned.current = due; navigator.vibrate?.(150); }
    if (overdue && alerted.current !== due) {
      alerted.current = due; lastBuzz.current = Date.now();
      navigator.vibrate?.([500, 200, 500, 200, 500]); if (sound === "1") beep();
      (navigator as any).setAppBadge?.(1).catch?.(() => {});
      if (document.visibilityState !== "visible" && push?.kind !== "on") localNotify("⏰ Meldung fällig · " + siteLabel(shift.site_code), `${shift.interval_min ?? 15} Minuten sind um. Bitte bestätigen.`);
    } else if (overdue && document.visibilityState === "visible" && Date.now() - lastBuzz.current > 30_000) {
      lastBuzz.current = Date.now(); navigator.vibrate?.([400, 150, 400]); if (sound === "1") beep();
    }
  }, [now]);
  useEffect(() => { document.title = overdue ? `⚠ Überfällig · ${BRAND}` : `${mmss(remaining)} · ${BRAND}`; }, [Math.floor(now / 1000)]);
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
    catch (e) { setMsg(e instanceof OfflineErr ? "Offline – Dienst wurde NICHT abgemeldet." : (e as Error).message); setConfirmEnd(false); }
    finally { setEnding(false); }
  };

  const bigCheck = success && success.at > 0;

  return (
    <div className={`screen guard state-${tone}`}>
      <header className="topbar topbar-guard">
        <div className="tb-site">
          <span className="tb-code">{siteLabel(shift.site_code)}</span>
          <span className="tb-meta">{shift.user_name} · {shift.shift_type === "night" ? "☾" : "☀"} {shiftTypeLabel(shift.shift_type)} · seit {fTime(shift.started_at)}</span>
        </div>
        <span className={`status-chip chip-${overdue ? "red" : "green"}`}>{overdue ? "⚠ Überfällig" : "● Im Dienst"}</span>
        <GuardMenu nav={nav} onLogout={onLogout} hasShift />
      </header>

      <main className="content guard-main">
        {(!online || stale) && <div className="banner banner-amber" role="status">📡 Offline · Uhr läuft mit der letzten Serverzeit{lastSync ? ` (${fTime(lastSync)})` : ""} weiter.</div>}

        {push && push.kind !== "on" && !(window as any).__PROSAFE_DEMO__ && <ReminderSetup push={push} cfg={cfg} onChange={refreshPush} />}

        <div className="quick-toggles" role="group" aria-label="Schnelleinstellungen">
          <button className={`qt ${push?.kind === "on" ? "qt-on" : "qt-off"}`} onClick={() => nav("/benachrichtigungen")}>
            <span className="qt-i">{push?.kind === "on" ? "🔔" : "🔕"}</span><span className="qt-l">Erinnerung</span><span className="qt-s">{push?.kind === "on" ? "an" : "aus"}</span>
          </button>
          <button className={`qt ${sound === "1" ? "qt-on" : "qt-off"}`} aria-pressed={sound === "1"} onClick={() => { const n = sound === "1" ? "0" : "1"; setSound(n); if (n === "1") beep(); }}>
            <span className="qt-i">{sound === "1" ? "🔊" : "🔇"}</span><span className="qt-l">Ton</span><span className="qt-s">{sound === "1" ? "an" : "aus"}</span>
          </button>
        </div>

        <section className="clock-wrap" aria-live="polite">
          <Ring fraction={overdue ? 1 : remaining / interval} tone={tone}>
            {overdue ? (
              <>
                <div className="clock-label">⚠ Überfällig seit</div>
                <div className="clock-digits" data-testid="clock">{hhmmss(now - due)}</div>
                <div className="clock-sub">Frist war {fTime(due)}</div>
              </>
            ) : (
              <>
                <div className="clock-label">{soon ? "Gleich fällig" : "Nächste Meldung in"}</div>
                <div className="clock-digits" data-testid="clock">{mmss(remaining)}</div>
                <div className="clock-sub">um {fTime(due)} Uhr</div>
              </>
            )}
          </Ring>
        </section>

        <div className="main-action">
          <button className={`btn btn-ok btn-huge ${overdue ? "pulse" : ""}`} disabled={send === "sending"} onClick={checkin} data-testid="checkin">
          {send === "sending" ? "Wird gesendet…" : overdue ? "✓ Ich bin in Ordnung" : <span className="btn-wait"><span>✓ Ich bin in Ordnung</span><small>jederzeit möglich · Frist {fTime(due)} Uhr</small></span>}
          </button>

        </div>

        <div className="times">
          <div><span className="muted">Letzte Meldung</span><strong>{shift.last_checkin_at ? fTime(shift.last_checkin_at) : "–"}</strong></div>
          <div><span className="muted">Nächste Frist</span><strong>{fTime(due)}</strong></div>
        </div>

        {send === "offline" && !showAlarm && <OfflineBanner onRetry={checkin} />}
        {send === "error" && <ErrorText error={msg} />}
        {send === "idle" && success && !overdue && (
          <div className="banner banner-green" role="status">✓ Bestätigt um {fTime(Math.abs(success.at))} Uhr{success.late > 0 ? ` · ${fLate(success.late).slice(1)} verspätet` : " · pünktlich"}</div>
        )}

        <div className="actions-row">
          <button className="btn btn-secondary btn-lg btn-tile" onClick={() => nav("/meldung/neu")}><span className="tile-icon">⚠</span>Vorkommnis melden</button>
          <button className="btn btn-secondary btn-lg btn-tile" onClick={() => nav(`/uebergabe/${shift.site_id}`)}><span className="tile-icon">📝</span>Schichtübergabe</button>
        </div>
        <button className="btn btn-danger-outline btn-lg" onClick={() => setConfirmEnd(true)}>Dienst abmelden</button>
        {msg && send !== "error" && <ErrorText error={msg} />}
      </main>

      {showAlarm && (
        <div className="alarm" role="alertdialog" aria-modal="true" aria-labelledby="alarm-t">
          <div className="alarm-top">
            <div className="alarm-site">{siteLabel(shift.site_code)}</div>
            <h2 id="alarm-t">⏰ {shift.interval_min ?? 15} Minuten sind um</h2>
            <div className="alarm-label">Überfällig seit</div>
            <div className="alarm-digits">{hhmmss(now - due)}</div>
          </div>
          <button className="alarm-btn" onClick={checkin} data-testid="alarm-checkin">✓<span>Ich bin in Ordnung</span></button>
          {send === "offline" && <OfflineBanner onRetry={checkin} />}
          <div className="alarm-foot">
            <button className="alarm-link" onClick={() => nav("/meldung/neu")}>Vorkommnis melden</button>
            <button className="alarm-link" onClick={() => setHiddenAlarmFor(due)}>Ausblenden</button>
          </div>
          <p className="alarm-note">Bei akuter Gefahr: Notruf 112. Die App ersetzt keinen Notruf.</p>
        </div>
      )}

      {bigCheck && (
        <div className="success" role="status" onClick={() => setSuccess({ ...success!, at: -success!.at })}>
          <div className="success-check">✓</div>
          <div className="success-t">Bestätigt</div>
          <div className="success-s">Nächste Meldung um {fTime(success!.next)} Uhr</div>
        </div>
      )}

      {confirmEnd && (
        <Dialog title="Dienst abmelden?" onClose={() => setConfirmEnd(false)}
          actions={<>
            <button className="btn btn-secondary" onClick={() => setConfirmEnd(false)}>Abbrechen</button>
            <button className="btn btn-danger" disabled={ending} onClick={endShift}>{ending ? "Wird gesendet…" : "Ja, Dienst beenden"}</button>
          </>}>
          <p>Objekt <strong>{siteLabel(shift.site_code)}</strong>, {shiftTypeLabel(shift.shift_type)}.</p>
          <p>Ende wird mit der aktuellen Serverzeit gespeichert. Danach keine Meldefristen und Erinnerungen mehr.</p>
        </Dialog>
      )}
    </div>
  );
}

function OfflineBanner({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="banner banner-red" role="alert">
      <strong>Offline · Bestätigung nicht übermittelt</strong>
      <span>Die Meldung zählt erst, wenn der Server sie erhält – mit der Uhrzeit des Eingangs.</span>
      <button className="btn btn-secondary" onClick={onRetry}>Erneut senden</button>
    </div>
  );
}

/** Große, verständliche Karte: Erinnerung nach 15 Minuten einschalten (oder erklären, warum es nicht geht). */
function ReminderSetup({ push, cfg, onChange }: { push: PushState; cfg: Cfg; onChange: () => void }) {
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
      <p>Handy meldet sich, wenn die Meldezeit abläuft – auch bei gesperrtem Display.</p>
      <button className="btn btn-primary" disabled={busy} onClick={enable}>{busy ? "Wird eingerichtet…" : "🔔 Erinnerung einschalten"}</button>
    </>;
  } else if (push.kind === "unsupported" && isIOS() && !isStandalone()) {
    body = <>
      <p>Auf dem iPhone geht das nur mit der installierten App:</p>
      <ol className="howto"><li>Unten auf <strong>Teilen</strong> <span aria-hidden>⬆︎</span> tippen</li><li><strong>„Zum Home-Bildschirm“</strong> wählen</li><li>Die App vom Home-Bildschirm öffnen und hier einschalten</li></ol>
    </>;
  } else if (push.kind === "denied") {
    body = <p>Benachrichtigungen sind für diese Seite blockiert. In den Browser-/Telefoneinstellungen für diese App erlauben, dann neu laden.</p>;
  } else {
    body = <p>{push.text} Bis dahin: App geöffnet lassen, Ton an.</p>;
  }
  return (
    <section className="card reminder-card" aria-label="Erinnerung einrichten">
      <h2>🔕 Erinnerung ist aus</h2>
      {body}
      {install.canPrompt && <button className="btn btn-secondary" onClick={install.prompt}>📲 App installieren</button>}
      <ErrorText error={err} />
    </section>
  );
}
