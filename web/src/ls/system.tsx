// Analytics, Admin-Journal, Sitzungen, Einstellungen, Benachrichtigungen, Profil & 2FA.
import { useEffect, useState } from "react";
import { api, serverNow } from "../api";
import { getLang, setLang, t, useLang } from "../i18n";
import { act, Ctx, download, Empty, Err, ExportButtons, F, fD, fDT, fDTs, fDur, Loading, Page, Panel, PeriodPicker, pct, qs, Table, useData, useLiveTick, V_TYPE } from "./common";
import { ACTION_LABEL, AuditList } from "./people";
import { Pager } from "./ops";

const day = 86_400_000;

// ───────── Analytics ─────────
function Bars({ series, k, color, label }: { series: any[]; k: string; color: string; label: string }) {
  const max = Math.max(1, ...series.map((s) => s[k]));
  const w = 100 / Math.max(1, series.length);
  return (
    <figure className="chart">
      <figcaption>{t(label)}</figcaption>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label={t(label)}>
        {[0.25, 0.5, 0.75].map((g) => <line key={g} x1="0" x2="100" y1={40 - g * 38} y2={40 - g * 38} className="grid" />)}
        {series.map((s, i) => { const h = (s[k] / max) * 38; return <rect key={i} x={i * w + w * 0.15} width={w * 0.7} y={40 - h} height={h} fill={color} rx="0.4"><title>{`${s.day}: ${s[k]}`}</title></rect>; })}
      </svg>
      <div className="chart-x"><span>{series[0]?.day.slice(5).split("-").reverse().join(".")}</span><span>max {max}</span><span>{series[series.length - 1]?.day.slice(5).split("-").reverse().join(".")}</span></div>
    </figure>
  );
}

export function Analytics({ ctx }: { ctx: Ctx }) {
  useLang();
  const [period, setPeriod] = useState(() => ({ key: "30", from: serverNow() - 30 * day, to: serverNow() + 60_000 }));
  const q = { from: Math.round(period.from), to: Math.round(period.to) };
  const { data, err } = useData<any>(`/api/admin/analytics${qs(q)}`);
  return (
    <Page title="Analytics" actions={<ExportButtons kind="analytics" query={q} perms={ctx.perms} />}>
      <div className="toolbar"><PeriodPicker value={period} onChange={setPeriod} /></div>
      <Err e={err} />
      {!data ? <Loading /> : <>
        <div className="kpis">
          <div className="kpi"><span className="kpi-v">{data.kpi.shifts}</span><span className="kpi-l">{t("Schichten")}</span><span className="kpi-s">{t("Heute")} {data.kpi.shifts_today} · 7d {data.kpi.shifts_7d} · 30d {data.kpi.shifts_30d}</span></div>
          <div className="kpi"><span className="kpi-v">{fDur(data.kpi.hours_ms)}</span><span className="kpi-l">{t("Stunden")}</span></div>
          <div className="kpi kpi-green"><span className="kpi-v">{pct(data.kpi.punctuality)}</span><span className="kpi-l">{t("Pünktlichkeit")}</span></div>
          <div className="kpi"><span className="kpi-v">{data.kpi.confirmations}</span><span className="kpi-l">{t("Bestätigungen")}</span><span className="kpi-s">Ø {data.kpi.avg_confirmations_per_shift ?? "–"} / {t("Schichten")}</span></div>
          <div className={`kpi ${data.kpi.violations ? "kpi-red" : ""}`}><span className="kpi-v">{data.kpi.violations}</span><span className="kpi-l">{t("Verstöße")}</span></div>
        </div>
        <div className="g3">
          <Panel><Bars series={data.series} k="shifts" color="#D4A843" label="Schichten" /></Panel>
          <Panel><Bars series={data.series} k="confirmations" color="#22C55E" label="Bestätigungen" /></Panel>
          <Panel><Bars series={data.series} k="violations" color="#EF4444" label="Verstöße" /></Panel>
        </div>
        <Panel title="Verstöße">
          <div className="type-bars">{Object.entries(data.kpi.by_type).map(([k, n]: any) => <div key={k}><span>{t(V_TYPE[k])}</span><div className="tbar"><i style={{ width: `${data.kpi.violations ? (n / data.kpi.violations) * 100 : 0}%` }} /></div><b>{n}</b></div>)}</div>
        </Panel>
        <div className="g2">
          <Panel title="Die zuverlässigsten Mitarbeiter"><Table rows={data.most_disciplined} onRow={(e: any) => ctx.nav(`/ls/employees/${e.user_id}`)} cols={[
            { h: "Name", c: (e: any) => e.name }, { h: "Pünktlichkeit", c: (e: any) => pct(e.punctuality), cls: "num" }, { h: "Bestätigungen", c: (e: any) => e.confirmations, cls: "num" }, { h: "Verstöße", c: (e: any) => e.violations, cls: "num" },
          ]} /></Panel>
          <Panel title="Die meisten Verstöße"><Table rows={data.most_violations} onRow={(e: any) => ctx.nav(`/ls/employees/${e.user_id}`)} cols={[
            { h: "Name", c: (e: any) => e.name }, { h: "Verstöße", c: (e: any) => <span className="tag tag-red">{e.violations}</span>, cls: "num" }, { h: "Pünktlichkeit", c: (e: any) => pct(e.punctuality), cls: "num" },
          ]} /></Panel>
        </div>
        <Panel title="Objekte"><Table rows={data.objects} onRow={(o: any) => ctx.nav(`/ls/objects/${o.site_id}`)} cols={[
          { h: "Objekt", c: (o: any) => o.object }, { h: "Schichten", c: (o: any) => o.shifts, cls: "num" }, { h: "Stunden", c: (o: any) => fDur(o.hours_ms) }, { h: "Verstöße", c: (o: any) => o.violations, cls: "num" },
        ]} /></Panel>
      </>}
    </Page>
  );
}

// ───────── Admin-Journal ─────────
export function Audit({ ctx }: { ctx: Ctx }) {
  useLang();
  const [period, setPeriod] = useState(() => ({ key: "7", from: serverNow() - 7 * day, to: serverNow() + 60_000 }));
  const [action, setAction] = useState(""); const [actor, setActor] = useState(""); const [q, setQ] = useState(""); const [page, setPage] = useState(0);
  const admins = useData<any>(ctx.perms.has("admins.view") ? "/api/admin/admins" : null);
  const tick = useLiveTick();
  const query = { from: Math.round(period.from), to: Math.round(period.to), action, actor_id: actor, q };
  const { data, err } = useData<any>(`/api/admin/audit${qs({ ...query, limit: 50, offset: page * 50 })}`, [tick]);
  return (
    <Page title="Admin-Journal" sub="Unveränderlich – Einträge können von niemandem geändert oder gelöscht werden." actions={<ExportButtons kind="audit" query={query} perms={ctx.perms} />}>
      <div className="toolbar">
        <PeriodPicker value={period} onChange={(p) => { setPeriod(p); setPage(0); }} />
        <select className="in in-sm" value={action} onChange={(e) => { setAction(e.target.value); setPage(0); }}><option value="">{t("Aktion")}: {t("Alle")}</option>{Object.entries(ACTION_LABEL).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select>
        {admins.data && <select className="in in-sm" value={actor} onChange={(e) => { setActor(e.target.value); setPage(0); }}><option value="">{t("Administrator")}: {t("Alle")}</option>{admins.data.admins.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
        <input className="in in-sm" placeholder={t("Suchen…")} value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} />
      </div>
      <Err e={err} />
      <Panel>{!data ? <Loading /> : <><AuditList rows={data.rows} /><Pager total={data.total} page={page} setPage={setPage} size={50} /></>}</Panel>
    </Page>
  );
}

// ───────── Sitzungen ─────────
const END_LABEL: Record<string, string> = { manual_logout: "Abgemeldet", session_timeout: "Zeitüberschreitung", forced_logout: "Erzwungen", security_revocation: "Sicherheitsgründe" };
export function Sessions({ ctx }: { ctx: Ctx }) {
  useLang();
  const [activeOnly, setActiveOnly] = useState(true);
  const { data, err, reload } = useData<any>(`/api/admin/sessions${qs({ active: activeOnly ? 1 : "" })}`);
  return (
    <Page title="Sitzungen" sub="Anmeldungen der Leitstelle">
      <div className="toolbar"><div className="sg"><button className={activeOnly ? "on" : ""} onClick={() => setActiveOnly(true)}>{t("Nur aktive")}</button><button className={!activeOnly ? "on" : ""} onClick={() => setActiveOnly(false)}>{t("Alle")}</button></div></div>
      <Err e={err} />
      <Panel>{!data ? <Loading /> : <Table rows={data.sessions} rowCls={(s: any) => s.uid === ctx.me.session_uid ? "row-me" : ""} cols={[
        { h: "Administrator", c: (s: any) => <><b>{s.name}</b>{s.uid === ctx.me.session_uid && <span className="tag tag-gold" style={{ marginLeft: 6 }}>diese</span>}</> },
        { h: "Beginn", c: (s: any) => fDTs(s.created_at), cls: "nowrap" }, { h: "Zuletzt aktiv", c: (s: any) => fDTs(s.last_activity_at), cls: "nowrap" },
        { h: "Dauer", c: (s: any) => fDur(s.duration_ms) }, { h: "IP", c: (s: any) => <span className="mono">{s.ip ?? "–"}</span> },
        { h: "Gerät", c: (s: any) => `${s.device} · ${s.browser}` },
        { h: "Status", c: (s: any) => s.active ? <span className="tag tag-green">{t("aktiv")}</span> : <span className="tag tag-grey">{t(END_LABEL[s.end_reason] ?? s.end_reason ?? "")}</span> },
        { h: "", c: (s: any) => s.active && s.uid !== ctx.me.session_uid && ctx.perms.has("sessions.manage") ? <button className="b b-danger b-sm" onClick={() => act(ctx, () => api("POST", `/api/admin/sessions/${s.uid}/end`), "Sitzung beendet.").then(reload)}>{t("Sitzung beenden")}</button> : null },
      ]} />}</Panel>
    </Page>
  );
}

// ───────── Einstellungen ─────────
const SETTING_FIELDS: { k: string; label: string; type: "num" | "bool" | "time" | "sel"; opts?: string[]; group: string; hint?: string }[] = [
  { k: "checkin_interval_min", label: "Kontrollintervall (min)", type: "num", group: "Kontrolle" },
  { k: "warn_min", label: "Vorwarnung PENDING (min vor Frist)", type: "num", group: "Kontrolle" },
  { k: "critical_after_min", label: "CRITICAL nach (min Überfälligkeit)", type: "num", group: "Kontrolle" },
  { k: "require_assignment", label: "Dienst nur auf zugewiesenen Objekten", type: "bool", group: "Kontrolle" },
  { k: "reminder_enabled", label: "Push-Erinnerungen an Mitarbeiter", type: "bool", group: "Benachrichtigungen" },
  { k: "prewarn_min", label: "Push-Vorwarnung (min vor Frist)", type: "num", group: "Benachrichtigungen" },
  { k: "reminder_repeat_min", label: "Erinnerung wiederholen alle (min, 0 = aus)", type: "num", group: "Benachrichtigungen" },
  { k: "escalation_enabled", label: "Push an Leitstelle bei Überfälligkeit", type: "bool", group: "Benachrichtigungen" },
  { k: "escalation_after_min", label: "Eskalation nach (min)", type: "num", group: "Benachrichtigungen" },
  { k: "day_start", label: "Tagschicht von", type: "time", group: "Schichtzeiten" }, { k: "day_end", label: "Tagschicht bis", type: "time", group: "Schichtzeiten" },
  { k: "night_start", label: "Nachtschicht von", type: "time", group: "Schichtzeiten" }, { k: "night_end", label: "Nachtschicht bis", type: "time", group: "Schichtzeiten" },
  { k: "self_registration", label: "Selbstregistrierung erlauben", type: "bool", group: "Konten & Sicherheit" },
  { k: "admin_session_idle_min", label: "Admin-Sitzung endet nach Leerlauf (min)", type: "num", group: "Konten & Sicherheit" },
  { k: "employee_session_days", label: "Mitarbeiter-Sitzung (Tage)", type: "num", group: "Konten & Sicherheit" },
  { k: "login_max_attempts", label: "Fehlversuche bis Sperre (5 min)", type: "num", group: "Konten & Sicherheit" },
  { k: "require_2fa_super_admin", label: "2FA für Super Admins vorschreiben", type: "bool", group: "Konten & Sicherheit" },
  { k: "timezone", label: "Zeitzone", type: "sel", opts: ["Europe/Berlin", "Europe/Vienna", "Europe/Zurich", "Europe/Amsterdam", "Europe/Paris", "Europe/Warsaw", "Europe/London", "UTC"], group: "Allgemein", hint: "Anzeige und Berechnung erfolgen derzeit in Europe/Berlin." },
  { k: "default_language", label: "Standardsprache", type: "sel", opts: ["de", "en"], group: "Allgemein" },
  { k: "retention_days", label: "Aufbewahrung Schichten/Meldungen (Tage)", type: "num", group: "Allgemein" },
];

export function Settings({ ctx }: { ctx: Ctx }) {
  useLang();
  const { data, err, reload } = useData<any>("/api/admin/settings");
  const sys = useData<any>("/api/admin/system");
  const [v, setV] = useState<Record<string, string>>({});
  const [apply, setApply] = useState(false);
  useEffect(() => { if (data) setV(data.settings); }, [data]);
  const can = ctx.perms.has("settings.manage");
  if (!data) return <Page title="Einstellungen"><Err e={err} />{!err && <Loading />}</Page>;
  const changed = Object.fromEntries(Object.entries(v).filter(([k, x]) => data.settings[k] !== x && SETTING_FIELDS.some((f) => f.k === k)));
  const groups = [...new Set(SETTING_FIELDS.map((f) => f.group))];
  return (
    <Page title="Einstellungen" sub={`Version ${data.version}`} actions={can && <button className="b b-gold" disabled={!Object.keys(changed).length && !apply} onClick={() => act(ctx, () => api("POST", "/api/admin/settings", { ...changed, ...(apply ? { apply_running: true } : {}) }), "Gespeichert.").then(() => { setApply(false); reload(); })}>{t("Speichern")}</button>}>
      <div className="g2">
        {groups.map((g) => (
          <Panel key={g} title={g}>
            <div className="set-list">
              {SETTING_FIELDS.filter((f) => f.group === g).map((f) => (
                <label key={f.k} className={`set ${changed[f.k] !== undefined ? "set-ch" : ""}`}>
                  <span>{t(f.label)}{f.hint && <small className="muted"> {f.hint}</small>}</span>
                  {f.type === "bool" ? <input type="checkbox" className="sw" disabled={!can} checked={v[f.k] === "1"} onChange={(e) => setV({ ...v, [f.k]: e.target.checked ? "1" : "0" })} />
                    : f.type === "sel" ? <select className="in in-sm" disabled={!can} value={v[f.k] ?? ""} onChange={(e) => setV({ ...v, [f.k]: e.target.value })}>{f.opts!.map((o) => <option key={o}>{o}</option>)}</select>
                    : <input className="in in-sm" disabled={!can} type={f.type === "time" ? "time" : "number"} value={v[f.k] ?? ""} onChange={(e) => setV({ ...v, [f.k]: e.target.value })} />}
                </label>
              ))}
              {g === "Kontrolle" && can && <label className="set"><span>{t("Auf laufende Schichten anwenden")}<small className="muted"> – nur das aktuelle Fenster ändert sich, bisherige Meldungen/Verstöße bleiben.</small></span><input type="checkbox" className="sw" checked={apply} onChange={(e) => setApply(e.target.checked)} /></label>}
            </div>
          </Panel>
        ))}
        <Panel title="Systemzustand">
          {sys.data ? <div className="kv kv-1">
            <div><span>Serverzeit</span><b>{fDTs(sys.data.server_time)}</b></div>
            <div><span>{t("Cron-Prüfung")}</span><b className={sys.data.tick_ok ? "txt-green" : "txt-red"}>{sys.data.last_tick_at ? fDTs(sys.data.last_tick_at) : "–"} {sys.data.tick_ok ? "✓" : "⚠"}</b></div>
            {Object.entries(sys.data.counts).map(([k, n]: any) => <div key={k}><span>{k}</span><b>{n}</b></div>)}
          </div> : <Loading />}
          <div className="btn-row">
            {ctx.me.admin_role === "super_admin" && <button className="b b-ghost" onClick={() => download("/api/admin/backup")}>⬇ {t("Sicherung herunterladen")}</button>}
            {can && <button className="b b-ghost" onClick={() => act(ctx, () => api("POST", "/api/admin/retention/run"), "Bereinigung ausgeführt.")}>Bereinigung jetzt</button>}
          </div>
          <p className="muted small">Sicherung = JSON-Export aller Betriebsdaten ohne Passwörter und 2FA-Geheimnisse. Wiederherstellung erfolgt manuell (keine Import-Funktion in der Oberfläche).</p>
        </Panel>
      </div>
      <Panel title="Änderungsverlauf">
        <Table rows={data.history} cols={[
          { h: "Zeit", c: (h: any) => fDT(h.created_at) }, { h: "Version", c: (h: any) => "v" + h.version }, { h: "Administrator", c: (h: any) => h.admin_name ?? "–" },
          { h: "Einstellung", c: (h: any) => t(SETTING_FIELDS.find((f) => f.k === h.key)?.label ?? h.key) }, { h: "Vorher", c: (h: any) => <span className="mono">{h.old_value}</span> }, { h: "Nachher", c: (h: any) => <span className="mono">{h.new_value}</span> },
        ]} />
      </Panel>
    </Page>
  );
}

// ───────── Benachrichtigungen ─────────
const CAT: Record<string, string> = { shift: "Schicht", confirmation: "Bestätigung", violation: "Verstoß", critical: "Kritisch", employee: "Mitarbeiter", admin: "Administration", system: "System" };
export function Notifications({ ctx, compact, onPick }: { ctx: Ctx; compact?: boolean; onPick?: () => void }) {
  useLang();
  const [cat, setCat] = useState(""); const [unread, setUnread] = useState(false);
  const tick = useLiveTick((e) => e.type === "notice");
  const { data, reload } = useData<any>(`/api/inbox${qs({ category: cat, unread: unread ? 1 : "", limit: compact ? 15 : 200 })}`, [tick]);
  const open = async (n: any) => {
    if (!n.read_at) await api("POST", "/api/inbox/read", { ids: [n.id] }).catch(() => {});
    const to = n.entity_type === "violation" ? `/ls/violations/${n.entity_id}` : n.entity_type === "shift" ? `/ls/shifts/${n.entity_id}` : n.entity_type === "employee" ? `/ls/employees/${n.entity_id}` : null;
    reload(); onPick?.(); if (to) ctx.nav(to);
  };
  const list = !data ? <Loading /> : !data.rows.length ? <Empty /> : (
    <ul className="inbox">
      {data.rows.map((n: any) => (
        <li key={n.id} className={`ib ib-${n.priority} ${n.read_at ? "" : "ib-unread"}`} onClick={() => open(n)}>
          <span className="ib-dot" /><div><div className="ib-t">{n.title}</div>{n.body && <div className="ib-b">{n.body}</div>}<div className="ib-m">{t(CAT[n.category] ?? n.category)} · {fDTs(n.created_at)}</div></div>
        </li>
      ))}
    </ul>
  );
  const markAll = <button className="b b-ghost b-sm" onClick={() => api("POST", "/api/inbox/read", { all: true }).then(reload)}>{t("Alle als gelesen markieren")}</button>;
  if (compact) return <div className="ib-pop"><div className="ib-pop-h"><b>{t("Benachrichtigungen")}</b>{markAll}</div>{list}<button className="b b-ghost b-sm ib-all" onClick={() => { onPick?.(); ctx.nav("/ls/notifications"); }}>{t("Alle")} →</button></div>;
  return (
    <Page title="Benachrichtigungen" actions={markAll}>
      <div className="toolbar">
        <div className="sg"><button className={!cat ? "on" : ""} onClick={() => setCat("")}>{t("Alle")}</button>{Object.entries(CAT).map(([k, l]) => <button key={k} className={cat === k ? "on" : ""} onClick={() => setCat(k)}>{t(l)}</button>)}</div>
        <label className="chk"><input type="checkbox" checked={unread} onChange={(e) => setUnread(e.target.checked)} /> {t("Ungelesen")}</label>
      </div>
      <Panel>{list}</Panel>
    </Page>
  );
}

// ───────── Profil & Sicherheit ─────────
export function Profile({ ctx, onPw, forced }: { ctx: Ctx; onPw: () => void; forced?: boolean }) {
  useLang();
  const [setup, setSetup] = useState<{ secret: string; otpauth: string } | null>(null);
  const [code, setCode] = useState("");
  const [en, setEn] = useState(!!ctx.me.totp_enabled);
  return (
    <Page title="Profil & Sicherheit" sub={`${ctx.me.first_name ?? ""} ${ctx.me.last_name ?? ""} · ${ctx.me.username}`}>
      {forced && <p className="banner-w">Für Super Admins ist die Zwei-Faktor-Anmeldung vorgeschrieben. Bitte jetzt einrichten.</p>}
      <div className="g2">
        <Panel title="Zwei-Faktor-Anmeldung">
          {en ? <>
            <p className="txt-green">✓ Aktiv. Bei jeder Anmeldung wird ein 6-stelliger Code aus der Authenticator-App verlangt.</p>
            <F label="Code zum Deaktivieren"><input className="in mono" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /></F>
            <button className="b b-ghost" onClick={() => act(ctx, () => api("POST", "/api/auth/2fa/disable", { code }), "2FA deaktiviert.").then((x) => { if (x) { setEn(false); setCode(""); } })}>{t("Deaktivieren")}</button>
          </> : !setup ? <>
            <p className="muted">Mit einer Authenticator-App (z. B. Google Authenticator, Microsoft Authenticator, 2FAS, 1Password).</p>
            <button className="b b-gold" onClick={() => act(ctx, () => api("POST", "/api/auth/2fa/setup")).then((r: any) => r && setSetup(r))}>{t("Einrichten")}</button>
          </> : <>
            <ol className="steps">
              <li>In der Authenticator-App „Konto hinzufügen“ → „Schlüssel eingeben“ wählen.</li>
              <li>Schlüssel eintragen: <code className="secret">{setup.secret.replace(/(.{4})/g, "$1 ").trim()}</code> (Konto: Lion Security, zeitbasiert).</li>
              <li>Am Handy direkt: <a href={setup.otpauth}>Link öffnen</a> (öffnet die App, falls installiert).</li>
              <li>Den angezeigten 6-stelligen Code hier eingeben:</li>
            </ol>
            <F label="Code"><input className="in mono" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus /></F>
            <button className="b b-gold" disabled={code.length !== 6} onClick={() => act(ctx, () => api("POST", "/api/auth/2fa/enable", { code }), "2FA aktiviert.").then((x) => { if (x) { setEn(true); setSetup(null); setCode(""); if (forced) location.reload(); } })}>{t("Aktivieren")}</button>
            <p className="muted small">Ein QR-Code wird nicht angezeigt (keine Fremdbibliothek); der Schlüssel funktioniert gleichwertig.</p>
          </>}
        </Panel>
        <Panel title="Konto">
          <div className="kv kv-1"><div><span>{t("Rolle")}</span><b>{ctx.me.role_label}</b></div><div><span>{t("Rechte")}</span><b>{ctx.perms.size}</b></div></div>
          <div className="btn-row"><button className="b b-ghost" onClick={onPw}>{t("Passwort ändern")}</button></div>
          <F label="Sprache"><div className="sg"><button className={getLang() === "de" ? "on" : ""} onClick={() => setLang("de")}>Deutsch</button><button className={getLang() === "en" ? "on" : ""} onClick={() => setLang("en")}>English</button></div></F>
        </Panel>
      </div>
    </Page>
  );
}

export { fD };
