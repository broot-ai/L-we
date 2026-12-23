// Mitarbeiter (Liste, Profil, Freigabe, Zuweisungen) und Administratoren (Rollen & Rechte).
import { useState } from "react";
import { api } from "../api";
import { t, useLang } from "../i18n";
import { siteLabel } from "../../../server/lib/sites";
import { act, Ctx, E_STATUS, Empty, Err, ExportButtons, F, fD, fDT, fDTs, fDur, fMin, fT, Loading, Modal, Page, Panel, pct, qs, ReasonModal, S_STATUS, Table, Tag, useData, useLiveTick, V_STATUS, V_TYPE, LiveBadge, liveStatusAt, useNow } from "./common";
import { LiveActions } from "./live";

export const siteName = (s: { name?: string | null; code: string }) => s.name || siteLabel(s.code);

export function Employees({ ctx, query }: { ctx: Ctx; query: URLSearchParams }) {
  useLang();
  const [status, setStatus] = useState(query.get("status") ?? "");
  const [q, setQ] = useState("");
  const [site, setSite] = useState("");
  const [create, setCreate] = useState(false);
  const tick = useLiveTick((e) => e.type === "employee" || e.type === "shift");
  const sites = useData<any>("/api/admin/sites");
  const { data, err, reload } = useData<any>(`/api/admin/employees${qs({ status, q, site_id: site })}`, [tick]);
  return (
    <Page title="Mitarbeiter" actions={<>
      <ExportButtons kind="employees" query={{ status, q }} perms={ctx.perms} />
      {ctx.perms.has("employees.create") && <button className="b b-gold" onClick={() => setCreate(true)}>+ {t("Mitarbeiter anlegen")}</button>}
    </>}>
      <div className="toolbar">
        <div className="sg">{[["", "Alle"], ["pending", "wartet auf Freigabe"], ["active", "aktiv"], ["suspended", "gesperrt"], ["archived", "archiviert"]].map(([k, l]) => <button key={k} className={status === k ? "on" : ""} onClick={() => setStatus(k)}>{t(l)}</button>)}</div>
        <input className="in in-sm" placeholder={t("Suchen…")} value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="in in-sm" value={site} onChange={(e) => setSite(e.target.value)}><option value="">{t("Objekte")}: {t("Alle")}</option>{sites.data?.sites.map((s: any) => <option key={s.id} value={s.id}>{siteName(s)}</option>)}</select>
      </div>
      <Err e={err} />
      <Panel>
        {!data ? <Loading /> : <Table rows={data.employees} onRow={(r: any) => ctx.nav(`/ls/employees/${r.id}`)} rowCls={(r: any) => r.status === "pending" ? "row-pending" : ""} cols={[
          { h: "Personal-Nr.", c: (r: any) => <span className="mono">{r.employee_no}</span> },
          { h: "Name", c: (r: any) => <><b>{r.name}</b>{r.on_shift && <span className="tag tag-green" style={{ marginLeft: 6 }}>{t("Im Dienst")}</span>}</> },
          { h: "Telefon", c: (r: any) => r.phone ?? "–" },
          { h: "Status", c: (r: any) => <Tag v={r.status} map={E_STATUS} /> },
          { h: "Registriert", c: (r: any) => fD(r.created_at) },
          { h: "Zuletzt aktiv", c: (r: any) => fDT(r.last_activity_at) },
          { h: "Schichten", c: (r: any) => r.total_shifts, cls: "num" },
          { h: "Stunden", c: (r: any) => fDur(r.total_ms), cls: "nowrap" },
          { h: "Pünktlichkeit", c: (r: any) => pct(r.punctuality), cls: "num" },
          { h: "Verstöße", c: (r: any) => r.total_violations ? <span className="tag tag-red">{r.total_violations}</span> : 0, cls: "num" },
        ]} />}
      </Panel>
      {create && <CreateEmployee ctx={ctx} sites={sites.data?.sites ?? []} onClose={() => setCreate(false)} onDone={(id) => { setCreate(false); reload(); ctx.nav(`/ls/employees/${id}`); }} />}
    </Page>
  );
}

function CreateEmployee({ ctx, sites, onClose, onDone }: { ctx: Ctx; sites: any[]; onClose: () => void; onDone: (id: number) => void }) {
  const [v, setV] = useState({ first_name: "", last_name: "", phone: "", password: "", username: "" });
  const [sel, setSel] = useState<number[]>([]);
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  return (
    <Modal title="Mitarbeiter anlegen" onClose={onClose} wide actions={<>
      <button className="b b-ghost" onClick={onClose}>{t("Abbrechen")}</button>
      <button className="b b-gold" onClick={async () => { const r: any = await act(ctx, () => api("POST", "/api/admin/employees", { ...v, site_ids: sel }), "Mitarbeiter angelegt."); if (r) onDone(r.id); }}>{t("Anlegen")}</button>
    </>}>
      <div className="fgrid">
        <F label="Vorname"><input className="in" value={v.first_name} onChange={set("first_name")} autoFocus /></F>
        <F label="Nachname"><input className="in" value={v.last_name} onChange={set("last_name")} /></F>
        <F label="Telefon" hint="z. B. 0151 2345678 – dient auch als Anmeldename"><input className="in" value={v.phone} onChange={set("phone")} inputMode="tel" /></F>
        <F label="Benutzername" hint="optional"><input className="in" value={v.username} onChange={set("username")} autoCapitalize="none" /></F>
        <F label="Startpasswort" hint="min. 10 Zeichen, Buchstaben + Ziffern; muss beim ersten Login geändert werden"><input className="in" value={v.password} onChange={set("password")} autoComplete="new-password" /></F>
      </div>
      <F label="Zugewiesene Objekte">
        <div className="chips">{sites.filter((s) => s.active).map((s) => <button type="button" key={s.id} className={`chip ${sel.includes(s.id) ? "on" : ""}`} onClick={() => setSel(sel.includes(s.id) ? sel.filter((x) => x !== s.id) : [...sel, s.id])}>{siteName(s)}</button>)}</div>
      </F>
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
  if (!data) return <Page title="Mitarbeiter"><Err e={err} />{!err && <Loading />}</Page>;
  const e = data.employee, st = data.stats;
  const doStatus = (a: string, reason?: string) => act(ctx, () => api("POST", `/api/admin/employees/${id}/${a}`, { reason }), "Gespeichert.").then((x) => { reload(); return x; });
  const active = data.shifts.find((s: any) => !s.ended_at);
  const tabs: [string, string][] = [["overview", "Statistik"], ["shifts", "Schichten"], ["conf", "Meldungen"], ["viol", "Verstöße"], ["comments", "Disponenten-Kommentare"], ["activity", "Verlauf"]];
  return (
    <Page title={e.name} sub={<><span className="mono">{e.employee_no}</span> · {e.phone ?? "–"} · <Tag v={e.status} map={E_STATUS} /></>} actions={<>
      <button className="b b-ghost" onClick={() => ctx.nav("/ls/employees")}>‹ {t("Zurück")}</button>
      {e.phone && <a className="b b-ghost" href={`tel:${e.phone}`}>☎ {t("Anrufen")}</a>}
      {ctx.perms.has("employees.edit") && e.status === "pending" && <button className="b b-gold" onClick={() => doStatus("approve")}>✓ {t("Freigeben")}</button>}
      {ctx.perms.has("employees.edit") && <button className="b b-ghost" onClick={() => setDlg("edit")}>{t("Bearbeiten")}</button>}
      {ctx.perms.has("employees.reset_password") && <button className="b b-ghost" onClick={() => setDlg("pw")}>{t("Passwort zurücksetzen")}</button>}
      {ctx.perms.has("employees.suspend") && (e.status === "active" || e.status === "pending") && <button className="b b-danger" onClick={() => setDlg("suspend")}>{t("Sperren")}</button>}
      {ctx.perms.has("employees.edit") && (e.status === "suspended" || e.status === "archived") && <button className="b b-ghost" onClick={() => doStatus("restore")}>{t("Entsperren")}</button>}
      {ctx.perms.has("employees.archive") && e.status !== "archived" && <button className="b b-ghost" onClick={() => setDlg("archive")}>{t("Archivieren")}</button>}
    </>}>
      {active && <Panel title={<>{t("Im Dienst")} · {active.object} <LiveBadge s={liveStatusAt(active, now)} /></>}>
        <div className="kv-row"><span>{t("Beginn")}: <b>{fT(active.started_at)}</b></span><span>{t("Letzte Meldung")}: <b>{fT(active.last_checkin_at)}</b></span><span>{t("Nächste Frist")}: <b>{fT(active.next_due_at)}</b></span></div>
        <LiveActions r={{ ...active, status: liveStatusAt(active, now), phone: active.phone }} ctx={ctx} reload={reload} />
      </Panel>}
      <div className="kpis kpis-sm">
        <div className="kpi"><span className="kpi-v">{st.total_shifts}</span><span className="kpi-l">{t("Schichten")}</span></div>
        <div className="kpi"><span className="kpi-v">{fDur(st.total_ms)}</span><span className="kpi-l">{t("Stunden")}</span></div>
        <div className="kpi"><span className="kpi-v">{st.confirmations}</span><span className="kpi-l">{t("Bestätigungen")}</span></div>
        <div className="kpi kpi-green"><span className="kpi-v">{pct(st.punctuality)}</span><span className="kpi-l">{t("Pünktlichkeit")}</span></div>
        <div className="kpi"><span className="kpi-v">{fMin(st.avg_delay_ms)}</span><span className="kpi-l">{t("Ø Verspätung")}</span></div>
        <div className={`kpi ${st.violations ? "kpi-red" : ""}`}><span className="kpi-v">{st.violations}</span><span className="kpi-l">{t("Verstöße")}</span></div>
        <div className="kpi"><span className="kpi-v">{st.objects_worked}</span><span className="kpi-l">{t("Objekte")}</span></div>
      </div>
      <div className="tabs">{tabs.map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{t(l)}</button>)}</div>
      {tab === "overview" && <Panel title="Zugewiesene Objekte" actions={ctx.perms.has("employees.edit") && <AssignPicker ctx={ctx} id={id} sites={sites.data?.sites ?? []} assigned={data.assignments} reload={reload} />}>
        {data.assignments.length ? <div className="chips">{data.assignments.map((a: any) => <span key={a.site_id} className="chip on">{a.label}{ctx.perms.has("employees.edit") && <button className="chip-x" aria-label={t("Entfernen")} onClick={() => act(ctx, () => api("POST", `/api/admin/employees/${id}/assign`, { site_id: a.site_id, remove: true })).then(reload)}>×</button>}</span>)}</div> : <Empty text="Keine Objekte zugewiesen – der Mitarbeiter kann keinen Dienst beginnen." />}
        <p className="muted small">{t("Registriert")}: {fDT(e.created_at)} ({e.source === "self" ? "Selbstregistrierung" : "durch Leitstelle"}) · {t("Zuletzt aktiv")}: {fDT(e.last_activity_at)}</p>
      </Panel>}
      {tab === "shifts" && <Panel><Table rows={data.shifts} onRow={(s: any) => ctx.nav(`/ls/shifts/${s.shift_id}`)} cols={[
        { h: "Beginn", c: (s: any) => fDT(s.started_at), cls: "nowrap" }, { h: "Ende", c: (s: any) => fDT(s.ended_at), cls: "nowrap" },
        { h: "Objekt", c: (s: any) => s.object }, { h: "Dauer", c: (s: any) => fDur((s.ended_at ?? now) - s.started_at) },
        { h: "Status", c: (s: any) => <Tag v={s.status_db} map={S_STATUS} /> }, { h: "Verstöße", c: (s: any) => s.violations, cls: "num" },
      ]} /></Panel>}
      {tab === "conf" && <Panel><Table rows={data.confirmations} cols={[
        { h: "Zeit", c: (c: any) => fDTs(c.checked_at), cls: "nowrap" }, { h: "Frist", c: (c: any) => fDTs(c.due_at), cls: "nowrap" },
        { h: "Objekt", c: (c: any) => c.object }, { h: "Verspätung", c: (c: any) => c.overdue_ms > 0 ? <span className="txt-red">+{fMin(c.overdue_ms)}</span> : <span className="txt-green">✓</span> },
      ]} /></Panel>}
      {tab === "viol" && <Panel><ViolationTable rows={data.violations} ctx={ctx} /></Panel>}
      {tab === "comments" && <Panel>{data.comments.length ? <ul className="feed">{data.comments.map((c: any) => <li key={c.id}><div className="feed-h"><b>{c.author}</b> · {fDT(c.created_at)}{c.handed_name && <span className="tag tag-blue">→ {c.handed_name}</span>}</div><p className="pre">{c.body}</p></li>)}</ul> : <Empty />}</Panel>}
      {tab === "activity" && <Panel><AuditList rows={data.activity} /></Panel>}
      {dlg === "suspend" && <ReasonModal title="Sperren" danger okLabel="Sperren" onClose={() => setDlg(null)} text={<p className="muted">Alle Sitzungen werden sofort beendet.</p>} onOk={(r) => doStatus("suspend", r)} />}
      {dlg === "archive" && <ReasonModal title="Archivieren" okLabel="Archivieren" onClose={() => setDlg(null)} text={<p className="muted">Historie bleibt vollständig erhalten.</p>} onOk={(r) => doStatus("archive", r)} />}
      {dlg === "pw" && <PasswordModal ctx={ctx} path={`/api/admin/employees/${id}/password`} onClose={() => setDlg(null)} />}
      {dlg === "edit" && <EditEmployee ctx={ctx} e={e} onClose={() => { setDlg(null); reload(); }} />}
    </Page>
  );
}

function AssignPicker({ ctx, id, sites, assigned, reload }: { ctx: Ctx; id: number; sites: any[]; assigned: any[]; reload: () => void }) {
  const ids = new Set(assigned.map((a) => a.site_id));
  return (
    <select className="in in-sm" value="" onChange={(e) => e.target.value && act(ctx, () => api("POST", `/api/admin/employees/${id}/assign`, { site_id: +e.target.value }), "Zugewiesen.").then(reload)}>
      <option value="">+ {t("Objekt zuweisen")}</option>
      {sites.filter((s) => s.active && !ids.has(s.id)).map((s) => <option key={s.id} value={s.id}>{siteName(s)}</option>)}
    </select>
  );
}

function EditEmployee({ ctx, e, onClose }: { ctx: Ctx; e: any; onClose: () => void }) {
  const [v, setV] = useState({ first_name: e.first_name ?? "", last_name: e.last_name ?? "", phone: e.phone ?? "" });
  return (
    <Modal title="Bearbeiten" onClose={onClose} actions={<><button className="b b-ghost" onClick={onClose}>{t("Abbrechen")}</button><button className="b b-gold" onClick={async () => { if (await act(ctx, () => api("POST", `/api/admin/employees/${e.id}`, v), "Gespeichert.")) onClose(); }}>{t("Speichern")}</button></>}>
      <F label="Vorname"><input className="in" value={v.first_name} onChange={(x) => setV({ ...v, first_name: x.target.value })} /></F>
      <F label="Nachname"><input className="in" value={v.last_name} onChange={(x) => setV({ ...v, last_name: x.target.value })} /></F>
      <F label="Telefon"><input className="in" value={v.phone} onChange={(x) => setV({ ...v, phone: x.target.value })} /></F>
    </Modal>
  );
}

export function PasswordModal({ ctx, path, onClose }: { ctx: Ctx; path: string; onClose: () => void }) {
  const gen = () => { const a = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"; const b = crypto.getRandomValues(new Uint8Array(12)); return [...b].map((x) => a[x % a.length]).join("") + "-" + (b[0] % 90 + 10); };
  const [pw, setPw] = useState(gen);
  return (
    <Modal title="Passwort zurücksetzen" onClose={onClose} actions={<><button className="b b-ghost" onClick={onClose}>{t("Abbrechen")}</button><button className="b b-gold" onClick={async () => { if (await act(ctx, () => api("POST", path, { password: pw }), "Passwort gesetzt. Bitte sicher übermitteln.")) onClose(); }}>{t("Speichern")}</button></>}>
      <p className="muted">Das neue Startpasswort muss bei der nächsten Anmeldung geändert werden. Alle Sitzungen werden beendet.</p>
      <F label="Startpasswort"><input className="in mono" value={pw} onChange={(e) => setPw(e.target.value)} /></F>
    </Modal>
  );
}

export function ViolationTable({ rows, ctx }: { rows: any[]; ctx: Ctx }) {
  return <Table rows={rows} onRow={ctx.perms.has("violations.view") ? (v: any) => ctx.nav(`/ls/violations/${v.id}`) : undefined} cols={[
    { h: "Nr.", c: (v: any) => <span className="mono">{v.no}</span> }, { h: "Erkannt", c: (v: any) => fDTs(v.occurred_at), cls: "nowrap" },
    { h: "Mitarbeiter", c: (v: any) => v.employee_name }, { h: "Objekt", c: (v: any) => v.object_label ?? "–" },
    { h: "Typ", c: (v: any) => t(V_TYPE[v.type]) }, { h: "Verspätung", c: (v: any) => v.overdue_ms ? fMin(v.overdue_ms) : "–", cls: "nowrap" },
    { h: "Quelle", c: (v: any) => v.source === "system" ? "System" : "Leitstelle" }, { h: "Status", c: (v: any) => <Tag v={v.status} map={V_STATUS} /> },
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

export function AuditList({ rows }: { rows: any[] }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!rows.length) return <Empty />;
  const pretty = (s: string | null) => { if (!s) return null; try { return JSON.stringify(JSON.parse(s), null, 2); } catch { return s; } };
  return (
    <ul className="feed">
      {rows.map((r: any) => (
        <li key={r.id} className={`audit-${r.action.split(".")[0]}`}>
          <button className="feed-btn" onClick={() => setOpen(open === r.id ? null : r.id)}>
            <span className="mono muted">{fDTs(r.at)}</span> <b>{r.actor_name}</b> · {t(ACTION_LABEL[r.action] ?? r.action)}
            {r.entity_type && <span className="muted"> · {r.entity_type} {r.entity_id}</span>}
            {r.description && <span className="muted"> – {r.description}</span>}
          </button>
          {open === r.id && <div className="diff">
            {r.prev_value && <div><div className="label">{t("Vorher")}</div><pre>{pretty(r.prev_value)}</pre></div>}
            {r.new_value && <div><div className="label">{t("Nachher")}</div><pre>{pretty(r.new_value)}</pre></div>}
            <div className="muted small">IP {r.ip ?? "–"} · {r.user_agent ?? ""} · ID {r.uid}</div>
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
    <Page title="Administratoren" actions={ctx.perms.has("admins.manage") && <button className="b b-gold" onClick={() => setEdit({})}>+ {t("Administrator anlegen")}</button>}>
      <Err e={err} />
      <Panel>{!data ? <Loading /> : <Table rows={data.admins} onRow={ctx.perms.has("admins.manage") ? (a: any) => setEdit(a) : undefined} cols={[
        { h: "Name", c: (a: any) => <><b>{a.name}</b><div className="muted small">{a.username}</div></> },
        { h: "Rolle", c: (a: any) => <span className={`tag ${a.admin_role === "super_admin" ? "tag-gold" : "tag-blue"}`}>{a.role_label}</span> },
        { h: "Status", c: (a: any) => <Tag v={a.status} map={E_STATUS} /> },
        { h: "2FA", c: (a: any) => a.totp_enabled ? <span className="txt-green">✓</span> : <span className="muted">–</span> },
        { h: "Sitzungen", c: (a: any) => a.active_sessions, cls: "num" },
        { h: "Zuletzt aktiv", c: (a: any) => fDT(a.last_activity_at) },
        { h: "Rechte", c: (a: any) => <span className="muted small">{a.permissions.length}</span> },
      ]} />}</Panel>
      {edit && meta.data && <AdminEditor ctx={ctx} a={edit} meta={meta.data} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />}
    </Page>
  );
}

function AdminEditor({ ctx, a, meta, onClose, onDone }: { ctx: Ctx; a: any; meta: any; onClose: () => void; onDone: () => void }) {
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
  return (
    <Modal title={isNew ? "Administrator anlegen" : a.name} onClose={onClose} wide actions={<>
      {!isNew && !self && <button className="b b-ghost" onClick={() => act(ctx, () => api("POST", `/api/admin/admins/${a.id}`, { status: a.status === "active" ? "suspended" : "active" }), "Gespeichert.").then((x) => x && onDone())}>{a.status === "active" ? t("Sperren") : t("Entsperren")}</button>}
      {!isNew && <button className="b b-ghost" onClick={() => setPw(true)}>{t("Passwort zurücksetzen")}</button>}
      <span style={{ flex: 1 }} />
      <button className="b b-ghost" onClick={onClose}>{t("Abbrechen")}</button>
      <button className="b b-gold" onClick={save}>{t("Speichern")}</button>
    </>}>
      {self && <p className="banner-i">Eigene Rolle und Rechte können nicht selbst geändert werden.</p>}
      <div className="fgrid">
        {isNew && <F label="Benutzername"><input className="in" value={v.username} onChange={(e) => setV({ ...v, username: e.target.value })} autoCapitalize="none" /></F>}
        <F label="Vorname"><input className="in" value={v.first_name} onChange={(e) => setV({ ...v, first_name: e.target.value })} /></F>
        <F label="Nachname"><input className="in" value={v.last_name} onChange={(e) => setV({ ...v, last_name: e.target.value })} /></F>
        {isNew && <F label="Telefon" hint="optional"><input className="in" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></F>}
        {isNew && <F label="Startpasswort"><input className="in" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} autoComplete="new-password" /></F>}
        <F label="Rolle"><select className="in" value={v.admin_role} disabled={self} onChange={(e) => setV({ ...v, admin_role: e.target.value })}>
          {Object.entries(meta.roles).map(([k, r]: any) => <option key={k} value={k} disabled={k === "super_admin" && ctx.me.admin_role !== "super_admin"}>{r.label}</option>)}
        </select></F>
      </div>
      <F label="Rechte">
        <div className="perm-grid">
          {meta.all_permissions.map((p: string) => {
            const on = rolePerms.includes(p);
            const editable = v.admin_role === "custom" && !self && (mine.has(p) || ctx.me.admin_role === "super_admin");
            return <label key={p} className={`perm ${on ? "on" : ""} ${editable ? "" : "ro"}`}>
              <input type="checkbox" checked={on} disabled={!editable} onChange={() => setPerms(on ? perms.filter((x) => x !== p) : [...perms, p])} />
              <span>{PERM_DE[p] ?? p}</span><small className="mono">{p}</small>
            </label>;
          })}
        </div>
      </F>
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
