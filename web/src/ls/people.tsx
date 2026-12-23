// Mitarbeiter (Liste, Profil, Freigabe, Zuweisungen) und Administratoren (Rollen & Rechte).
import { useState } from "react";
import { api } from "../api";
import { t, tr, useLang } from "../i18n";
import { Icon } from "../icons";
import { act, Ctx, E_STATUS, Empty, Err, ExportButtons, F, fD, fDT, fDTs, fDur, fMin, fT, Loading, Modal, Page, Panel, pct, qs, ReasonModal, S_STATUS, Table, Tag, useData, useLiveTick, V_STATUS, V_TYPE, LiveBadge, liveStatusAt, useNow, Person, Avatar, SearchInput, siteName, fitMenu } from "./common";
import { LiveActions } from "./live";

export { siteName };

export function Employees({ ctx, query }: { ctx: Ctx; query: URLSearchParams }) {
  useLang();
  const [status, setStatus] = useState(query.get("status") ?? "");
  const [q, setQ] = useState("");
  const [site, setSite] = useState("");
  const [create, setCreate] = useState(false);
  const tick = useLiveTick((e) => e.type === "employee" || e.type === "shift");
  const sites = useData<any>("/api/admin/sites");
  const { data, err, reload } = useData<any>(`/api/admin/employees${qs({ status, q, site_id: site })}`, [tick]);
  const tabs: [string, string][] = [["", "Alle"], ["pending", "wartet auf Freigabe"], ["active", "aktiv"], ["suspended", "gesperrt"], ["archived", "archiviert"]];
  return (
    <Page title="Mitarbeiter" icon="employees" sub={data ? t("{n} Einträge", { n: data.employees.length }) : undefined} actions={<>
      <ExportButtons kind="employees" query={{ status, q }} perms={ctx.perms} />
      {ctx.perms.has("employees.create") && <button className="btn btn-primary" onClick={() => setCreate(true)}><Icon n="userPlus" s={16} />{t("Mitarbeiter anlegen")}</button>}
    </>}>
      <div className="toolbar">
        <div className="seg">{tabs.map(([k, l]) => <button key={k} className={status === k ? "on" : ""} onClick={() => setStatus(k)}>{t(l)}</button>)}</div>
        <SearchInput value={q} onChange={setQ} placeholder="Name, Telefon, LS-0001…" />
        <select className="input input-sm" value={site} onChange={(e) => setSite(e.target.value)}><option value="">{t("Alle Objekte")}</option>{sites.data?.sites.map((s: any) => <option key={s.id} value={s.id}>{siteName(s)}</option>)}</select>
      </div>
      <Err e={err} retry={reload} />
      <Panel flush>
        {!data ? <Loading /> : <Table rows={data.employees} emptyIcon="users" empty={q || status || site ? "Keine Treffer für diese Filter." : "Noch keine Mitarbeiter."} onRow={(r: any) => ctx.nav(`/ls/employees/${r.id}`)} rowCls={(r: any) => r.status === "pending" ? "row-pending" : ""} cols={[
          { h: "Mitarbeiter", c: (r: any) => <Person name={r.name} sub={<span className="mono">{r.employee_no}</span>} /> },
          { h: "Telefon", c: (r: any) => <span className="mono">{r.phone ?? "–"}</span>, cls: "hide-sm" },
          { h: "Status", c: (r: any) => <span className="cell-stack"><Tag v={r.status} map={E_STATUS} />{r.on_shift && <span className="badge badge-success badge-ghost"><i className="dot dot-live" />{t("Im Dienst")}</span>}</span> },
          { h: "Registriert", c: (r: any) => fD(r.created_at), cls: "hide-sm" },
          { h: "Zuletzt aktiv", c: (r: any) => fDT(r.last_activity_at), cls: "hide-md" },
          { h: "Schichten", c: (r: any) => r.total_shifts, cls: "num hide-sm" },
          { h: "Stunden", c: (r: any) => fDur(r.total_ms), cls: "nowrap hide-md" },
          { h: "Pünktlichkeit", c: (r: any) => <Meter v={r.punctuality} />, cls: "hide-sm" },
          { h: "Verstöße", c: (r: any) => r.total_violations ? <span className="count count-red">{r.total_violations}</span> : <span className="count">0</span>, cls: "num" },
        ]} />}
      </Panel>
      {create && <CreateEmployee ctx={ctx} sites={sites.data?.sites ?? []} onClose={() => setCreate(false)} onDone={(id) => { setCreate(false); reload(); ctx.nav(`/ls/employees/${id}`); }} />}
    </Page>
  );
}

export function Meter({ v }: { v: number | null | undefined }) {
  if (v == null) return <span className="muted">–</span>;
  const tone = v >= 95 ? "ok" : v >= 80 ? "mid" : "low";
  return <span className={`meter meter-${tone}`}><span className="meter-t"><i style={{ width: `${Math.max(4, v)}%` }} /></span><b>{pct(v)}</b></span>;
}

function CreateEmployee({ ctx, sites, onClose, onDone }: { ctx: Ctx; sites: any[]; onClose: () => void; onDone: (id: number) => void }) {
  useLang();
  const [v, setV] = useState({ first_name: "", last_name: "", phone: "", password: "", username: "" });
  const [sel, setSel] = useState<number[]>([]);
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  return (
    <Modal title="Mitarbeiter anlegen" icon="userPlus" onClose={onClose} wide actions={<>
      <button className="btn btn-ghost" onClick={onClose}>{t("Abbrechen")}</button>
      <button className="btn btn-primary" onClick={async () => { const r: any = await act(ctx, () => api("POST", "/api/admin/employees", { ...v, site_ids: sel }), "Mitarbeiter angelegt."); if (r?.id) onDone(r.id); }}><Icon n="check" s={16} />{t("Anlegen")}</button>
    </>}>
      <div className="form-section"><h3>{t("Person")}</h3>
        <div className="fgrid">
          <F label="Vorname"><input className="input" value={v.first_name} onChange={set("first_name")} autoFocus /></F>
          <F label="Nachname"><input className="input" value={v.last_name} onChange={set("last_name")} /></F>
          <F label="Telefon" hint="z. B. 0151 2345678 – dient auch als Anmeldename"><input className="input" value={v.phone} onChange={set("phone")} inputMode="tel" /></F>
        </div>
      </div>
      <div className="form-section"><h3>{t("Zugang")}</h3>
        <div className="fgrid">
          <F label="Benutzername" hint="optional"><input className="input" value={v.username} onChange={set("username")} autoCapitalize="none" /></F>
          <F label="Startpasswort" hint="min. 10 Zeichen, Buchstaben + Ziffern; muss beim ersten Login geändert werden"><input className="input mono" value={v.password} onChange={set("password")} autoComplete="new-password" /></F>
        </div>
      </div>
      <div className="form-section"><h3>{t("Zugewiesene Objekte")}</h3>
        <div className="chips">{sites.filter((s) => s.active).map((s) => <button type="button" key={s.id} className={`chip chip-btn ${sel.includes(s.id) ? "on" : ""}`} onClick={() => setSel(sel.includes(s.id) ? sel.filter((x) => x !== s.id) : [...sel, s.id])}>{sel.includes(s.id) && <Icon n="check" s={13} />}{siteName(s)}</button>)}</div>
      </div>
    </Modal>
  );
}

export function EmployeeDetail({ ctx, id }: { ctx: Ctx; id: number }) {
  useLang();
  const tick = useLiveTick((e) => e.user_id === id || e.type === "shift" || e.type === "checkin" || e.type === "violation");
  const { data, err, reload } = useData<any>(`/api/admin/employees/${id}`, [tick]);
  const sites = useData<any>("/api/admin/sites");
  const [tab, setTab] = useState("overview");
  const [dlg, setDlg] = useState<string | null>(null);
  const now = useNow();
  if (!data) return <Page title="Mitarbeiter" back={() => ctx.nav("/ls/employees")}><Err e={err} retry={reload} />{!err && <Loading />}</Page>;
  const e = data.employee, st = data.stats;
  const doStatus = (a: string, reason?: string) => act(ctx, () => api("POST", `/api/admin/employees/${id}/${a}`, { reason }), "Gespeichert.").then((x) => { reload(); return x; });
  const active = data.shifts.find((s: any) => !s.ended_at);
  const tabs: [string, string, number?][] = [["overview", "Übersicht"], ["shifts", "Schichten", data.shifts.length], ["conf", "Meldungen", data.confirmations.length], ["viol", "Verstöße", data.violations.length], ["comments", "Disponenten-Kommentare", data.comments.length], ["activity", "Verlauf"]];
  return (
    <Page title={e.name} back={() => ctx.nav("/ls/employees")} sub={<><span className="mono">{e.employee_no}</span><span className="sep" />{e.phone ?? "–"}<span className="sep" /><Tag v={e.status} map={E_STATUS} /></>} actions={<>
      {e.phone && <a className="btn btn-secondary" href={`tel:${e.phone}`}><Icon n="phone" s={16} />{t("Anrufen")}</a>}
      {ctx.perms.has("employees.edit") && e.status === "pending" && <button className="btn btn-primary" onClick={() => doStatus("approve")}><Icon n="userCheck" s={16} />{t("Freigeben")}</button>}
      <MoreMenu items={[
        ctx.perms.has("employees.edit") && ["pencil", "Bearbeiten", () => setDlg("edit")],
        ctx.perms.has("employees.reset_password") && ["key", "Passwort zurücksetzen", () => setDlg("pw")],
        ctx.perms.has("employees.edit") && (e.status === "suspended" || e.status === "archived") && ["undo", "Entsperren", () => doStatus("restore")],
        ctx.perms.has("employees.archive") && e.status !== "archived" && ["archive", "Archivieren", () => setDlg("archive")],
        ctx.perms.has("employees.suspend") && (e.status === "active" || e.status === "pending") && ["ban", "Sperren", () => setDlg("suspend"), "danger"],
      ]} />
    </>}>
      {active && <Panel className="panel-live" title={<><span className="live-dot" />{t("Im Dienst")} · {tr(active.object)}</>} actions={<LiveBadge s={liveStatusAt(active, now)} />}>
        <div className="kv-inline">
          <span><small>{t("Beginn")}</small><b className="mono">{fT(active.started_at)}</b></span>
          <span><small>{t("Letzte Meldung")}</small><b className="mono">{fT(active.last_checkin_at)}</b></span>
          <span><small>{t("Nächste Frist")}</small><b className="mono">{fT(active.next_due_at)}</b></span>
        </div>
        <LiveActions r={{ ...active, status: liveStatusAt(active, now), phone: active.phone }} ctx={ctx} reload={reload} />
      </Panel>}
      <div className="kpis kpis-sm">
        <div className="kpi"><span className="kpi-ic"><Icon n="shifts" s={16} /></span><span className="kpi-v">{st.total_shifts}</span><span className="kpi-l">{t("Schichten")}</span></div>
        <div className="kpi"><span className="kpi-ic"><Icon n="clock" s={16} /></span><span className="kpi-v kpi-v-sm">{fDur(st.total_ms)}</span><span className="kpi-l">{t("Stunden")}</span></div>
        <div className="kpi"><span className="kpi-ic"><Icon n="checkCircle" s={16} /></span><span className="kpi-v">{st.confirmations}</span><span className="kpi-l">{t("Bestätigungen")}</span></div>
        <div className="kpi kpi-green"><span className="kpi-ic"><Icon n="percent" s={16} /></span><span className="kpi-v">{pct(st.punctuality)}</span><span className="kpi-l">{t("Pünktlichkeit")}</span></div>
        <div className="kpi"><span className="kpi-ic"><Icon n="hourglass" s={16} /></span><span className="kpi-v kpi-v-sm">{fMin(st.avg_delay_ms)}</span><span className="kpi-l">{t("Ø Verspätung")}</span></div>
        <div className={`kpi ${st.violations ? "kpi-red" : ""}`}><span className="kpi-ic"><Icon n="violation" s={16} /></span><span className="kpi-v">{st.violations}</span><span className="kpi-l">{t("Verstöße")}</span></div>
      </div>
      <div className="tabs">{tabs.map(([k, l, n]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{t(l)}{n ? <b>{n}</b> : null}</button>)}</div>
      <div className="tab-body" key={tab}>
        {tab === "overview" && <div className="g2">
          <Panel title="Zugewiesene Objekte" icon="mapPin" actions={ctx.perms.has("employees.edit") && <AssignPicker ctx={ctx} id={id} sites={sites.data?.sites ?? []} assigned={data.assignments} reload={reload} />}>
            {data.assignments.length ? <div className="chips">{data.assignments.map((a: any) => <span key={a.site_id} className="chip on"><Icon n="mapPin" s={13} />{a.name || tr(a.label)}{ctx.perms.has("employees.edit") && <button className="chip-x" aria-label={t("Entfernen")} onClick={() => act(ctx, () => api("POST", `/api/admin/employees/${id}/assign`, { site_id: a.site_id, remove: true })).then(reload)}><Icon n="x" s={12} /></button>}</span>)}</div>
              : <Empty icon="mapPin" text="Keine Objekte zugewiesen" sub="Der Mitarbeiter kann so keinen Dienst beginnen." />}
          </Panel>
          <Panel title="Profil" icon="user">
            <dl className="dl">
              <dt>{t("Personal-Nr.")}</dt><dd className="mono">{e.employee_no}</dd>
              <dt>{t("Benutzername")}</dt><dd className="mono">{e.username}</dd>
              <dt>{t("Registriert")}</dt><dd>{fDT(e.created_at)} · {e.source === "self" ? t("Selbstregistrierung") : t("durch Leitstelle")}</dd>
              <dt>{t("Zuletzt aktiv")}</dt><dd>{fDT(e.last_activity_at)}</dd>
              <dt>{t("Objekte gearbeitet")}</dt><dd>{st.objects_worked}</dd>
            </dl>
          </Panel>
        </div>}
        {tab === "shifts" && <Panel flush><Table rows={data.shifts} emptyIcon="shifts" onRow={(s: any) => ctx.nav(`/ls/shifts/${s.shift_id}`)} cols={[
          { h: "Beginn", c: (s: any) => fDT(s.started_at), cls: "nowrap" }, { h: "Ende", c: (s: any) => fDT(s.ended_at), cls: "nowrap" },
          { h: "Objekt", c: (s: any) => tr(s.object) }, { h: "Dauer", c: (s: any) => fDur((s.ended_at ?? now) - s.started_at), cls: "nowrap" },
          { h: "Status", c: (s: any) => <Tag v={s.status_db} map={S_STATUS} /> }, { h: "Verstöße", c: (s: any) => s.violations, cls: "num" },
        ]} /></Panel>}
        {tab === "conf" && <Panel flush><Table rows={data.confirmations} emptyIcon="checkCircle" cols={[
          { h: "Zeit", c: (c: any) => <span className="mono">{fDTs(c.checked_at)}</span>, cls: "nowrap" }, { h: "Frist", c: (c: any) => <span className="mono">{fDTs(c.due_at)}</span>, cls: "nowrap" },
          { h: "Objekt", c: (c: any) => tr(c.object) }, { h: "Verspätung", c: (c: any) => c.overdue_ms > 0 ? <span className="badge badge-danger">+{fMin(c.overdue_ms)}</span> : <span className="badge badge-success"><Icon n="check" s={12} />{t("pünktlich")}</span> },
        ]} /></Panel>}
        {tab === "viol" && <Panel flush><ViolationTable rows={data.violations} ctx={ctx} /></Panel>}
        {tab === "comments" && <Panel>{data.comments.length ? <ul className="feed">{data.comments.map((c: any) => <li key={c.id}><div className="feed-h"><Avatar name={c.author} size="sm" /><b>{c.author}</b><span>{fDT(c.created_at)}</span>{c.handed_name && <span className="badge badge-info"><Icon n="handover" s={12} />{c.handed_name}</span>}</div><p className="pre">{c.body}</p></li>)}</ul> : <Empty icon="message" />}</Panel>}
        {tab === "activity" && <Panel><AuditList rows={data.activity} /></Panel>}
      </div>
      {dlg === "suspend" && <ReasonModal title="Sperren" danger okLabel="Sperren" onClose={() => setDlg(null)} text={<p>{t("Alle Sitzungen werden sofort beendet.")}</p>} onOk={(r) => doStatus("suspend", r)} />}
      {dlg === "archive" && <ReasonModal title="Archivieren" icon="archive" okLabel="Archivieren" onClose={() => setDlg(null)} text={<p>{t("Historie bleibt vollständig erhalten.")}</p>} onOk={(r) => doStatus("archive", r)} />}
      {dlg === "pw" && <PasswordModal ctx={ctx} path={`/api/admin/employees/${id}/password`} onClose={() => setDlg(null)} />}
      {dlg === "edit" && <EditEmployee ctx={ctx} e={e} onClose={() => { setDlg(null); reload(); }} />}
    </Page>
  );
}

/** „Mehr“-Menü für seltene Aktionen (hält die Kopfzeile ruhig). */
export function MoreMenu({ items }: { items: (false | null | undefined | "" | [string, string, () => void, string?])[] }) {
  useLang();
  const [open, setOpen] = useState(false);
  const list = items.filter(Boolean) as [string, string, () => void, string?][];
  if (!list.length) return null;
  return (
    <div className="dd">
      <button className="btn btn-secondary btn-icon" aria-label={t("Weitere Aktionen")} aria-expanded={open} onClick={() => setOpen(!open)}><Icon n="moreH" s={18} /></button>
      {open && <><div className="pop-ov" onClick={() => setOpen(false)} /><div className="dd-menu dd-right" ref={fitMenu}>
        {list.map(([ic, l, fn, tone]) => <button key={l} className={tone === "danger" ? "dd-danger" : ""} onClick={() => { setOpen(false); fn(); }}><Icon n={ic} s={16} /><span><b>{t(l)}</b></span></button>)}
      </div></>}
    </div>
  );
}

function AssignPicker({ ctx, id, sites, assigned, reload }: { ctx: Ctx; id: number; sites: any[]; assigned: any[]; reload: () => void }) {
  useLang();
  const ids = new Set(assigned.map((a) => a.site_id));
  return (
    <select className="input input-sm" aria-label={t("Objekt zuweisen")} value="" onChange={(e) => e.target.value && act(ctx, () => api("POST", `/api/admin/employees/${id}/assign`, { site_id: +e.target.value }), "Zugewiesen.").then(reload)}>
      <option value="">+ {t("Objekt zuweisen")}</option>
      {sites.filter((s) => s.active && !ids.has(s.id)).map((s) => <option key={s.id} value={s.id}>{siteName(s)}</option>)}
    </select>
  );
}

function EditEmployee({ ctx, e, onClose }: { ctx: Ctx; e: any; onClose: () => void }) {
  useLang();
  const [v, setV] = useState({ first_name: e.first_name ?? "", last_name: e.last_name ?? "", phone: e.phone ?? "" });
  return (
    <Modal title="Bearbeiten" icon="pencil" onClose={onClose} actions={<><button className="btn btn-ghost" onClick={onClose}>{t("Abbrechen")}</button><button className="btn btn-primary" onClick={async () => { if (await act(ctx, () => api("POST", `/api/admin/employees/${e.id}`, v), "Gespeichert.")) onClose(); }}>{t("Speichern")}</button></>}>
      <div className="fgrid">
        <F label="Vorname"><input className="input" value={v.first_name} onChange={(x) => setV({ ...v, first_name: x.target.value })} /></F>
        <F label="Nachname"><input className="input" value={v.last_name} onChange={(x) => setV({ ...v, last_name: x.target.value })} /></F>
      </div>
      <F label="Telefon"><input className="input" value={v.phone} onChange={(x) => setV({ ...v, phone: x.target.value })} /></F>
    </Modal>
  );
}

export function PasswordModal({ ctx, path, onClose }: { ctx: Ctx; path: string; onClose: () => void }) {
  useLang();
  const gen = () => { const a = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"; const b = crypto.getRandomValues(new Uint8Array(12)); return [...b].map((x) => a[x % a.length]).join("") + "-" + (b[0] % 90 + 10); };
  const [pw, setPw] = useState(gen);
  return (
    <Modal title="Passwort zurücksetzen" icon="key" onClose={onClose} actions={<><button className="btn btn-ghost" onClick={onClose}>{t("Abbrechen")}</button><button className="btn btn-primary" onClick={async () => { if (await act(ctx, () => api("POST", path, { password: pw }), "Passwort gesetzt. Bitte sicher übermitteln.")) onClose(); }}>{t("Speichern")}</button></>}>
      <p className="modal-text">{t("Das neue Startpasswort muss bei der nächsten Anmeldung geändert werden. Alle Sitzungen werden beendet.")}</p>
      <F label="Startpasswort"><div className="input-ic"><Icon n="key" s={16} /><input className="input mono" value={pw} onChange={(e) => setPw(e.target.value)} /><button type="button" className="input-act" title={t("Neu erzeugen")} onClick={() => setPw(gen())}><Icon n="refresh" s={15} /></button></div></F>
      <button className="btn btn-ghost btn-sm" onClick={() => navigator.clipboard?.writeText(pw).then(() => ctx.toast(t("Kopiert."), "ok"))}><Icon n="copy" s={14} />{t("Kopieren")}</button>
    </Modal>
  );
}

export function ViolationTable({ rows, ctx }: { rows: any[]; ctx: Ctx }) {
  useLang();
  return <Table rows={rows} emptyIcon="award" empty="Keine Verstöße." onRow={ctx.perms.has("violations.view") ? (v: any) => ctx.nav(`/ls/violations/${v.id}`) : undefined} cols={[
    { h: "Nr.", c: (v: any) => <span className="mono strong">{v.no}</span> }, { h: "Erkannt", c: (v: any) => <span className="mono">{fDTs(v.occurred_at)}</span>, cls: "nowrap" },
    { h: "Mitarbeiter", c: (v: any) => <Person name={v.employee_name} size="sm" /> }, { h: "Objekt", c: (v: any) => tr(v.object_label ?? "–"), cls: "hide-sm" },
    { h: "Typ", c: (v: any) => <span className={`vtype v-${v.type}`}>{t(V_TYPE[v.type])}</span> }, { h: "Verspätung", c: (v: any) => v.overdue_ms ? <span className="mono">{fMin(v.overdue_ms)}</span> : "–", cls: "nowrap hide-sm" },
    { h: "Quelle", c: (v: any) => v.source === "system" ? <span className="muted"><Icon n="zap" s={13} /> {t("System")}</span> : <span><Icon n="user" s={13} /> {t("Leitstelle")}</span>, cls: "hide-md" }, { h: "Status", c: (v: any) => <Tag v={v.status} map={V_STATUS} /> },
  ]} />;
}

export const ACTION_LABEL: Record<string, string> = {
  "auth.login": "Anmeldung", "auth.logout": "Abmeldung", "auth.login_failed": "Fehlgeschlagene Anmeldung", "auth.session_timeout": "Sitzung abgelaufen",
  "auth.password_change": "Passwort geändert", "auth.2fa_enabled": "2FA aktiviert", "auth.2fa_disabled": "2FA deaktiviert",
  "employee.create": "Mitarbeiter angelegt", "employee.update": "Mitarbeiter bearbeitet", "employee.approve": "Mitarbeiter freigegeben", "employee.suspend": "Mitarbeiter gesperrt",
  "employee.restore": "Mitarbeiter entsperrt", "employee.archive": "Mitarbeiter archiviert", "employee.password_reset": "Passwort zurückgesetzt",
  "employee.assign": "Objekt zugewiesen", "employee.unassign": "Zuweisung entfernt", "comment.add": "Kommentar", "comment.handover": "An Disponent übergeben",
  "object.create": "Objekt angelegt", "object.update": "Objekt bearbeitet", "object.deactivate": "Objekt deaktiviert",
  "shift.create": "Schicht angelegt", "shift.adjust": "Schicht korrigiert", "shift.invalidate": "Schicht ungültig", "shift.close": "Schicht beendet (Leitstelle)",
  "shift.delete": "Schicht gelöscht", "shift.acknowledge": "Überfälligkeit quittiert",
  "violation.create": "Verstoß erfasst", "violation.status": "Verstoß-Status", "violation.comment": "Verstoß kommentiert", "violation.note": "Interne Notiz",
  "admin.create": "Administrator angelegt", "admin.permissions": "Rechte geändert", "admin.block": "Administrator gesperrt", "admin.unblock": "Administrator entsperrt",
  "admin.password_reset": "Admin-Passwort zurückgesetzt", "session.force_logout": "Sitzung beendet", "settings.update": "Einstellungen geändert",
  "settings.apply_running": "Auf laufende Schichten angewendet", "settings.retention_run": "Bereinigung ausgeführt", "report.export": "Export",
  "system.backup_download": "Sicherung heruntergeladen", "incident.update": "Vorkommnis bearbeitet",
};
const ACTION_ICON: Record<string, string> = { auth: "key", employee: "user", comment: "message", object: "objects", shift: "shifts", violation: "violation", admin: "admins", session: "sessions", settings: "settings", report: "download", system: "database", incident: "incidents" };
const ENTITY: Record<string, string> = { employee: "Mitarbeiter", admin: "Administrator", object: "Objekt", shift: "Schicht", violation: "Verstoß", session: "Sitzung", settings: "Einstellungen", report: "Bericht", user: "Benutzer", incident: "Vorkommnis", system: "System" };

export function AuditList({ rows }: { rows: any[] }) {
  useLang();
  const [open, setOpen] = useState<number | null>(null);
  if (!rows.length) return <Empty icon="audit" />;
  const pretty = (s: string | null) => { if (!s) return null; try { return JSON.stringify(JSON.parse(s), null, 2); } catch { return s; } };
  const grp = (r: any) => r.action.split(".")[0];
  return (
    <ul className="audit">
      {rows.map((r: any) => (
        <li key={r.id} className={`audit-${grp(r)} ${r.action === "auth.login_failed" ? "audit-fail" : ""} ${open === r.id ? "open" : ""}`}>
          <button className="audit-row" onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>
            <span className="audit-ic"><Icon n={ACTION_ICON[grp(r)] ?? "circle"} s={15} /></span>
            <span className="audit-m"><b>{t(ACTION_LABEL[r.action] ?? r.action)}</b>
              <small>{r.actor_name}{r.entity_type && <> · {t(ENTITY[r.entity_type] ?? r.entity_type)} {r.entity_type === "session" ? String(r.entity_id ?? "").slice(0, 8) : r.entity_id}</>}{r.description && <> · {tr(r.description)}</>}</small></span>
            <span className="audit-t mono">{fDTs(r.at)}</span>
            <Icon n="chevronDown" s={15} className="row-chev" />
          </button>
          {open === r.id && <div className="diff">
            {r.prev_value && <div><div className="label">{t("Vorher")}</div><pre>{pretty(r.prev_value)}</pre></div>}
            {r.new_value && <div><div className="label">{t("Nachher")}</div><pre>{pretty(r.new_value)}</pre></div>}
            <div className="diff-meta"><span><Icon n="globe" s={12} /> IP {r.ip ?? "–"}</span><span><Icon n="smartphone" s={12} /> {r.user_agent ?? "–"}</span><span className="mono">ID {r.uid}</span></div>
          </div>}
        </li>
      ))}
    </ul>
  );
}

// ───────── Administratoren ─────────
export function Admins({ ctx }: { ctx: Ctx }) {
  useLang();
  const { data, err, reload } = useData<any>("/api/admin/admins");
  const meta = useData<any>("/api/admin/me");
  const [edit, setEdit] = useState<any | null>(null);
  return (
    <Page title="Administratoren" icon="admins" sub={t("Rollen und Rechte werden bei jeder Aktion vom Server geprüft.")} actions={ctx.perms.has("admins.manage") && <button className="btn btn-primary" onClick={() => setEdit({})}><Icon n="plus" s={16} />{t("Administrator anlegen")}</button>}>
      <Err e={err} retry={reload} />
      {!data ? <Loading /> : <div className="card-grid">
        {data.admins.map((a: any) => (
          <button key={a.id} className={`admin-card ${a.status !== "active" ? "off" : ""}`} onClick={() => ctx.perms.has("admins.manage") && setEdit(a)} disabled={!ctx.perms.has("admins.manage")}>
            <div className="admin-card-h"><Avatar name={a.name} size="lg" tone={a.admin_role === "super_admin" ? "gold" : undefined} />
              <div><b>{a.name}</b><small className="mono">{a.username}</small></div>
              {a.id === ctx.me.id && <span className="badge badge-gold">{t("Sie")}</span>}</div>
            <div className="admin-card-tags">
              <span className={`badge ${a.admin_role === "super_admin" ? "badge-gold" : "badge-info"}`}><Icon n={a.admin_role === "super_admin" ? "star" : "shield"} s={12} />{t(a.role_label)}</span>
              <Tag v={a.status} map={E_STATUS} />
              {a.totp_enabled ? <span className="badge badge-success"><Icon n="fingerprint" s={12} />2FA</span> : <span className="badge badge-muted">{t("ohne 2FA")}</span>}
            </div>
            <div className="admin-card-f">
              <span><Icon n="key" s={13} />{t("{n} Rechte", { n: a.permissions.length })}</span>
              <span><Icon n="sessions" s={13} />{t("{n} Sitzungen", { n: a.active_sessions })}</span>
              <span><Icon n="clock" s={13} />{fDT(a.last_activity_at)}</span>
            </div>
          </button>
        ))}
      </div>}
      {edit && meta.data && <AdminEditor ctx={ctx} a={edit} meta={meta.data} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />}
    </Page>
  );
}

const PERM_GROUPS: [string, string][] = [["dashboard", "Übersicht"], ["live", "Übersicht"], ["employees", "Mitarbeiter"], ["objects", "Objekte"], ["shifts", "Schichten"], ["violations", "Verstöße & Vorkommnisse"], ["incidents", "Verstöße & Vorkommnisse"], ["analytics", "Analytics & Export"], ["reports", "Analytics & Export"], ["admins", "System"], ["audit", "System"], ["sessions", "System"], ["settings", "System"]];

function AdminEditor({ ctx, a, meta, onClose, onDone }: { ctx: Ctx; a: any; meta: any; onClose: () => void; onDone: () => void }) {
  useLang();
  const isNew = !a.id;
  const [v, setV] = useState({ username: "", first_name: a.first_name ?? "", last_name: a.last_name ?? "", phone: a.phone ?? "", password: "", admin_role: a.admin_role ?? "dispatcher" });
  const [perms, setPerms] = useState<string[]>(a.permissions ?? []);
  const [pw, setPw] = useState(false);
  const mine = ctx.perms;
  const self = a.id === ctx.me.id;
  const rolePerms: string[] = v.admin_role === "custom" ? perms : meta.roles[v.admin_role]?.perms ?? [];
  const save = async () => {
    const body: any = { ...v, permissions: perms };
    const r = await act(ctx, () => isNew ? api("POST", "/api/admin/admins", body) : api("POST", `/api/admin/admins/${a.id}`, { first_name: v.first_name, last_name: v.last_name, ...(self ? {} : { admin_role: v.admin_role, permissions: perms }) }), "Gespeichert.");
    if (r) onDone();
  };
  const groups = new Map<string, string[]>();
  for (const p of meta.all_permissions as string[]) { const g = PERM_GROUPS.find(([k]) => p.startsWith(k + "."))?.[1] ?? "System"; groups.set(g, [...(groups.get(g) ?? []), p]); }
  return (
    <Modal title={isNew ? "Administrator anlegen" : a.name} icon="admins" onClose={onClose} wide actions={<>
      {!isNew && !self && <button className="btn btn-ghost" onClick={() => act(ctx, () => api("POST", `/api/admin/admins/${a.id}`, { status: a.status === "active" ? "suspended" : "active" }), "Gespeichert.").then((x) => x && onDone())}><Icon n={a.status === "active" ? "ban" : "undo"} s={15} />{a.status === "active" ? t("Sperren") : t("Entsperren")}</button>}
      {!isNew && <button className="btn btn-ghost" onClick={() => setPw(true)}><Icon n="key" s={15} />{t("Passwort zurücksetzen")}</button>}
      <span className="flex1" />
      <button className="btn btn-ghost" onClick={onClose}>{t("Abbrechen")}</button>
      <button className="btn btn-primary" onClick={save}><Icon n="check" s={16} />{t("Speichern")}</button>
    </>}>
      {self && <p className="alert alert-info"><Icon n="info" s={16} /><span>{t("Eigene Rolle und Rechte können nicht selbst geändert werden.")}</span></p>}
      <div className="form-section"><h3>{t("Person & Zugang")}</h3>
        <div className="fgrid">
          {isNew && <F label="Benutzername"><input className="input" value={v.username} onChange={(e) => setV({ ...v, username: e.target.value })} autoCapitalize="none" /></F>}
          <F label="Vorname"><input className="input" value={v.first_name} onChange={(e) => setV({ ...v, first_name: e.target.value })} /></F>
          <F label="Nachname"><input className="input" value={v.last_name} onChange={(e) => setV({ ...v, last_name: e.target.value })} /></F>
          {isNew && <F label="Telefon" hint="optional"><input className="input" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></F>}
          {isNew && <F label="Startpasswort"><input className="input mono" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} autoComplete="new-password" /></F>}
        </div>
      </div>
      <div className="form-section"><h3>{t("Rolle")}</h3>
        <div className="role-grid">
          {Object.entries(meta.roles).map(([k, r]: any) => {
            const dis = self || (k === "super_admin" && ctx.me.admin_role !== "super_admin");
            return <button key={k} type="button" disabled={dis} className={`role-opt ${v.admin_role === k ? "on" : ""}`} onClick={() => setV({ ...v, admin_role: k })}>
              <Icon n={k === "super_admin" ? "star" : k === "custom" ? "settings" : k === "auditor" ? "eye" : k === "hr_manager" ? "users" : k === "dispatcher" ? "live" : "gauge"} s={18} />
              <b>{t(r.label)}</b><small>{k === "custom" ? t("Rechte einzeln wählen") : t("{n} Rechte", { n: r.perms.length })}</small>
            </button>;
          })}
        </div>
      </div>
      <div className="form-section"><h3>{t("Rechte")}{v.admin_role !== "custom" && <small> · {t("aus der Rollenvorlage")}</small>}</h3>
        {[...groups.entries()].map(([g, ps]) => (
          <div key={g} className="perm-group"><div className="perm-group-t">{t(g)}</div>
            <div className="perm-grid">
              {ps.map((p) => {
                const on = rolePerms.includes(p);
                const editable = v.admin_role === "custom" && !self && (mine.has(p) || ctx.me.admin_role === "super_admin");
                return <label key={p} className={`perm ${on ? "on" : ""} ${editable ? "" : "ro"}`}>
                  <input type="checkbox" className="cb" checked={on} disabled={!editable} onChange={() => setPerms(on ? perms.filter((x) => x !== p) : [...perms, p])} />
                  <span>{t(PERM_DE[p] ?? p)}</span><small className="mono">{p}</small>
                </label>;
              })}
            </div>
          </div>
        ))}
      </div>
      {pw && <PasswordModal ctx={ctx} path={`/api/admin/admins/${a.id}/password`} onClose={() => setPw(false)} />}
    </Modal>
  );
}

const PERM_DE: Record<string, string> = {
  "dashboard.view": "Dashboard ansehen", "live.view": "Live-Monitoring & Quittieren", "employees.view": "Mitarbeiter ansehen", "employees.create": "Mitarbeiter anlegen",
  "employees.edit": "Mitarbeiter bearbeiten/freigeben", "employees.suspend": "Mitarbeiter sperren", "employees.archive": "Mitarbeiter archivieren", "employees.reset_password": "Passwörter zurücksetzen",
  "objects.view": "Objekte ansehen", "objects.create": "Objekte anlegen", "objects.edit": "Objekte bearbeiten", "objects.deactivate": "Objekte deaktivieren",
  "shifts.view": "Schichten ansehen", "shifts.create": "Schichten manuell anlegen", "shifts.edit": "Schichten korrigieren/beenden", "shifts.invalidate": "Schichten ungültig markieren", "shifts.delete": "Schichten löschen",
  "violations.view": "Verstöße ansehen", "violations.manage": "Verstöße bearbeiten/anlegen", "incidents.view": "Vorkommnisse ansehen", "incidents.manage": "Vorkommnisse bearbeiten",
  "analytics.view": "Analytics ansehen", "reports.export": "Berichte exportieren", "admins.view": "Administratoren ansehen", "admins.manage": "Administratoren verwalten",
  "audit.view": "Admin-Journal ansehen", "sessions.view": "Sitzungen ansehen", "sessions.manage": "Sitzungen beenden", "settings.view": "Einstellungen ansehen", "settings.manage": "Einstellungen ändern",
};
