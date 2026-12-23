import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import { api, ApiErr, OfflineErr, setUnauthorizedHandler } from "./api";
import { ErrorText, TopBar } from "./ui";
import { GuardHome } from "./screens/shift";
import { MyShifts, IncidentForm, MyIncidents, IncidentView, Handover, NotificationsScreen } from "./screens/guard";
import { LeitstelleShell } from "./ls/shell";
import { MyStats, MyInbox, Pending } from "./screens/me";
import { t, useLang, setLang, getLang } from "./i18n";
import { BRAND_FULL, LOGO_URL, LOGO_WHITE_URL } from "./brand";
import { SITE_CODES, groupSites, siteLabel, gridCols, isGeneralSite } from "../../server/lib/sites";
import "./styles.css";
import "./lion.css";

export type Nav = (path: string) => void;
export interface Cfg { demo: boolean; vapid_public_key: string | null; shift_windows: { day: [string, string]; night: [string, string] }; checkin_interval_min: number; self_registration?: boolean }

const getPath = () => location.hash.replace(/^#/, "") || "/";

function App() {
  useLang();
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [totpReq, setTotpReq] = useState(false);
  const [cfgErr, setCfgErr] = useState(false);
  const [user, setUser] = useState<any | undefined>(undefined);
  const [path, setPath] = useState(getPath());
  const nav: Nav = (p) => { location.hash = p; };

  useEffect(() => {
    const h = () => setPath(getPath());
    addEventListener("hashchange", h);
    setUnauthorizedHandler(() => setUser(null));
    api("GET", "/api/config").then(setCfg).catch(() => setCfgErr(true));
    api("GET", "/api/me").then((r) => { setUser(r.user); setTotpReq(!!r.totp_setup_required); }).catch(() => setUser(null));
    return () => removeEventListener("hashchange", h);
  }, []);

  if (cfgErr) return <NoServer />;
  if (!cfg || user === undefined) return <div className="screen center"><p className="muted">{t("Wird geladen…")}</p></div>;
  const refreshMe = () => api("GET", "/api/me").then((r) => { setUser(r.user); setTotpReq(!!r.totp_setup_required); }).catch(() => setUser(null));

  const logout = async () => { await api("POST", "/api/auth/logout").catch(() => {}); setUser(null); nav("/"); };
  let screen;
  if (!user) screen = <Login cfg={cfg} onLogin={(u) => { setUser(u); refreshMe(); nav(u.role === "admin" ? "/ls" : "/"); }} />;
  else if (user.must_change_pw) screen = <ChangePassword forced onDone={() => { setUser({ ...user, must_change_pw: 0 }); refreshMe(); }} />;
  else if (user.role === "admin") screen = path === "/passwort" ? <ChangePassword onDone={() => nav("/ls/profile")} />
    : <LeitstelleShell user={user} path={path.startsWith("/ls") ? path : "/ls"} nav={nav} onLogout={logout} onChangePw={() => nav("/passwort")} totpRequired={totpReq} />;
  else if (user.status === "pending") screen = <Pending me={user} onLogout={logout} onRefresh={refreshMe} />;
  else {
    let m;
    if (path === "/schichten") screen = <MyShifts nav={nav} />;
    else if (path === "/meldungen") screen = <MyIncidents nav={nav} />;
    else if (path === "/meldung/neu") screen = <IncidentForm nav={nav} />;
    else if ((m = path.match(/^\/meldung\/(\d+)$/))) screen = <IncidentView id={+m[1]} back={() => nav("/meldungen")} />;
    else if ((m = path.match(/^\/uebergabe\/(\d+)$/))) screen = <Handover siteId={+m[1]} nav={nav} />;
    else if (path === "/benachrichtigungen") screen = <NotificationsScreen back={() => nav("/")} cfg={cfg} />;
    else if (path === "/statistik") screen = <MyStats nav={nav} />;
    else if (path === "/posteingang") screen = <MyInbox nav={nav} />;
    else if (path === "/passwort") screen = <ChangePassword onDone={() => nav("/")} />;
    else screen = <GuardHome nav={nav} cfg={cfg} onLogout={logout} me={user} />;
  }
  const sim = (window as any).__PROSAFE_DEMO__;
  return <>{sim ? <DemoBar /> : cfg.demo && <div className="demo-bar" role="status">Demomodus · nur fiktive Daten</div>}{screen}</>;
}

/** Steuerleiste der Browser-Demo: Zeit vorspulen, Netz aus, zurücksetzen. */
function DemoBar() {
  const sim = (window as any).__PROSAFE_DEMO__;
  const [open, setOpen] = useState(false);
  const [off, setOff] = useState(sim.isOffline());
  const adv = async (min: number) => { await api("POST", "/api/test/advance", { ms: min * 60_000 }).catch(() => {}); dispatchEvent(new Event("online")); };
  return (
    <div className="demo-ctl" role="region" aria-label="Demo-Steuerung">
      <button className="demo-ctl-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <strong>Demo</strong><span>nur im Browser · fiktive Daten{off ? " · Netz AUS" : ""}</span><span className="demo-ctl-tog">{open ? "▲" : "⏩ Zeit"}</span>
      </button>
      {open && (
        <div className="demo-ctl-body">
          <div className="demo-row"><span>Zeit vorspulen:</span>
            {[1, 5, 14, 15].map((m) => <button key={m} onClick={() => adv(m)}>+{m} min</button>)}
          </div>
          <div className="demo-row">
            <button className={off ? "on" : ""} onClick={() => { sim.setOffline(!off); setOff(!off); if (off) dispatchEvent(new Event("online")); }}>{off ? "📡 Netz wieder an" : "📡 Netz aus (Offline testen)"}</button>
            <button onClick={() => { sim.reset(); location.hash = "/"; location.reload(); }}>↺ Demo zurücksetzen</button>
          </div>
          <p>Startbildschirm: „Mitarbeiter“ → Posten wählen (jeder Posten = eigener fiktiver Mitarbeiter) oder „Leitstelle“. Push-Benachrichtigungen gibt es nur im echten Betrieb.</p>
        </div>
      )}
    </div>
  );
}

function NoServer() {
  return (
    <div className="screen center">
      <div className="card narrow">
        <img className="login-logo" src={LOGO_URL} alt={BRAND_FULL} />
        <p className="banner banner-red"><strong>Kein Server erreichbar.</strong></p>
        <p>Ohne Server werden keine Meldungen gespeichert. Bitte Netz prüfen und neu laden.</p>
        <button className="btn btn-primary" onClick={() => location.reload()}>Neu laden</button>
      </div>
    </div>
  );
}

function Login({ onLogin, cfg }: { onLogin: (u: any) => void; cfg: Cfg }) {
  useLang();
  const [mode, setMode] = useState<"choose" | "staff" | "leitstelle" | "register">("choose");
  const [u, setU] = useState(""); const [p, setP] = useState(""); const [code, setCode] = useState("");
  const [needTotp, setNeedTotp] = useState(false);
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const isDemo = !!(window as any).__PROSAFE_DEMO__;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { const r = await api("POST", "/api/auth/login", { login: u, password: p, totp: needTotp ? code : undefined }); onLogin(r.user); }
    catch (e) {
      if (e instanceof ApiErr && (e.code === "totp_required" || e.code === "totp_invalid")) { setNeedTotp(true); if (e.code === "totp_invalid") setErr(e.message); }
      else setErr(e instanceof OfflineErr ? "Offline – Anmeldung nicht möglich." : (e as Error).message);
    }
    finally { setBusy(false); }
  };
  const demoLeitstelle = async () => {
    setBusy(true); setErr(null);
    try { const r = await api("POST", "/api/demo/login-post", { code: null }); onLogin(r.user); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const form = (
    <>
      <label className="field"><span>{mode === "staff" ? t("Telefonnummer oder Benutzername") : t("Benutzername")}</span><input className="input" autoComplete="username" autoCapitalize="none" inputMode={mode === "staff" ? "email" : undefined} value={u} onChange={(e) => setU(e.target.value)} required /></label>
      <label className="field"><span>{t("Passwort")}</span><input className="input" type="password" autoComplete="current-password" value={p} onChange={(e) => setP(e.target.value)} required /></label>
      {needTotp && <label className="field"><span>2FA-Code (Authenticator-App)</span><input className="input mono" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus required /></label>}
      <button className="btn btn-primary btn-xl" disabled={busy}>{busy ? "Wird gesendet…" : t("Anmelden")}</button>
    </>
  );
  const back = <button type="button" className="login-back" onClick={() => { setMode("choose"); setErr(null); setNeedTotp(false); }}>‹ {t("Zurück")}</button>;
  const brand = <div className={`lion-brand ${mode === "choose" ? "" : "lion-brand-sm"}`}><img src="/brand/shield.webp" alt="" /><div><b>LION</b><span>SECURITY</span></div></div>;
  if (mode === "register") return <Register onBack={() => setMode("staff")} onDone={onLogin} brand={brand} />;
  return (
    <div className="screen login">
      <form className="card narrow login-card" onSubmit={submit}>
        {brand}
        {mode === "choose" && (
          <div className="role-pick">
            <button type="button" className="role-tile" onClick={() => setMode("staff")}>
              <span className="role-icon" aria-hidden>🛡</span><span className="role-t">{t("Mitarbeiter")}</span><span className="role-s">Dienst · Meldungen · Statistik</span>
            </button>
            <button type="button" className="role-tile role-ls" disabled={busy} onClick={() => (isDemo ? demoLeitstelle() : setMode("leitstelle"))}>
              <span className="role-icon" aria-hidden>🖥</span><span className="role-t">Leitstelle</span><span className="role-s">Monitoring · Verwaltung</span>
            </button>
          </div>
        )}
        {mode === "staff" && (
          <>
            {back}
            {isDemo ? (
              <>
                <DemoPosts onLogin={onLogin} setErr={setErr} />
                <details className="login-manual"><summary>Mit Benutzername anmelden</summary>{form}</details>
              </>
            ) : (<><h2 className="login-h">{t("Anmelden")} · {t("Mitarbeiter")}</h2>{form}
              {cfg.self_registration !== false && <button type="button" className="btn btn-secondary" onClick={() => { setErr(null); setMode("register"); }}>{t("Konto erstellen")}</button>}</>)}
          </>
        )}
        {mode === "leitstelle" && (<>{back}<h2 className="login-h">{t("Anmelden")} · Leitstelle</h2>{form}</>)}
        <ErrorText error={err} />
        <div className="login-foot">
          <span className="muted small">Zugang nur mit persönlichem Konto.</span>
          <button type="button" className="lang-mini" onClick={() => setLang(getLang() === "de" ? "en" : "de")}>{getLang() === "de" ? "EN" : "DE"}</button>
        </div>
      </form>
    </div>
  );
}

function Register({ onBack, onDone, brand }: { onBack: () => void; onDone: (u: any) => void; brand: React.ReactNode }) {
  useLang();
  const [v, setV] = useState({ first_name: "", last_name: "", phone: "", password: "", password_confirm: "" });
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    if (v.password !== v.password_confirm) return setErr("Passwörter stimmen nicht überein.");
    setBusy(true);
    try {
      await api("POST", "/api/auth/register", v);
      const r = await api("POST", "/api/auth/login", { login: v.phone, password: v.password });
      onDone(r.user);
    } catch (e) { setErr(e instanceof OfflineErr ? "Offline – bitte später erneut versuchen." : (e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <div className="screen login">
      <form className="card narrow login-card" onSubmit={submit}>
        {brand}
        <button type="button" className="login-back" onClick={onBack}>‹ {t("Zurück")}</button>
        <h2 className="login-h">{t("Konto erstellen")}</h2>
        <div className="row2">
          <label className="field"><span>{t("Vorname")}</span><input className="input" autoComplete="given-name" value={v.first_name} onChange={set("first_name")} required /></label>
          <label className="field"><span>{t("Nachname")}</span><input className="input" autoComplete="family-name" value={v.last_name} onChange={set("last_name")} required /></label>
        </div>
        <label className="field"><span>{t("Telefon")}</span><input className="input" type="tel" inputMode="tel" autoComplete="tel" placeholder="0151 23456789" value={v.phone} onChange={set("phone")} required /></label>
        <label className="field"><span>{t("Passwort")} (min. 10 Zeichen, Buchstaben + Ziffern)</span><input className="input" type="password" autoComplete="new-password" value={v.password} onChange={set("password")} required minLength={10} /></label>
        <label className="field"><span>{t("Passwort wiederholen")}</span><input className="input" type="password" autoComplete="new-password" value={v.password_confirm} onChange={set("password_confirm")} required /></label>
        <ErrorText error={err} />
        <button className="btn btn-primary btn-xl" disabled={busy}>{busy ? "Wird gesendet…" : t("Registrieren")}</button>
        <p className="muted small">Nach der Registrierung prüft die Leitstelle Ihr Konto und gibt es frei. Eine SMS-Bestätigung der Telefonnummer findet nicht statt.</p>
      </form>
    </div>
  );
}

/** Demo: Posten direkt auf dem Startbildschirm. Jeder Posten = eigener fiktiver Mitarbeiter, Objekt ist vorausgewählt. */
function DemoPosts({ onLogin, setErr }: { onLogin: (u: any) => void; setErr: (s: string | null) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [occupied, setOccupied] = useState<Record<string, number>>({});
  useEffect(() => { api("GET", "/api/demo/posts").then((r) => setOccupied(r.occupied)).catch(() => {}); }, []);
  const go = async (code: string | null) => {
    setBusy(code ?? "LEITSTELLE"); setErr(null);
    try {
      const r = await api("POST", "/api/demo/login-post", { code });
      if (code) try { sessionStorage.setItem("ps_preselect_site", code); } catch { /* egal */ }
      onLogin(r.user);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  };
  const blocks = groupSites(SITE_CODES.map((code) => ({ code })));
  return (
    <div className="post-picker">
      <p className="muted small">Demo – Posten wählen (jeder Posten ist ein eigener fiktiver Mitarbeiter):</p>
      {blocks.map((g) => (
        <div key={g.title} className="site-block" role="group" aria-label={g.title}>
          <div className={`site-block-title ${g.title.endsWith("allgemein") ? "title-bar" : ""}`}>{g.title}</div>
          <div className={`site-grid cols-${gridCols(g.sites)}`}>
            {g.sites.map((s) => (
              <button type="button" key={s.code} className={`site post-btn ${isGeneralSite(s.code) ? "site-wide" : ""}`} disabled={!!busy} onClick={() => go(s.code)}>
                {siteLabel(s.code)}
                {occupied[s.code] ? <span className="post-dot" title="im Dienst">● {occupied[s.code]}</span> : null}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function ChangePassword({ forced, onDone }: { forced?: boolean; onDone: () => void }) {
  const [cur, setCur] = useState(""); const [n1, setN1] = useState(""); const [n2, setN2] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    if (n1 !== n2) return setErr("Passwörter stimmen nicht überein.");
    try { await api("POST", "/api/auth/password", { current: cur, next: n1 }); onDone(); }
    catch (e) { setErr((e as ApiErr).message); }
  };
  return (
    <div className="screen">
      <TopBar title="Passwort ändern" onBack={forced ? undefined : onDone} />
      <main className="content">
        <form className="card" onSubmit={submit}>
          {forced && <p className="banner banner-amber">Bitte vor der ersten Nutzung ein eigenes Passwort festlegen.</p>}
          <label className="field"><span>Aktuelles Passwort</span><input className="input" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required /></label>
          <label className="field"><span>Neues Passwort (min. 10 Zeichen)</span><input className="input" type="password" autoComplete="new-password" value={n1} onChange={(e) => setN1(e.target.value)} required minLength={10} /></label>
          <label className="field"><span>Wiederholen</span><input className="input" type="password" autoComplete="new-password" value={n2} onChange={(e) => setN2(e.target.value)} required /></label>
          <ErrorText error={err} />
          <button className="btn btn-primary btn-xl">Speichern</button>
        </form>
      </main>
    </div>
  );
}

if ("serviceWorker" in navigator && !(window as any).__PROSAFE_DEMO__) {
  addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
createRoot(document.getElementById("root")!).render(<App />);
