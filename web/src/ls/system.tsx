// Analytics, Admin-Journal, Sitzungen, Einstellungen, Benachrichtigungen, Profil & 2FA.
import { DevicePush } from "./devicePush";
import { useEffect, useState } from "react";
import { api, serverNow } from "../api";
import { getLang, setLang, LANGS, t, tr, useLang, locale } from "../i18n";
import { Icon } from "../icons";
import { act, Ctx, download, Empty, Err, ExportButtons, F, fD, fDT, fDTs, fDur, Loading, Page, Panel, PeriodPicker, pct, qs, Table, useData, useLiveTick, V_TYPE, Person, SearchInput, Avatar } from "./common";
import { ACTION_LABEL, AuditList, Meter } from "./people";
import { Pager } from "./ops";

const day = 86_400_000;

// ───────── Analytics ─────────
function Bars({ series, k, cls, label, icon }: { series: any[]; k: string; cls: string; label: string; icon: string }) {
  useLang();
  const max = Math.max(1, ...series.map((s) => s[k]));
  const total = series.reduce((a, s) => a + s[k], 0);
  const w = 100 / Math.max(1, series.length);
  const fmt = (d: string) => new Intl.DateTimeFormat(locale(), { day: "2-digit", month: "2-digit", timeZone: "UTC" }).format(Date.parse(d + "T12:00:00Z"));
  return (
    <figure className={`chart ${cls}`}>
      <figcaption><span><Icon n={icon} s={15} /><span className="cap-t">{t(label)}</span></span><b>{total}</b></figcaption>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label={t(label)}>
        {[0.25, 0.5, 0.75, 1].map((g) => <line key={g} x1="0" x2="100" y1={40 - g * 37} y2={40 - g * 37} className="grid" />)}
        {series.map((s, i) => { const h = Math.max(s[k] ? 1.2 : 0, (s[k] / max) * 37); return <rect key={i} x={i * w + w * 0.18} width={w * 0.64} y={40 - h} height={h} rx="0.6" className="bar"><title>{`${fmt(s.day)}: ${s[k]}`}</title></rect>; })}
      </svg>
      <div className="chart-x"><span>{series[0] && fmt(series[0].day)}</span><span>max {max}</span><span>{series.length > 0 && fmt(series[series.length - 1].day)}</span></div>
    </figure>
  );
}

export function Analytics({ ctx }: { ctx: Ctx }) {
  useLang();
  const [period, setPeriod] = useState(() => ({ key: "30", from: serverNow() - 30 * day, to: serverNow() + 60_000 }));
  const q = { from: Math.round(period.from), to: Math.round(period.to) };
  const { data, err, reload } = useData<any>(`/api/admin/analytics${qs(q)}`);
  return (
    <Page title="Analytics" icon="analytics" actions={<ExportButtons kind="analytics" query={q} perms={ctx.perms} />}>
      <div className="toolbar"><PeriodPicker value={period} onChange={setPeriod} /></div>
      <Err e={err} retry={reload} />
      {!data ? <><div className="kpis">{Array.from({ length: 5 }, (_, i) => <div key={i} className="sk sk-kpi" />)}</div><Loading /></> : <>
        <div className="kpis kpis-5">
          <div className="kpi"><span className="kpi-ic"><Icon n="shifts" s={18} /></span><span className="kpi-v">{data.kpi.shifts}</span><span className="kpi-l">{t("Schichten")}</span><span className="kpi-s">{t("Heute")} {data.kpi.shifts_today} · 7d {data.kpi.shifts_7d} · 30d {data.kpi.shifts_30d}</span></div>
          <div className="kpi"><span className="kpi-ic"><Icon n="clock" s={18} /></span><span className="kpi-v kpi-v-sm">{fDur(data.kpi.hours_ms)}</span><span className="kpi-l">{t("Stunden")}</span></div>
          <div className="kpi kpi-green"><span className="kpi-ic"><Icon n="percent" s={18} /></span><span className="kpi-v">{pct(data.kpi.punctuality)}</span><span className="kpi-l">{t("Pünktlichkeit")}</span></div>
          <div className="kpi"><span className="kpi-ic"><Icon n="checkCircle" s={18} /></span><span className="kpi-v">{data.kpi.confirmations}</span><span className="kpi-l">{t("Bestätigungen")}</span><span className="kpi-s">Ø {data.kpi.avg_confirmations_per_shift ?? "–"} {t("pro Schicht")}</span></div>
          <div className={`kpi ${data.kpi.violations ? "kpi-red" : ""}`}><span className="kpi-ic"><Icon n="violation" s={18} /></span><span className="kpi-v">{data.kpi.violations}</span><span className="kpi-l">{t("Verstöße")}</span></div>
        </div>
        <div className="g3">
          <Panel><Bars series={data.series} k="shifts" cls="c-gold" label="Schichten" icon="shifts" /></Panel>
          <Panel><Bars series={data.series} k="confirmations" cls="c-green" label="Bestätigungen" icon="checkCircle" /></Panel>
          <Panel><Bars series={data.series} k="violations" cls="c-red" label="Verstöße" icon="violation" /></Panel>
        </div>
        <Panel title="Verstöße nach Typ" icon="violation">
          <div className="type-bars">{Object.entries(data.kpi.by_type).map(([k, n]: any) => <div key={k}><span>{t(V_TYPE[k])}</span><div className="tbar"><i style={{ width: `${data.kpi.violations ? (n / data.kpi.violations) * 100 : 0}%` }} /></div><b>{n}</b></div>)}</div>
        </Panel>
        <div className="g2">
          <Panel title="Die zuverlässigsten Mitarbeiter" icon="award" flush><Table rows={data.most_disciplined} emptyIcon="award" onRow={(e: any) => ctx.nav(`/ls/employees/${e.user_id}`)} cols={[
            { h: "Mitarbeiter", c: (e: any) => <Person name={e.name} sub={e.employee_no} size="sm" /> }, { h: "Pünktlichkeit", c: (e: any) => <Meter v={e.punctuality} /> }, { h: "Bestätigungen", c: (e: any) => e.confirmations, cls: "num" }, { h: "Verstöße", c: (e: any) => e.violations, cls: "num" },
          ]} /></Panel>
          <Panel title="Die meisten Verstöße" icon="violation" flush><Table rows={data.most_violations} emptyIcon="award" empty="Keine Verstöße." onRow={(e: any) => ctx.nav(`/ls/employees/${e.user_id}`)} cols={[
            { h: "Mitarbeiter", c: (e: any) => <Person name={e.name} sub={e.employee_no} size="sm" /> }, { h: "Verstöße", c: (e: any) => <span className="count count-red">{e.violations}</span>, cls: "num" }, { h: "Pünktlichkeit", c: (e: any) => <Meter v={e.punctuality} /> },
          ]} /></Panel>
        </div>
        <Panel title="Objekte" icon="objects" flush><Table rows={data.objects} emptyIcon="objects" onRow={(o: any) => ctx.nav(`/ls/objects/${o.site_id}`)} cols={[
          { h: "Objekt", c: (o: any) => <b>{tr(o.object)}</b> }, { h: "Schichten", c: (o: any) => o.shifts, cls: "num" }, { h: "Stunden", c: (o: any) => fDur(o.hours_ms) }, { h: "Verstöße", c: (o: any) => o.violations ? <span className="count count-red">{o.violations}</span> : <span className="count">0</span>, cls: "num" },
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
  const { data, err, reload } = useData<any>(`/api/admin/audit${qs({ ...query, limit: 50, offset: page * 50 })}`, [tick]);
  return (
    <Page title="Admin-Journal" icon="audit" sub={<><Icon n="lock" s={13} />{t("Unveränderlich – Einträge können von niemandem geändert oder gelöscht werden.")}</>} actions={<ExportButtons kind="audit" query={query} perms={ctx.perms} />}>
      <div className="toolbar">
        <PeriodPicker value={period} onChange={(p) => { setPeriod(p); setPage(0); }} />
        <select className="input input-sm" value={action} onChange={(e) => { setAction(e.target.value); setPage(0); }}><option value="">{t("Alle Aktionen")}</option>{Object.entries(ACTION_LABEL).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select>
        {admins.data && <select className="input input-sm" value={actor} onChange={(e) => { setActor(e.target.value); setPage(0); }}><option value="">{t("Alle Administratoren")}</option>{admins.data.admins.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
        <SearchInput value={q} onChange={(v) => { setQ(v); setPage(0); }} />
      </div>
      <Err e={err} retry={reload} />
      <Panel flush>{!data ? <Loading /> : <><AuditList rows={data.rows} /><Pager total={data.total} page={page} setPage={setPage} size={50} /></>}</Panel>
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
    <Page title="Sitzungen" icon="sessions" sub={t("Anmeldungen der Leitstelle")}>
      <div className="toolbar"><div className="seg"><button className={activeOnly ? "on" : ""} onClick={() => setActiveOnly(true)}>{t("Nur aktive")}</button><button className={!activeOnly ? "on" : ""} onClick={() => setActiveOnly(false)}>{t("Alle")}</button></div></div>
      <Err e={err} retry={reload} />
      <Panel flush>{!data ? <Loading /> : <Table rows={data.sessions} emptyIcon="sessions" rowCls={(s: any) => s.uid === ctx.me.session_uid ? "row-me" : ""} cols={[
        { h: "Administrator", c: (s: any) => <Person name={s.name} sub={s.uid === ctx.me.session_uid ? <span className="txt-gold">{t("Diese Sitzung")}</span> : s.username} /> },
        { h: "Gerät", c: (s: any) => <span className="dev"><Icon n={/iOS|Android/.test(s.device) ? "smartphone" : "monitor"} s={15} />{s.device} · {s.browser}</span> },
        { h: "IP", c: (s: any) => <span className="mono">{s.ip ?? "–"}</span>, cls: "hide-sm" },
        { h: "Beginn", c: (s: any) => <span className="mono">{fDTs(s.created_at)}</span>, cls: "nowrap hide-sm" }, { h: "Zuletzt aktiv", c: (s: any) => <span className="mono">{fDTs(s.last_activity_at)}</span>, cls: "nowrap" },
        { h: "Dauer", c: (s: any) => fDur(s.duration_ms), cls: "hide-md" },
        { h: "Status", c: (s: any) => s.active ? <span className="badge badge-success"><i className="dot dot-live" />{t("aktiv")}</span> : <span className="badge badge-muted">{t(END_LABEL[s.end_reason] ?? s.end_reason ?? "")}</span> },
        { h: "", c: (s: any) => s.active && s.uid !== ctx.me.session_uid && ctx.perms.has("sessions.manage") ? <button className="btn btn-ghost btn-sm btn-ghost-danger" onClick={() => act(ctx, () => api("POST", `/api/admin/sessions/${s.uid}/end`), "Sitzung beendet.").then(reload)}><Icon n="logout" s={14} />{t("Beenden")}</button> : null, cls: "cell-actions" },
      ]} />}</Panel>
    </Page>
  );
}

// ───────── Einstellungen ─────────
const SETTING_FIELDS: { k: string; label: string; type: "num" | "bool" | "time" | "sel"; opts?: string[]; group: string; hint?: string; unit?: string }[] = [
  { k: "checkin_interval_min", label: "Kontrollintervall", type: "num", unit: "min", group: "Kontrolle", hint: "Abstand zwischen zwei Meldungen" },
  { k: "warn_min", label: "Vorwarnung PENDING", type: "num", unit: "min", group: "Kontrolle", hint: "Minuten vor der Frist" },
  { k: "critical_after_min", label: "CRITICAL nach", type: "num", unit: "min", group: "Kontrolle", hint: "Minuten Überfälligkeit" },
  { k: "require_assignment", label: "Dienst nur auf zugewiesenen Objekten", type: "bool", group: "Kontrolle" },
  { k: "reminder_enabled", label: "Push-Erinnerungen an Mitarbeiter", type: "bool", group: "Benachrichtigungen" },
  { k: "prewarn_min", label: "Push-Vorwarnung", type: "num", unit: "min", group: "Benachrichtigungen", hint: "Minuten vor der Frist" },
  { k: "reminder_repeat_min", label: "Erinnerung wiederholen alle", type: "num", unit: "min", group: "Benachrichtigungen", hint: "0 = aus" },
  { k: "escalation_enabled", label: "Push an Leitstelle bei Überfälligkeit", type: "bool", group: "Benachrichtigungen" },
  { k: "escalation_after_min", label: "Eskalation nach", type: "num", unit: "min", group: "Benachrichtigungen" },
  { k: "day_start", label: "Tagschicht von", type: "time", group: "Schichtzeiten" }, { k: "day_end", label: "Tagschicht bis", type: "time", group: "Schichtzeiten" },
  { k: "night_start", label: "Nachtschicht von", type: "time", group: "Schichtzeiten" }, { k: "night_end", label: "Nachtschicht bis", type: "time", group: "Schichtzeiten" },
  { k: "self_registration", label: "Selbstregistrierung erlauben", type: "bool", group: "Konten & Sicherheit" },
  { k: "admin_session_idle_min", label: "Admin-Sitzung endet nach Leerlauf", type: "num", unit: "min", group: "Konten & Sicherheit" },
  { k: "employee_session_days", label: "Mitarbeiter-Sitzung", type: "num", unit: "Tage", group: "Konten & Sicherheit" },
  { k: "login_max_attempts", label: "Fehlversuche bis Sperre (5 min)", type: "num", group: "Konten & Sicherheit" },
  { k: "require_2fa_super_admin", label: "2FA für Super Admins vorschreiben", type: "bool", group: "Konten & Sicherheit" },
  { k: "default_language", label: "Standardsprache", type: "sel", opts: ["de", "ru", "en"], group: "Allgemein", hint: "Für neue Geräte, solange niemand selbst wählt" },
  { k: "timezone", label: "Zeitzone", type: "sel", opts: ["Europe/Berlin", "Europe/Vienna", "Europe/Zurich", "Europe/Amsterdam", "Europe/Paris", "Europe/Warsaw", "Europe/London", "UTC"], group: "Allgemein", hint: "Anzeige und Berechnung erfolgen derzeit in Europe/Berlin." },
  { k: "retention_days", label: "Aufbewahrung Schichten/Meldungen", type: "num", unit: "Tage", group: "Allgemein" },
];
const GROUP_ICON: Record<string, string> = { "Kontrolle": "timer", "Benachrichtigungen": "bell", "Schichtzeiten": "calendar", "Konten & Sicherheit": "lock", "Allgemein": "settings" };

export function Settings({ ctx }: { ctx: Ctx }) {
  useLang();
  const { data, err, reload } = useData<any>("/api/admin/settings");
  const sys = useData<any>("/api/admin/system");
  const [v, setV] = useState<Record<string, string>>({});
  const [apply, setApply] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setV(data.settings); }, [data]);
  const canEdit = ctx.perms.has("settings.manage");
  if (!data) return <Page title="Einstellungen" icon="settings"><Err e={err} retry={reload} />{!err && <Loading />}</Page>;
  const changed = Object.fromEntries(Object.entries(v).filter(([k, x]) => data.settings[k] !== x && SETTING_FIELDS.some((f) => f.k === k)));
  const nChanged = Object.keys(changed).length;
  const groups = [...new Set(SETTING_FIELDS.map((f) => f.group))];
  const langLabel = (c: string) => LANGS.find((l) => l.code === c)?.label ?? c;
  const save = async () => { setBusy(true); await act(ctx, () => api("POST", "/api/admin/settings", { ...changed, ...(apply ? { apply_running: true } : {}) }), "Gespeichert."); setBusy(false); setApply(false); reload(); };
  return (
    <Page title="Einstellungen" icon="settings" sub={t("Version {n}", { n: data.version })}>
      <div className="g2">
        {groups.map((g) => (
          <Panel key={g} title={g} icon={GROUP_ICON[g]}>
            <div className="set-list">
              {SETTING_FIELDS.filter((f) => f.group === g).map((f) => (
                <label key={f.k} className={`set ${changed[f.k] !== undefined ? "set-ch" : ""}`}>
                  <span className="set-l"><b>{t(f.label)}</b>{f.hint && <small>{t(f.hint)}</small>}</span>
                  {f.type === "bool" ? <input type="checkbox" className="switch" disabled={!canEdit} checked={v[f.k] === "1"} onChange={(e) => setV({ ...v, [f.k]: e.target.checked ? "1" : "0" })} />
                    : f.type === "sel" ? <select className="input input-sm" disabled={!canEdit} value={v[f.k] ?? ""} onChange={(e) => setV({ ...v, [f.k]: e.target.value })}>{f.opts!.map((o) => <option key={o} value={o}>{f.k === "default_language" ? langLabel(o) : o}</option>)}</select>
                    : <span className="input-unit"><input className="input input-sm" disabled={!canEdit} type={f.type === "time" ? "time" : "number"} value={v[f.k] ?? ""} onChange={(e) => setV({ ...v, [f.k]: e.target.value })} />{f.unit && <em>{t(f.unit)}</em>}</span>}
                </label>
              ))}
              {g === "Kontrolle" && canEdit && <label className="set"><span className="set-l"><b>{t("Auf laufende Schichten anwenden")}</b><small>{t("Nur das aktuelle Fenster ändert sich, bisherige Meldungen/Verstöße bleiben.")}</small></span><input type="checkbox" className="switch" checked={apply} onChange={(e) => setApply(e.target.checked)} /></label>}
            </div>
          </Panel>
        ))}
        <Panel title="Systemzustand" icon="server">
          {sys.data ? <div className="health">
            <div className={`health-main ${sys.data.tick_ok ? "ok" : "bad"}`}><Icon n={sys.data.tick_ok ? "checkCircle" : "violation"} s={22} /><div><b>{sys.data.tick_ok ? t("Hintergrundprüfung läuft") : t("Hintergrundprüfung meldet sich nicht")}</b><small>{t("Zuletzt")}: {sys.data.last_tick_at ? fDTs(sys.data.last_tick_at) : "–"}</small></div></div>
            <div className="health-grid">{Object.entries(sys.data.counts).map(([k, n]: any) => <div key={k}><b>{n}</b><span>{t(COUNT_LABEL[k] ?? k)}</span></div>)}</div>
          </div> : <Loading rows={2} />}
          <div className="btn-row">
            {ctx.me.admin_role === "super_admin" && <button className="btn btn-secondary" onClick={() => download("/api/admin/backup")}><Icon n="database" s={16} />{t("Sicherung herunterladen")}</button>}
            {canEdit && <button className="btn btn-ghost" onClick={() => act(ctx, () => api("POST", "/api/admin/retention/run"), "Bereinigung ausgeführt.")}><Icon n="trash" s={16} />{t("Bereinigung jetzt")}</button>}
          </div>
          <p className="hint">{t("Sicherung = JSON-Export aller Betriebsdaten ohne Passwörter und 2FA-Geheimnisse. Wiederherstellung erfolgt manuell (keine Import-Funktion in der Oberfläche).")}</p>
        </Panel>
      </div>
      <Panel title="Änderungsverlauf" icon="history" flush>
        <Table rows={data.history} emptyIcon="history" cols={[
          { h: "Zeit", c: (h: any) => <span className="mono">{fDT(h.created_at)}</span>, cls: "nowrap" }, { h: "Version", c: (h: any) => <span className="badge badge-muted">v{h.version}</span> }, { h: "Administrator", c: (h: any) => h.admin_name ? <Person name={h.admin_name} size="sm" /> : "–" },
          { h: "Einstellung", c: (h: any) => t(SETTING_FIELDS.find((f) => f.k === h.key)?.label ?? h.key) }, { h: "Vorher", c: (h: any) => <span className="mono strike">{h.old_value}</span> }, { h: "Nachher", c: (h: any) => <span className="mono strong">{h.new_value}</span> },
        ]} />
      </Panel>
      {canEdit && (nChanged > 0 || apply) && <div className="savebar">
        <span><Icon n="info" s={16} />{t("{n} ungespeicherte Änderungen", { n: nChanged })}</span>
        <button className="btn btn-ghost" onClick={() => { setV(data.settings); setApply(false); }}>{t("Verwerfen")}</button>
        <button className="btn btn-primary" disabled={busy} onClick={save}>{busy && <span className="spin" />}{t("Speichern")}</button>
      </div>}
    </Page>
  );
}
const COUNT_LABEL: Record<string, string> = { users: "Benutzer", sites: "Objekte", shifts: "Schichten", checkins: "Meldungen", violations: "Verstöße", audit: "Journal-Einträge", sessions: "Sitzungen", photos: "Fotos" };

// ───────── Benachrichtigungen ─────────
const CAT: Record<string, [string, string]> = { shift: ["Schicht", "shifts"], confirmation: ["Bestätigung", "checkCircle"], violation: ["Verstoß", "violation"], critical: ["Kritisch", "siren"], employee: ["Mitarbeiter", "user"], admin: ["Administration", "admins"], system: ["System", "server"] };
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
  const list = !data ? <Loading rows={4} /> : !data.rows.length ? <Empty icon="inbox" text="Keine Benachrichtigungen." sub="Neue Ereignisse erscheinen hier in Echtzeit." /> : (
    <ul className="inbox">
      {data.rows.map((n: any) => (
        <li key={n.id} className={`notice notice-${n.priority} ${n.read_at ? "" : "unread"}`} onClick={() => open(n)}>
          <span className="notice-ic"><Icon n={CAT[n.category]?.[1] ?? "info"} s={16} /></span>
          <div><b>{tr(n.title)}</b>{n.body && <p>{tr(n.body)}</p>}<small>{t(CAT[n.category]?.[0] ?? n.category)} · {fDTs(n.created_at)}</small></div>
        </li>
      ))}
    </ul>
  );
  const markAll = <button className="btn btn-ghost btn-sm" onClick={() => act(ctx, () => api("POST", "/api/inbox/read", { all: true })).then(reload)}><Icon n="checkCircle" s={14} />{t("Alle als gelesen markieren")}</button>;
  if (compact) return <div className="pop pop-inbox"><div className="pop-h"><b>{t("Benachrichtigungen")}</b>{markAll}</div><div className="pop-b">{list}</div><button className="pop-f" onClick={() => { onPick?.(); ctx.nav("/ls/notifications"); }}>{t("Alle anzeigen")}<Icon n="arrowRight" s={14} /></button></div>;
  return (
    <Page title="Benachrichtigungen" icon="bell" actions={markAll}>
      <div className="toolbar">
        <div className="seg"><button className={!cat ? "on" : ""} onClick={() => setCat("")}>{t("Alle")}</button>{Object.entries(CAT).map(([k, [l]]) => <button key={k} className={cat === k ? "on" : ""} onClick={() => setCat(k)}>{t(l)}</button>)}</div>
        <label className="chk"><input type="checkbox" className="cb" checked={unread} onChange={(e) => setUnread(e.target.checked)} /> {t("Nur ungelesene")}</label>
      </div>
      <Panel flush>{list}</Panel>
    </Page>
  );
}

// ───────── Profil & Sicherheit ─────────
export function Profile({ ctx, onPw, forced }: { ctx: Ctx; onPw: () => void; forced?: boolean }) {
  useLang();
  const [setup, setSetup] = useState<{ secret: string; otpauth: string } | null>(null);
  const [code, setCode] = useState("");
  const [en, setEn] = useState(!!ctx.me.totp_enabled);
  const name = [ctx.me.first_name, ctx.me.last_name].filter(Boolean).join(" ") || ctx.me.username;
  return (
    <Page title="Profil & Sicherheit" icon="user">
      {forced && <div className="alert alert-warning"><Icon n="fingerprint" s={16} /><span>{t("Für Super Admins ist die Zwei-Faktor-Anmeldung vorgeschrieben. Bitte jetzt einrichten.")}</span></div>}
      <div className="profile-hero"><Avatar name={name} size="lg" tone="gold" /><div><h2>{name}</h2><span className="mono">{ctx.me.username}</span></div><span className="badge badge-gold"><Icon n="shield" s={12} />{t(ctx.me.role_label ?? "")}</span></div>
      <DevicePush />
      <div className="g2">
        <Panel title="Zwei-Faktor-Anmeldung" icon="fingerprint">
          {ctx.me.shared ? <div className="alert alert-info"><Icon n="info" s={16} /><span>{t("Gemeinsames Leitstellen-Konto: Zugangsdaten sind fest, 2FA ist hier nicht möglich.")}</span></div> : en ? <>
            <div className="health-main ok"><Icon n="checkCircle" s={22} /><div><b>{t("Aktiv")}</b><small>{t("Bei jeder Anmeldung wird ein 6-stelliger Code aus der Authenticator-App verlangt.")}</small></div></div>
            <F label="Code zum Deaktivieren"><input className="input mono otp" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /></F>
            <div className="btn-row"><button className="btn btn-ghost btn-ghost-danger" disabled={code.length !== 6} onClick={() => act(ctx, () => api("POST", "/api/auth/2fa/disable", { code }), "2FA deaktiviert.").then((x) => { if (x) { setEn(false); setCode(""); } })}>{t("Deaktivieren")}</button></div>
          </> : !setup ? <>
            <p className="modal-text">{t("Mit einer Authenticator-App (z. B. Google Authenticator, Microsoft Authenticator, 2FAS, 1Password).")}</p>
            <div className="btn-row"><button className="btn btn-primary" onClick={() => act(ctx, () => api("POST", "/api/auth/2fa/setup")).then((r: any) => r?.secret && setSetup(r))}><Icon n="fingerprint" s={16} />{t("Einrichten")}</button></div>
          </> : <>
            <ol className="steps">
              <li>{t("In der Authenticator-App „Konto hinzufügen“ → „Schlüssel eingeben“ wählen.")}</li>
              <li>{t("Schlüssel eintragen (Konto: Lion Security, zeitbasiert):")}<code className="secret">{setup.secret.replace(/(.{4})/g, "$1 ").trim()}</code></li>
              <li>{t("Am Handy direkt:")} <a href={setup.otpauth}>{t("Link öffnen")}</a></li>
              <li>{t("Den angezeigten 6-stelligen Code hier eingeben:")}</li>
            </ol>
            <F label="Code"><input className="input mono otp" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus /></F>
            <div className="btn-row"><button className="btn btn-primary" disabled={code.length !== 6} onClick={() => act(ctx, () => api("POST", "/api/auth/2fa/enable", { code }), "2FA aktiviert.").then((x) => { if (x) { setEn(true); setSetup(null); setCode(""); if (forced) location.reload(); } })}><Icon n="check" s={16} />{t("Aktivieren")}</button></div>
            <p className="hint">{t("Ein QR-Code wird nicht angezeigt (keine Fremdbibliothek); der Schlüssel funktioniert gleichwertig.")}</p>
          </>}
        </Panel>
        <Panel title="Konto" icon="key">
          <dl className="dl"><dt>{t("Rolle")}</dt><dd>{t(ctx.me.role_label ?? "")}</dd><dt>{t("Rechte")}</dt><dd>{ctx.perms.size}</dd></dl>
          {!ctx.me.shared && <div className="btn-row"><button className="btn btn-secondary" onClick={onPw}><Icon n="key" s={16} />{t("Passwort ändern")}</button></div>}
          <div className="field"><span>{t("Sprache")}</span>
            <div className="lang-cards">{LANGS.map((l) => <button key={l.code} className={`lang-card ${getLang() === l.code ? "on" : ""}`} onClick={() => setLang(l.code)}><b>{l.short}</b><span>{l.label}</span>{getLang() === l.code && <Icon n="check" s={14} />}</button>)}</div>
          </div>
        </Panel>
      </div>
    </Page>
  );
}

export { fD };
