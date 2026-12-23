import { createRoot } from "react-dom/client";
import { useEffect, useState, type ReactNode } from "react";
import { api, ApiErr, OfflineErr, setUnauthorizedHandler } from "./api";
import { ErrorText, TopBar, LangSwitch } from "./ui";
import { GuardHome } from "./screens/shift";
import { MyShifts, IncidentForm, MyIncidents, IncidentView, Handover, NotificationsScreen } from "./screens/guard";
import { LeitstelleShell } from "./ls/shell";
import { MyStats, MyInbox, Pending } from "./screens/me";
import { t, tr, useLang, applyDefaultLang, onLangChange } from "./i18n";
import { Icon } from "./icons";
import { SITE_CODES, groupSites, siteLabel, gridCols, isGeneralSite } from "../../server/lib/sites";
import { SitePicker, type PickSite } from "./SitePicker";
import "./app.css";

export type Nav = (path: string) => void;
export interface Cfg { demo: boolean; vapid_public_key: string | null; shift_windows: { day: [string, string]; night: [string, string] }; checkin_interval_min: number; self_registration?: boolean; default_language?: string }

const getPath = () => location.hash.replace(/^#/, "") || "/";

/** Sprache des Kontos auf dem Server merken (für Push-Texte), sobald angemeldet. */
let loggedIn = false;
onLangChange((l) => {
  if (loggedIn) api("POST", "/api/me/lang", { lang: l }).catch(() => {});
  navigator.serviceWorker?.controller?.postMessage({ type: "lang", lang: l });
});

function App() {
  useLang();
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [totpReq, setTotpReq] = useState(false);
  const [cfgErr, setCfgErr] = useState(false);
  const [user, setUser] = useState<any | undefined>(undefined);
  const [path, setPath] = useState(getPath());
  const [expired, setExpired] = useState(false);
  const nav: Nav = (p) => { location.hash = p; };

  useEffect(() => {
    const h = () => setPath(getPath());
    addEventListener("hashchange", h);
    // session ended while working (idle timeout, revoked in "Sitzungen", password changed elsewhere) → say so
    setUnauthorizedHandler(() => setUser((u: any) => { if (u) setExpired(true); return null; }));
    api("GET", "/api/config").then((c) => { applyDefaultLang(c.default_language); setCfg(c); }).catch(() => setCfgErr(true));
    api("GET", "/api/me").then((r) => { setUser(r.user); setTotpReq(!!r.totp_setup_required); }).catch(() => setUser(null));
    return () => removeEventListener("hashchange", h);
  }, []);
  useEffect(() => {
    loggedIn = !!user;
    if (user) api("POST", "/api/me/lang", { lang: document.documentElement.lang }).catch(() => {});
  }, [user?.id]);
  useEffect(() => { window.scrollTo?.(0, 0); }, [path]);

  if (cfgErr) return <NoServer />;
  if (!cfg || user === undefined) return <Splash />;
  const refreshMe = () => api("GET", "/api/me").then((r) => { setUser(r.user); setTotpReq(!!r.totp_setup_required); }).catch(() => setUser(null));

  const logout = async () => { await api("POST", "/api/auth/logout").catch(() => {}); setUser(null); setExpired(false); nav("/"); };
  let screen;
  if (!user) screen = <Login cfg={cfg} notice={expired ? t("Ihre Sitzung ist abgelaufen. Bitte melden Sie sich erneut an.") : undefined} onLogin={(u) => { setExpired(false); setUser(u); refreshMe(); nav(u.role === "admin" ? "/ls" : "/"); }} />;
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
  return <>{sim ? <DemoBar /> : cfg.demo && <div className="demo-bar" role="status"><Icon n="info" s={14} />{t("Demomodus · nur fiktive Daten")}</div>}<div className="route" key={path.split("?")[0].split("/").slice(0, 3).join("/")}>{screen}</div></>;
}

function Splash() {
  return <div className="splash"><img src="/brand/shield.webp" alt="" /><div className="splash-bar"><i /></div></div>;
}

/** Steuerleiste der Browser-Demo: Zeit vorspulen, Netz aus, zurücksetzen. */
function DemoBar() {
  useLang();
  const sim = (window as any).__PROSAFE_DEMO__;
  const [open, setOpen] = useState(false);
  const [off, setOff] = useState(sim.isOffline());
  const adv = async (min: number) => { await api("POST", "/api/test/advance", { ms: min * 60_000 }).catch(() => {}); dispatchEvent(new Event("online")); };
  return (
    <div className="demo-ctl" role="region" aria-label="Demo">
      <button className="demo-ctl-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <strong>Demo</strong><span>{t("nur im Browser · fiktive Daten")}{off ? " · " + t("Netz AUS") : ""}</span><Icon n={open ? "chevronDown" : "timer"} s={16} />
      </button>
      {open && (
        <div className="demo-ctl-body">
          <div className="demo-row"><span>{t("Zeit vorspulen:")}</span>
            {[1, 5, 14, 15].map((m) => <button key={m} onClick={() => adv(m)}>+{m} min</button>)}
          </div>
          <div className="demo-row">
            <button className={off ? "on" : ""} onClick={() => { sim.setOffline(!off); setOff(!off); if (off) dispatchEvent(new Event("online")); }}>{off ? t("Netz wieder an") : t("Netz aus (Offline testen)")}</button>
            <button onClick={() => { sim.reset(); location.hash = "/"; location.reload(); }}>{t("Demo zurücksetzen")}</button>
          </div>
        </div>
      )}
    </div>
  );
}

function NoServer() {
  useLang();
  return (
    <div className="auth">
      <div className="auth-card auth-card-c">
        <Brand />
        <div className="empty">
          <div className="empty-ic empty-ic-danger"><Icon n="wifiOff" s={26} /></div>
          <div className="empty-t">{t("Kein Server erreichbar")}</div>
          <div className="empty-s">{t("Ohne Server werden keine Meldungen gespeichert. Bitte Netz prüfen und neu laden.")}</div>
          <button className="btn btn-primary" onClick={() => location.reload()}><Icon n="refresh" s={16} />{t("Neu laden")}</button>
        </div>
      </div>
    </div>
  );
}

function Brand({ size = "md" }: { size?: "md" | "lg" }) {
  return <div className={`brand brand-${size}`}><img src="/brand/shield.webp" alt="" /><div><b>LION</b><span>SECURITY</span></div></div>;
}

/** Zweigeteilter Anmelde-Rahmen: links Markenfläche (ab Tablet), rechts Formular. */
function AuthLayout({ children }: { children: ReactNode }) {
  useLang();
  return (
    <div className="auth">
      <aside className="auth-hero" aria-hidden>
        <div className="auth-grid" />
        <div className="auth-glow" />
        <div className="auth-hero-in">
          <Brand size="lg" />
          <h2>{t("Sicherheit im Blick. Jede Minute.")}</h2>
          <p>{t("Live-Überwachung aller Posten, lückenlose Kontrollmeldungen und klare Verantwortung – in einer Plattform.")}</p>
          <ul>
            <li><Icon n="radar" s={18} />{t("Echtzeit-Status aller Mitarbeiter")}</li>
            <li><Icon n="shieldAlert" s={18} />{t("Automatische Erkennung verpasster Meldungen")}</li>
            <li><Icon n="audit" s={18} />{t("Unveränderliches Protokoll aller Aktionen")}</li>
          </ul>
        </div>
        <div className="auth-hero-foot">© Lion Security</div>
      </aside>
      <main className="auth-main">
        <div className="auth-top"><LangSwitch /></div>
        {children}
      </main>
    </div>
  );
}

function Login({ onLogin, cfg, notice }: { onLogin: (u: any) => void; cfg: Cfg; notice?: string }) {
  useLang();
  const [mode, setMode] = useState<"choose" | "staff" | "leitstelle" | "register">("choose");
  const [u, setU] = useState(""); const [p, setP] = useState(""); const [code, setCode] = useState("");
  const [show, setShow] = useState(false);
  const [needTotp, setNeedTotp] = useState(false);
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const isDemo = !!(window as any).__PROSAFE_DEMO__;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { const r = await api("POST", "/api/auth/login", { login: u, password: p, totp: needTotp ? code : undefined }); onLogin(r.user); }
    catch (e) {
      if (e instanceof ApiErr && (e.code === "totp_required" || e.code === "totp_invalid")) { setNeedTotp(true); if (e.code === "totp_invalid") setErr(e.message); }
      else setErr(e instanceof OfflineErr ? t("Offline – Anmeldung nicht möglich.") : (e as Error).message);
    }
    finally { setBusy(false); }
  };
  const demoLeitstelle = async () => {
    setBusy(true); setErr(null);
    try { const r = await api("POST", "/api/demo/login-post", { code: null }); onLogin(r.user); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  if (mode === "register") return <AuthLayout><Register onBack={() => setMode("staff")} onDone={onLogin} /></AuthLayout>;
  const back = <button type="button" className="link-back" onClick={() => { setMode("choose"); setErr(null); setNeedTotp(false); }}><Icon n="chevronLeft" s={16} />{t("Zurück")}</button>;
  const form = (
    <form className="form" onSubmit={submit}>
      <label className="field"><span>{mode === "staff" ? t("Telefonnummer oder Benutzername") : t("Benutzername")}</span>
        <div className="input-ic"><Icon n="user" s={17} /><input className="input" autoComplete="username" autoCapitalize="none" value={u} onChange={(e) => setU(e.target.value)} required autoFocus /></div>
      </label>
      <label className="field"><span>{t("Passwort")}</span>
        <div className="input-ic"><Icon n="lock" s={17} /><input className="input" type={show ? "text" : "password"} autoComplete="current-password" value={p} onChange={(e) => setP(e.target.value)} required />
          <button type="button" className="input-act" onClick={() => setShow(!show)} aria-label={t("Passwort anzeigen")}><Icon n="eye" s={17} /></button></div>
      </label>
      {needTotp && <label className="field"><span>{t("2FA-Code (Authenticator-App)")}</span>
        <div className="input-ic"><Icon n="fingerprint" s={17} /><input className="input mono otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus required /></div></label>}
      <ErrorText error={err} />
      <button className="btn btn-primary btn-lg btn-block" disabled={busy}>{busy ? <span className="spin" /> : <Icon n="arrowRight" s={18} />}{busy ? t("Wird gesendet…") : t("Anmelden")}</button>
    </form>
  );
  return (
    <AuthLayout>
      <div className="auth-card">
        <div className="auth-mobile-brand"><Brand /></div>
        {notice && <div className="alert alert-warning" role="status"><Icon n="clock" s={16} /><span>{notice}</span></div>}
        {mode === "choose" && <>
          <div className="auth-head"><h1>{t("Willkommen")}</h1><p>{t("Wählen Sie Ihren Zugang.")}</p></div>
          <div className="role-pick">
            <button type="button" className="role" onClick={() => setMode("staff")}>
              <span className="role-ic"><Icon n="shield" s={24} /></span>
              <span className="role-tx"><b>{t("Mitarbeiter")}</b><small>{t("Dienst · Meldungen · Statistik")}</small></span>
              <Icon n="chevronRight" s={18} className="role-go" />
            </button>
            <button type="button" className="role role-gold" disabled={busy} onClick={() => (isDemo ? demoLeitstelle() : setMode("leitstelle"))}>
              <span className="role-ic"><Icon n="monitor" s={24} /></span>
              <span className="role-tx"><b>{t("Leitstelle")}</b><small>{t("Monitoring · Verwaltung")}</small></span>
              <Icon n="chevronRight" s={18} className="role-go" />
            </button>
          </div>
          <ErrorText error={err} />
        </>}
        {mode === "staff" && <>
          {back}
          <div className="auth-head"><span className="auth-kicker"><Icon n="shield" s={14} />{t("Mitarbeiter")}</span><h1>{t("Anmelden")}</h1></div>
          {isDemo ? <><DemoPosts onLogin={onLogin} setErr={setErr} /><details className="login-manual"><summary>{t("Mit Benutzername anmelden")}</summary>{form}</details><ErrorText error={err} /></> : form}
          {!isDemo && cfg.self_registration !== false && <div className="auth-alt"><span>{t("Noch kein Konto?")}</span><button type="button" className="btn btn-ghost" onClick={() => { setErr(null); setMode("register"); }}><Icon n="userPlus" s={16} />{t("Konto erstellen")}</button></div>}
        </>}
        {mode === "leitstelle" && <>
          {back}
          <div className="auth-head"><span className="auth-kicker auth-kicker-gold"><Icon n="monitor" s={14} />{t("Leitstelle")}</span><h1>{t("Anmelden")}</h1></div>
          {form}
        </>}
        <p className="auth-foot"><Icon n="lock" s={13} />{t("Zugang nur mit persönlichem Konto. Verbindung verschlüsselt.")}</p>
      </div>
    </AuthLayout>
  );
}

function Register({ onBack, onDone }: { onBack: () => void; onDone: (u: any) => void }) {
  useLang();
  const [v, setV] = useState({ first_name: "", last_name: "", phone: "", password: "", password_confirm: "" });
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const [sites, setSites] = useState<PickSite[] | null>(null); const [siteIds, setSiteIds] = useState<number[]>([]);
  useEffect(() => { api("GET", "/api/auth/register/sites").then((r) => setSites(r.sites)).catch((e) => { setSites([]); setErr((e as Error).message); }); }, []);
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  const strength = (() => { const s = v.password; let n = 0; if (s.length >= 10) n++; if (/[A-Za-zÄÖÜäöüßА-Яа-я]/.test(s) && /\d/.test(s)) n++; if (/[^A-Za-z0-9]/.test(s) || s.length >= 14) n++; return n; })();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    if (v.password !== v.password_confirm) return setErr(t("Passwörter stimmen nicht überein."));
    if (!siteIds.length) { setErr(t("Bitte mindestens ein Objekt wählen.")); document.querySelector(".reg-sites")?.scrollIntoView({ behavior: "smooth", block: "center" }); return; }
    setBusy(true);
    try {
      await api("POST", "/api/auth/register", { ...v, site_ids: siteIds });
      const r = await api("POST", "/api/auth/login", { login: v.phone, password: v.password });
      onDone(r.user);
    } catch (e) { setErr(e instanceof OfflineErr ? t("Offline – bitte später erneut versuchen.") : (e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <div className="auth-card">
      <div className="auth-mobile-brand"><Brand /></div>
      <button type="button" className="link-back" onClick={onBack}><Icon n="chevronLeft" s={16} />{t("Zurück")}</button>
      <div className="auth-head"><span className="auth-kicker"><Icon n="userPlus" s={14} />{t("Mitarbeiter")}</span><h1>{t("Konto erstellen")}</h1><p>{t("Die Leitstelle prüft Ihre Angaben und gibt das Konto frei.")}</p></div>
      <form className="form" onSubmit={submit}>
        <div className="row2">
          <label className="field"><span>{t("Vorname")}</span><input className="input" autoComplete="given-name" value={v.first_name} onChange={set("first_name")} required /></label>
          <label className="field"><span>{t("Nachname")}</span><input className="input" autoComplete="family-name" value={v.last_name} onChange={set("last_name")} required /></label>
        </div>
        <label className="field"><span>{t("Telefon")}</span><div className="input-ic"><Icon n="phone" s={17} /><input className="input" type="tel" inputMode="tel" autoComplete="tel" placeholder="0151 23456789" value={v.phone} onChange={set("phone")} required /></div></label>
        <div className="field reg-sites"><span>{t("Ihre Objekte")}</span><small className="hint">{t("Wo arbeiten Sie? Die Leitstelle kann die Auswahl später anpassen.")}</small>
          <SitePicker sites={sites ?? []} loading={!sites} value={siteIds} onChange={(ids) => { setSiteIds(ids); setErr(null); }} />
        </div>
        <label className="field"><span>{t("Passwort")}</span><input className="input" type="password" autoComplete="new-password" value={v.password} onChange={set("password")} required minLength={10} />
          <div className={`pw-meter pw-${strength}`}><i /><i /><i /></div><small className="hint">{t("Mindestens 10 Zeichen, Buchstaben und Ziffern.")}</small></label>
        <label className="field"><span>{t("Passwort wiederholen")}</span><input className="input" type="password" autoComplete="new-password" value={v.password_confirm} onChange={set("password_confirm")} required /></label>
        <ErrorText error={err} />
        <button className="btn btn-primary btn-lg btn-block" disabled={busy}>{busy ? <span className="spin" /> : <Icon n="check" s={18} />}{busy ? t("Wird gesendet…") : t("Registrieren")}</button>
        <p className="hint">{t("Eine SMS-Bestätigung der Telefonnummer findet nicht statt.")}</p>
      </form>
    </div>
  );
}

/** Demo: Posten direkt auf dem Startbildschirm. Jeder Posten = eigener fiktiver Mitarbeiter, Objekt ist vorausgewählt. */
function DemoPosts({ onLogin, setErr }: { onLogin: (u: any) => void; setErr: (s: string | null) => void }) {
  useLang();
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
      <p className="hint">{t("Demo – Posten wählen (jeder Posten ist ein eigener fiktiver Mitarbeiter):")}</p>
      {blocks.map((g) => (
        <div key={g.title} className="site-block" role="group" aria-label={tr(g.title)}>
          <div className="site-block-title">{tr(g.title)}</div>
          <div className={`site-grid cols-${gridCols(g.sites)}`}>
            {g.sites.map((s) => (
              <button type="button" key={s.code} className={`site ${isGeneralSite(s.code) ? "site-wide" : ""}`} disabled={!!busy} onClick={() => go(s.code)}>
                {tr(siteLabel(s.code))}
                {occupied[s.code] ? <span className="post-dot">● {occupied[s.code]}</span> : null}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function ChangePassword({ forced, onDone }: { forced?: boolean; onDone: () => void }) {
  useLang();
  const [cur, setCur] = useState(""); const [n1, setN1] = useState(""); const [n2, setN2] = useState("");
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    if (n1 !== n2) return setErr(t("Passwörter stimmen nicht überein."));
    setBusy(true);
    try { await api("POST", "/api/auth/password", { current: cur, next: n1 }); onDone(); }
    catch (e) { setErr((e as ApiErr).message); } finally { setBusy(false); }
  };
  const body = (
    <form className="form" onSubmit={submit}>
      {forced && <p className="alert alert-warning"><Icon n="key" s={16} /><span>{t("Bitte vor der ersten Nutzung ein eigenes Passwort festlegen.")}</span></p>}
      <label className="field"><span>{t("Aktuelles Passwort")}</span><input className="input" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required /></label>
      <label className="field"><span>{t("Neues Passwort (min. 10 Zeichen)")}</span><input className="input" type="password" autoComplete="new-password" value={n1} onChange={(e) => setN1(e.target.value)} required minLength={10} /></label>
      <label className="field"><span>{t("Wiederholen")}</span><input className="input" type="password" autoComplete="new-password" value={n2} onChange={(e) => setN2(e.target.value)} required /></label>
      <ErrorText error={err} />
      <button className="btn btn-primary btn-lg btn-block" disabled={busy}>{busy && <span className="spin" />}{t("Speichern")}</button>
    </form>
  );
  if (forced) return <AuthLayout><div className="auth-card"><div className="auth-mobile-brand"><Brand /></div><div className="auth-head"><h1>{t("Passwort ändern")}</h1></div>{body}</div></AuthLayout>;
  return (
    <div className="screen">
      <TopBar title={t("Passwort ändern")} onBack={onDone} />
      <main className="content"><section className="card">{body}</section></main>
    </div>
  );
}

if ("serviceWorker" in navigator && !(window as any).__PROSAFE_DEMO__) {
  addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
createRoot(document.getElementById("root")!).render(<App />);
