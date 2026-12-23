// Objekte, Schichten, Verstöße, Vorkommnisse.
import { useState } from "react";
import { api } from "../api";
import { t, useLang } from "../i18n";
import { act, Ctx, Empty, Err, ExportButtons, F, fDT, fDTs, fDur, fMin, fT, LiveBadge, liveStatusAt, Loading, Modal, O_STATUS, Page, Panel, PeriodPicker, pct, qs, ReasonModal, S_STATUS, Table, Tag, useData, useLiveTick, useNow, V_STATUS, V_TYPE } from "./common";
import { siteName, ViolationTable } from "./people";
import { LiveActions } from "./live";
import { serverNow } from "../api";

// ───────── Objekte ─────────
export function Objects({ ctx }: { ctx: Ctx }) {
  useLang();
  const [status, setStatus] = useState(""); const [q, setQ] = useState("");
  const [edit, setEdit] = useState<any | null>(null);
  const tick = useLiveTick((e) => e.type === "object" || e.type === "shift" || e.type === "checkin");
  const { data, err, reload } = useData<any>(`/api/admin/objects${qs({ status, q })}`, [tick]);
  return (
    <Page title="Objekte" actions={<>
      <ExportButtons kind="objects" query={{}} perms={ctx.perms} />
      {ctx.perms.has("objects.create") && <button className="b b-gold" onClick={() => setEdit({})}>+ {t("Objekt anlegen")}</button>}
    </>}>
      <div className="toolbar">
        <div className="sg">{[["", "Alle"], ["active", "aktiv"], ["maintenance", "Wartung"], ["inactive", "inaktiv"]].map(([k, l]) => <button key={k} className={status === k ? "on" : ""} onClick={() => setStatus(k)}>{t(l)}</button>)}</div>
        <input className="in in-sm" placeholder={t("Suchen…")} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <Err e={err} />
      {!data ? <Loading /> : (
        <div className="obj-grid">
          {data.objects.map((o: any) => (
            <button key={o.id} className={`obj ${o.problems ? "obj-red" : o.pending ? "obj-amber" : o.on_site ? "obj-green" : ""} ${o.status !== "active" ? "obj-off" : ""}`} onClick={() => ctx.nav(`/ls/objects/${o.id}`)}>
              <div className="obj-h"><b>{o.label}</b><Tag v={o.status} map={O_STATUS} /></div>
              <div className="obj-sub muted">{[o.code, o.city].filter(Boolean).join(" · ")}</div>
              <div className="obj-nums">
                <span><b>{o.on_site}</b> {t("Im Dienst")}</span>
                {o.pending > 0 && <span className="txt-amber"><b>{o.pending}</b> PENDING</span>}
                {o.problems > 0 && <span className="txt-red"><b>{o.problems}</b> {t("Überfällig")}</span>}
                <span className="muted">{o.assigned} {t("Mitarbeiter")} · {o.violations} {t("Verstöße")}</span>
              </div>
            </button>
          ))}
          {!data.objects.length && <Empty />}
        </div>
      )}
      {edit && <ObjectEditor ctx={ctx} o={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />}
    </Page>
  );
}

function ObjectEditor({ ctx, o, onClose, onDone }: { ctx: Ctx; o: any; onClose: () => void; onDone: () => void }) {
  const isNew = !o.id;
  const [v, setV] = useState({ code: o.code ?? "", name: o.name ?? "", address: o.address ?? "", city: o.city ?? "", description: o.description ?? "", contact_name: o.contact_name ?? "", contact_phone: o.contact_phone ?? "", status: o.status ?? "active" });
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  return (
    <Modal title={isNew ? "Objekt anlegen" : siteName(o)} onClose={onClose} wide actions={<>
      <button className="b b-ghost" onClick={onClose}>{t("Abbrechen")}</button>
      <button className="b b-gold" onClick={async () => { const r = await act(ctx, () => isNew ? api("POST", "/api/admin/objects", v) : api("POST", `/api/admin/objects/${o.id}`, v), "Gespeichert."); if (r) onDone(); }}>{t("Speichern")}</button>
    </>}>
      <div className="fgrid">
        {isNew && <F label="Code" hint="z. B. HAUS-9"><input className="in" value={v.code} onChange={set("code")} autoCapitalize="characters" /></F>}
        <F label="Name"><input className="in" value={v.name} onChange={set("name")} placeholder={o.code ? siteName({ code: o.code }) : ""} /></F>
        <F label="Adresse"><input className="in" value={v.address} onChange={set("address")} /></F>
        <F label="Ort"><input className="in" value={v.city} onChange={set("city")} /></F>
        <F label="Ansprechpartner"><input className="in" value={v.contact_name} onChange={set("contact_name")} /></F>
        <F label="Kontakt-Telefon"><input className="in" value={v.contact_phone} onChange={set("contact_phone")} /></F>
        {!isNew && <F label="Status"><select className="in" value={v.status} onChange={set("status")}>{Object.entries(O_STATUS).map(([k, l]) => <option key={k} value={k} disabled={k === "inactive" && !ctx.perms.has("objects.deactivate")}>{t(l)}</option>)}</select></F>}
      </div>
      <F label="Beschreibung"><textarea className="in" rows={3} value={v.description} onChange={set("description")} /></F>
    </Modal>
  );
}

export function ObjectDetail({ ctx, id }: { ctx: Ctx; id: number }) {
  useLang();
  const tick = useLiveTick((e) => e.type === "shift" || e.type === "checkin" || e.type === "object" || e.type === "violation");
  const { data, err, reload } = useData<any>(`/api/admin/objects/${id}`, [tick]);
  const [edit, setEdit] = useState(false);
  const now = useNow();
  if (!data) return <Page title="Objekte"><Err e={err} />{!err && <Loading />}</Page>;
  const o = data.object, s = data.stats;
  return (
    <Page title={o.label} sub={<>{o.code} · <Tag v={o.status} map={O_STATUS} />{o.address && <> · {o.address}{o.city ? ", " + o.city : ""}</>}</>} actions={<>
      <button className="b b-ghost" onClick={() => ctx.nav("/ls/objects")}>‹ {t("Zurück")}</button>
      {o.contact_phone && <a className="b b-ghost" href={`tel:${o.contact_phone}`}>☎ {o.contact_name ?? t("Anrufen")}</a>}
      {ctx.perms.has("objects.edit") && <button className="b b-gold" onClick={() => setEdit(true)}>{t("Bearbeiten")}</button>}
    </>}>
      {o.description && <p className="muted pre">{o.description}</p>}
      <div className="kpis kpis-sm">
        <div className="kpi kpi-green"><span className="kpi-v">{data.on_site.length}</span><span className="kpi-l">{t("Im Dienst")}</span></div>
        <div className={`kpi ${data.pending.length ? "kpi-amber" : ""}`}><span className="kpi-v">{data.pending.length}</span><span className="kpi-l">PENDING</span></div>
        <div className={`kpi ${data.problems.length ? "kpi-red" : ""}`}><span className="kpi-v">{data.problems.length}</span><span className="kpi-l">{t("Überfällig")}</span></div>
        <div className="kpi"><span className="kpi-v">{s.shifts}</span><span className="kpi-l">{t("Schichten")}</span></div>
        <div className="kpi"><span className="kpi-v">{fDur(s.hours_ms)}</span><span className="kpi-l">{t("Stunden")}</span></div>
        <div className="kpi"><span className="kpi-v">{pct(s.punctuality)}</span><span className="kpi-l">{t("Pünktlichkeit")}</span></div>
        <div className="kpi"><span className="kpi-v">{s.violations}</span><span className="kpi-l">{t("Verstöße")}</span></div>
      </div>
      <Panel title="Aktuell im Dienst">
        <Table rows={data.on_site} empty="Niemand im Dienst." onRow={(r: any) => ctx.nav(`/ls/employees/${r.user_id}`)} cols={[
          { h: "Status", c: (r: any) => <LiveBadge s={liveStatusAt(r, now)} /> }, { h: "Mitarbeiter", c: (r: any) => r.employee },
          { h: "Beginn", c: (r: any) => fT(r.started_at) }, { h: "Nächste Frist", c: (r: any) => fT(r.next_due_at) },
          { h: "", c: (r: any) => <LiveActions r={{ ...r, status: liveStatusAt(r, now) }} ctx={ctx} reload={reload} compact /> },
        ]} />
      </Panel>
      <div className="g2">
        <Panel title="Zugewiesene Mitarbeiter">
          <Table rows={data.assigned} empty="Niemand zugewiesen." onRow={(u: any) => ctx.nav(`/ls/employees/${u.id}`)} cols={[
            { h: "Personal-Nr.", c: (u: any) => <span className="mono">{u.employee_no}</span> }, { h: "Name", c: (u: any) => u.name }, { h: "Telefon", c: (u: any) => u.phone ?? "–" },
          ]} />
        </Panel>
        <Panel title="Verstöße"><ViolationTable rows={data.violations.slice(0, 20)} ctx={ctx} /></Panel>
      </div>
      <Panel title="Schichten">
        <Table rows={data.history} onRow={(r: any) => ctx.nav(`/ls/shifts/${r.shift_id}`)} cols={[
          { h: "Beginn", c: (r: any) => fDT(r.started_at) }, { h: "Ende", c: (r: any) => fDT(r.ended_at) }, { h: "Mitarbeiter", c: (r: any) => r.employee },
          { h: "Dauer", c: (r: any) => fDur((r.ended_at ?? now) - r.started_at) }, { h: "Status", c: (r: any) => <Tag v={r.status_db} map={S_STATUS} /> },
        ]} />
      </Panel>
      {edit && <ObjectEditor ctx={ctx} o={o} onClose={() => setEdit(false)} onDone={() => { setEdit(false); reload(); }} />}
    </Page>
  );
}

// ───────── Schichten ─────────
const day = 86_400_000;
export function Shifts({ ctx }: { ctx: Ctx }) {
  useLang();
  const [period, setPeriod] = useState(() => ({ key: "7", from: serverNow() - 7 * day, to: serverNow() + 60_000 }));
  const [status, setStatus] = useState(""); const [q, setQ] = useState(""); const [site, setSite] = useState("");
  const [page, setPage] = useState(0); const [create, setCreate] = useState(false);
  const tick = useLiveTick((e) => e.type === "shift" || e.type === "checkin");
  const sites = useData<any>("/api/admin/sites");
  const query = { from: Math.round(period.from), to: Math.round(period.to), status, q, site_id: site };
  const { data, err, reload } = useData<any>(`/api/admin/shifts${qs({ ...query, limit: 50, offset: page * 50 })}`, [tick]);
  return (
    <Page title="Schichten" actions={<>
      <ExportButtons kind="shifts" query={query} perms={ctx.perms} />
      {ctx.perms.has("shifts.create") && <button className="b b-gold" onClick={() => setCreate(true)}>+ {t("Schicht anlegen")}</button>}
    </>}>
      <div className="toolbar">
        <PeriodPicker value={period} onChange={(p) => { setPeriod(p); setPage(0); }} />
        <select className="in in-sm" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }}><option value="">{t("Status")}: {t("Alle")}</option>{Object.entries(S_STATUS).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select>
        <select className="in in-sm" value={site} onChange={(e) => { setSite(e.target.value); setPage(0); }}><option value="">{t("Objekte")}: {t("Alle")}</option>{sites.data?.sites.map((s: any) => <option key={s.id} value={s.id}>{siteName(s)}</option>)}</select>
        <input className="in in-sm" placeholder={t("Suchen…")} value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} />
      </div>
      <Err e={err} />
      <Panel>
        {!data ? <Loading /> : <>
          <Table rows={data.rows} onRow={(r: any) => ctx.nav(`/ls/shifts/${r.shift_id}`)} cols={[
            { h: "Beginn", c: (r: any) => fDT(r.started_at), cls: "nowrap" }, { h: "Ende", c: (r: any) => fDT(r.ended_at), cls: "nowrap" },
            { h: "Mitarbeiter", c: (r: any) => r.employee }, { h: "Objekt", c: (r: any) => r.object },
            { h: "Dauer", c: (r: any) => fDur(r.actual_ms), cls: "nowrap" }, { h: "Meldungen", c: (r: any) => r.confirmations, cls: "num" },
            { h: "Verstöße", c: (r: any) => r.violations ? <span className="tag tag-red">{r.violations}</span> : 0, cls: "num" },
            { h: "Status", c: (r: any) => <Tag v={r.status_db} map={S_STATUS} /> }, { h: "Quelle", c: (r: any) => r.source === "admin" ? "Leitstelle" : "App" },
          ]} />
          <Pager total={data.total} page={page} setPage={setPage} size={50} />
        </>}
      </Panel>
      {create && <CreateShift ctx={ctx} sites={sites.data?.sites ?? []} onClose={() => setCreate(false)} onDone={(id) => { setCreate(false); reload(); ctx.nav(`/ls/shifts/${id}`); }} />}
    </Page>
  );
}

export function Pager({ total, page, setPage, size }: { total: number; page: number; setPage: (n: number) => void; size: number }) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1) return <p className="muted small">{total} {t("Gesamt")}</p>;
  return <div className="pager"><button className="b b-ghost b-sm" disabled={page === 0} onClick={() => setPage(page - 1)}>‹</button><span>{t("Seite")} {page + 1} / {pages} · {total}</span><button className="b b-ghost b-sm" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>›</button></div>;
}

const toLocalInput = (ms: number) => { const d = new Date(ms); const p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };

function CreateShift({ ctx, sites, onClose, onDone }: { ctx: Ctx; sites: any[]; onClose: () => void; onDone: (id: number) => void }) {
  const emps = useData<any>("/api/admin/employees?status=active");
  const [v, setV] = useState({ user_id: "", site_id: "", started_at: toLocalInput(serverNow() - 4 * 3_600_000), ended_at: "", shift_type: "day", reason: "" });
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  return (
    <Modal title="Schicht anlegen" onClose={onClose} wide actions={<>
      <button className="b b-ghost" onClick={onClose}>{t("Abbrechen")}</button>
      <button className="b b-gold" onClick={async () => {
        const r: any = await act(ctx, () => api("POST", "/api/admin/shifts", { ...v, user_id: +v.user_id, site_id: +v.site_id, started_at: new Date(v.started_at).getTime(), ended_at: v.ended_at ? new Date(v.ended_at).getTime() : null }), "Schicht angelegt.");
        if (r) onDone(r.id);
      }}>{t("Anlegen")}</button>
    </>}>
      <p className="muted">Für Nachträge (z. B. Papierprotokoll). Wird als „Quelle: Leitstelle“ gekennzeichnet und protokolliert. Ohne Ende läuft die Schicht mit normalen Kontrollfristen.</p>
      <div className="fgrid">
        <F label="Mitarbeiter"><select className="in" value={v.user_id} onChange={set("user_id")}><option value="">—</option>{emps.data?.employees.map((e: any) => <option key={e.id} value={e.id}>{e.name} ({e.employee_no})</option>)}</select></F>
        <F label="Objekt"><select className="in" value={v.site_id} onChange={set("site_id")}><option value="">—</option>{sites.map((s) => <option key={s.id} value={s.id}>{siteName(s)}</option>)}</select></F>
        <F label="Beginn"><input type="datetime-local" className="in" value={v.started_at} onChange={set("started_at")} /></F>
        <F label="Ende" hint="leer = läuft noch"><input type="datetime-local" className="in" value={v.ended_at} onChange={set("ended_at")} /></F>
        <F label="Typ"><select className="in" value={v.shift_type} onChange={set("shift_type")}><option value="day">Tagschicht</option><option value="night">Nachtschicht</option></select></F>
      </div>
      <F label="Grund"><textarea className="in" rows={2} value={v.reason} onChange={set("reason")} /></F>
    </Modal>
  );
}

export function ShiftDetail({ ctx, id }: { ctx: Ctx; id: number }) {
  useLang();
  const tick = useLiveTick((e) => e.shift_id === id);
  const { data, err, reload } = useData<any>(`/api/admin/shifts/${id}`, [tick]);
  const [dlg, setDlg] = useState<string | null>(null);
  const now = useNow();
  if (!data) return <Page title="Schichten"><Err e={err} />{!err && <Loading />}</Page>;
  const s = data.shift;
  const st = liveStatusAt(s, now);
  return (
    <Page title={`${t("Schicht")} #${s.shift_id}`} sub={<>{s.employee} · {s.object} · <Tag v={s.status_db} map={S_STATUS} />{!s.ended_at && <> <LiveBadge s={st} /></>}</>} actions={<>
      <button className="b b-ghost" onClick={() => history.back()}>‹ {t("Zurück")}</button>
      {ctx.perms.has("shifts.edit") && <button className="b b-ghost" onClick={() => setDlg("adjust")}>{t("Korrigieren")}</button>}
      {ctx.perms.has("shifts.invalidate") && s.status_db !== "invalid" && <button className="b b-ghost" onClick={() => setDlg("invalid")}>{t("Ungültig markieren")}</button>}
      {ctx.perms.has("shifts.delete") && <button className="b b-danger" onClick={() => setDlg("delete")}>{t("Löschen")}</button>}
    </>}>
      {!s.ended_at && <Panel><LiveActions r={{ ...s, status: st }} ctx={ctx} reload={reload} /></Panel>}
      <div className="kv">
        <div><span>{t("Mitarbeiter")}</span><b className="link" onClick={() => ctx.nav(`/ls/employees/${s.user_id}`)}>{s.employee} ({s.employee_no})</b></div>
        <div><span>{t("Telefon")}</span><b>{s.phone ?? "–"}</b></div>
        <div><span>{t("Objekt")}</span><b className="link" onClick={() => ctx.nav(`/ls/objects/${s.site_id}`)}>{s.object}</b></div>
        <div><span>{t("Beginn")}</span><b>{fDTs(s.started_at)}</b></div>
        <div><span>{t("Ende")}</span><b>{fDTs(s.ended_at)}</b></div>
        <div><span>{t("Dauer")}</span><b>{fDur((s.ended_at ?? now) - s.started_at)}</b></div>
        <div><span>Intervall</span><b>{s.interval_min} min · PENDING {s.warn_min} · CRITICAL {s.critical_min} (v{s.settings_version})</b></div>
        <div><span>{t("Quelle")}</span><b>{s.source === "admin" ? "Leitstelle" : "App"}</b></div>
        {s.close_reason && <div><span>{t("Grund")}</span><b>{s.close_reason}</b></div>}
        {s.invalid_reason && <div><span>{t("ungültig")}</span><b className="txt-red">{s.invalid_reason}</b></div>}
      </div>
      <div className="g2">
        <Panel title="Meldungen"><Table rows={data.confirmations} cols={[
          { h: "Zeit", c: (c: any) => fDTs(c.checked_at) }, { h: "Frist", c: (c: any) => fDTs(c.due_at) },
          { h: "Verspätung", c: (c: any) => c.overdue_ms > 0 ? <span className="txt-red">+{fMin(c.overdue_ms)}</span> : <span className="txt-green">✓</span> },
        ]} /></Panel>
        <Panel title="Verstöße"><ViolationTable rows={data.violations} ctx={ctx} /></Panel>
      </div>
      {(data.adjustments.length > 0 || data.acknowledgements.length > 0) && <Panel title="Korrekturen">
        <ul className="feed">
          {data.adjustments.map((a: any) => <li key={"a" + a.id}><div className="feed-h"><b>{a.admin_name}</b> · {fDT(a.created_at)}</div>{a.field === "started_at" ? t("Beginn") : t("Ende")}: {fDTs(+a.old_value)} → <b>{fDTs(+a.new_value)}</b><div className="muted">{a.reason}</div></li>)}
          {data.acknowledgements.map((a: any, i: number) => <li key={"k" + i}><div className="feed-h"><b>{a.admin_name}</b> · {fDT(a.created_at)}</div>{t("Quittieren")} ({t("Frist")} {fT(a.due_at)}) {a.comment && <span className="muted">– {a.comment}</span>}</li>)}
        </ul>
      </Panel>}
      {dlg === "adjust" && <AdjustModal ctx={ctx} s={s} onClose={() => { setDlg(null); reload(); }} />}
      {dlg === "invalid" && <ReasonModal title="Ungültig markieren" danger okLabel="Ungültig markieren" onClose={() => setDlg(null)} onOk={(r) => act(ctx, () => api("POST", `/api/admin/shifts/${id}/invalidate`, { reason: r }), "Gespeichert.").then((x) => { reload(); return x; })} />}
      {dlg === "delete" && <ReasonModal title="Löschen" danger okLabel="Endgültig löschen" onClose={() => setDlg(null)} text={<p className="muted">Schicht und Meldungen werden gelöscht. Verstöße bleiben erhalten. Der vollständige Stand vorher wird im Admin-Journal gespeichert.</p>}
        onOk={(r) => act(ctx, () => api("POST", `/api/admin/shifts/${id}/delete`, { reason: r }), "Gelöscht.").then((x) => { if (x) ctx.nav("/ls/shifts"); return x; })} />}
    </Page>
  );
}

function AdjustModal({ ctx, s, onClose }: { ctx: Ctx; s: any; onClose: () => void }) {
  const [field, setField] = useState(s.ended_at ? "ended_at" : "started_at");
  const [val, setVal] = useState(toLocalInput(s[field] ?? s.started_at));
  const [reason, setReason] = useState("");
  return (
    <Modal title="Korrigieren" onClose={onClose} actions={<><button className="b b-ghost" onClick={onClose}>{t("Abbrechen")}</button>
      <button className="b b-gold" disabled={reason.trim().length < 3} onClick={async () => { if (await act(ctx, () => api("POST", `/api/admin/shifts/${s.shift_id}/adjust`, { field, value: new Date(val).getTime(), reason }), "Gespeichert.")) onClose(); }}>{t("Speichern")}</button></>}>
      <p className="muted">Originalwert bleibt in der Korrektur-Historie und im Admin-Journal erhalten.</p>
      <F label="Feld"><select className="in" value={field} onChange={(e) => { setField(e.target.value); setVal(toLocalInput(s[e.target.value] ?? s.started_at)); }}><option value="started_at">{t("Beginn")}</option>{s.ended_at && <option value="ended_at">{t("Ende")}</option>}</select></F>
      <F label="Neuer Wert"><input type="datetime-local" className="in" value={val} onChange={(e) => setVal(e.target.value)} /></F>
      <F label="Grund"><textarea className="in" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></F>
    </Modal>
  );
}

// ───────── Verstöße ─────────
export function Violations({ ctx }: { ctx: Ctx }) {
  useLang();
  const [period, setPeriod] = useState(() => ({ key: "30", from: serverNow() - 30 * day, to: serverNow() + 60_000 }));
  const [type, setType] = useState(""); const [status, setStatus] = useState(""); const [q, setQ] = useState("");
  const [page, setPage] = useState(0); const [create, setCreate] = useState(false);
  const tick = useLiveTick((e) => e.type === "violation");
  const query = { from: Math.round(period.from), to: Math.round(period.to), type, status, q };
  const { data, err, reload } = useData<any>(`/api/admin/violations${qs({ ...query, limit: 50, offset: page * 50 })}`, [tick]);
  return (
    <Page title="Verstöße" actions={<>
      <ExportButtons kind="violations" query={query} perms={ctx.perms} />
      {ctx.perms.has("violations.manage") && <button className="b b-gold" onClick={() => setCreate(true)}>+ {t("Verstoß erfassen")}</button>}
    </>}>
      <div className="toolbar">
        <PeriodPicker value={period} onChange={(p) => { setPeriod(p); setPage(0); }} />
        <select className="in in-sm" value={type} onChange={(e) => { setType(e.target.value); setPage(0); }}><option value="">{t("Typ")}: {t("Alle")}</option>{Object.entries(V_TYPE).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select>
        <select className="in in-sm" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }}><option value="">{t("Status")}: {t("Alle")}</option>{Object.entries(V_STATUS).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select>
        <input className="in in-sm" placeholder={t("Suchen…")} value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} />
      </div>
      <Err e={err} />
      <Panel>{!data ? <Loading /> : <><ViolationTable rows={data.rows} ctx={ctx} /><Pager total={data.total} page={page} setPage={setPage} size={50} /></>}</Panel>
      {create && <CreateViolation ctx={ctx} onClose={() => setCreate(false)} onDone={(id) => { setCreate(false); reload(); ctx.nav(`/ls/violations/${id}`); }} />}
    </Page>
  );
}

function CreateViolation({ ctx, onClose, onDone }: { ctx: Ctx; onClose: () => void; onDone: (id: number) => void }) {
  const emps = useData<any>("/api/admin/employees");
  const [v, setV] = useState({ user_id: "", comment: "" });
  return (
    <Modal title="Verstoß erfassen" onClose={onClose} actions={<><button className="b b-ghost" onClick={onClose}>{t("Abbrechen")}</button>
      <button className="b b-gold" onClick={async () => { const r: any = await act(ctx, () => api("POST", "/api/admin/violations", { user_id: +v.user_id, comment: v.comment }), "Verstoß erfasst."); if (r) onDone(r.id); }}>{t("Anlegen")}</button></>}>
      <F label="Mitarbeiter"><select className="in" value={v.user_id} onChange={(e) => setV({ ...v, user_id: e.target.value })}><option value="">—</option>{emps.data?.employees.map((e: any) => <option key={e.id} value={e.id}>{e.name} ({e.employee_no})</option>)}</select></F>
      <F label="Beschreibung"><textarea className="in" rows={3} value={v.comment} onChange={(e) => setV({ ...v, comment: e.target.value })} /></F>
    </Modal>
  );
}

export function ViolationDetail({ ctx, id }: { ctx: Ctx; id: number }) {
  useLang();
  const tick = useLiveTick((e) => e.type === "violation");
  const { data, err, reload } = useData<any>(`/api/admin/violations/${id}`, [tick]);
  const [comment, setComment] = useState(""); const [note, setNote] = useState("");
  if (!data) return <Page title="Verstöße"><Err e={err} />{!err && <Loading />}</Page>;
  const v = data.violation;
  const upd = (b: any, ok = "Gespeichert.") => act(ctx, () => api("POST", `/api/admin/violations/${id}`, b), ok).then((x) => { if (x) { setComment(""); setNote(""); reload(); } });
  return (
    <Page title={`${t("Verstoß")} ${v.no}`} sub={<>{t(V_TYPE[v.type])} · <Tag v={v.status} map={V_STATUS} /></>} actions={<button className="b b-ghost" onClick={() => history.back()}>‹ {t("Zurück")}</button>}>
      <div className="kv">
        <div><span>{t("Mitarbeiter")}</span><b className="link" onClick={() => ctx.nav(`/ls/employees/${v.user_id}`)}>{v.employee_name} ({v.employee_no})</b></div>
        <div><span>{t("Objekt")}</span><b>{v.object_label ?? "–"}</b></div>
        <div><span>{t("Schicht")}</span><b className={v.shift_id ? "link" : ""} onClick={() => v.shift_id && ctx.nav(`/ls/shifts/${v.shift_id}`)}>{v.shift_id ? "#" + v.shift_id : "–"}</b></div>
        <div><span>{t("Frist")}</span><b>{fDTs(v.due_at)}</b></div>
        <div><span>{t("Erkannt")}</span><b>{fDTs(v.occurred_at)}</b></div>
        <div><span>{t("Verspätung")}</span><b>{v.overdue_ms ? fMin(v.overdue_ms) : "–"}{v.resolved_at ? ` · Meldung um ${fT(v.resolved_at)}` : v.type === "missed_checkin" ? " · noch keine Meldung" : ""}</b></div>
        <div><span>{t("Quelle")}</span><b>{v.source === "system" ? "System (automatisch)" : `Leitstelle · ${v.created_by_name ?? ""}`}</b></div>
        {v.comment && <div><span>{t("Kommentar")}</span><b>{v.comment}</b></div>}
      </div>
      {ctx.perms.has("violations.manage") && <Panel title="Status ändern">
        <div className="sg">{Object.entries(V_STATUS).map(([k, l]) => <button key={k} className={v.status === k ? "on" : ""} disabled={v.status === k} onClick={() => upd({ status: k, comment: comment || undefined })}>{t(l)}</button>)}</div>
        <div className="fgrid">
          <F label="Kommentar"><textarea className="in" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} /></F>
          <F label="Interne Notiz"><textarea className="in" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></F>
        </div>
        <div className="btn-row"><button className="b b-ghost" disabled={!comment.trim() && !note.trim()} onClick={() => upd({ comment: comment || undefined, note: note || undefined })}>{t("Hinzufügen")}</button></div>
      </Panel>}
      <Panel title="Verlauf">
        <ul className="feed">{data.events.map((e: any) => <li key={e.id} className={e.kind === "note" ? "feed-note" : ""}>
          <div className="feed-h"><b>{e.actor_name ?? "System"}</b> · {fDTs(e.created_at)} · {e.kind === "status" ? <>{t(V_STATUS[e.from_status])} → <b>{t(V_STATUS[e.to_status])}</b></> : e.kind === "note" ? t("Interne Notiz") : e.kind === "created" ? "erstellt" : e.kind === "overdue_update" ? "Meldung eingegangen" : t("Kommentar")}</div>
          {e.body && <p className="pre">{e.body}</p>}
        </li>)}</ul>
      </Panel>
    </Page>
  );
}

// ───────── Vorkommnisse (Meldungen der Mitarbeiter mit Foto) ─────────
export function Incidents({ ctx }: { ctx: Ctx }) {
  useLang();
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const { data, err, reload } = useData<any>(`/api/incidents${qs({ status })}`);
  return (
    <Page title="Vorkommnisse">
      <div className="toolbar"><div className="sg">{[["", "Alle"], ["Neu", "Neu"], ["In Bearbeitung", "In Bearbeitung"], ["Erledigt", "Erledigt"]].map(([k, l]) => <button key={k} className={status === k ? "on" : ""} onClick={() => setStatus(k)}>{l}</button>)}</div></div>
      <Err e={err} />
      <Panel>{!data ? <Loading /> : <Table rows={data.incidents} onRow={(i: any) => setOpen(i.id)} cols={[
        { h: "Zeit", c: (i: any) => fDT(i.created_at) }, { h: "Mitarbeiter", c: (i: any) => i.user_name }, { h: "Objekt", c: (i: any) => siteName({ code: i.site_code }) },
        { h: "Typ", c: (i: any) => i.category }, { h: "Dringlichkeit", c: (i: any) => <span className={`tag ${i.urgency === "hoch" ? "tag-red" : i.urgency === "mittel" ? "tag-amber" : "tag-grey"}`}>{i.urgency}</span> },
        { h: "Foto", c: (i: any) => i.has_photo ? "📷" : "" }, { h: "Status", c: (i: any) => <span className={`tag ${i.status === "Neu" ? "tag-amber" : i.status === "Erledigt" ? "tag-green" : "tag-blue"}`}>{i.status}</span> },
      ]} />}</Panel>
      {open && <IncidentModal ctx={ctx} id={open} onClose={() => { setOpen(null); reload(); }} />}
    </Page>
  );
}

function IncidentModal({ ctx, id, onClose }: { ctx: Ctx; id: number; onClose: () => void }) {
  const { data, reload } = useData<any>(`/api/incidents/${id}`);
  const [c, setC] = useState("");
  const i = data?.incident;
  return (
    <Modal title={`Vorkommnis #${id}`} onClose={onClose} wide>
      {!i ? <Loading /> : <>
        <p><b>{i.category}</b> · {i.urgency} · {i.user_name} · {siteName({ code: i.site_code })} · {fDT(i.created_at)}</p>
        <p className="pre">{i.description}</p>
        {i.has_photo && <img className="inc-photo" src={`/api/incidents/${id}/photo`} alt="Foto" />}
        <ul className="feed">{i.comments.map((x: any, k: number) => <li key={k}><div className="feed-h"><b>{x.author_name}</b> · {fDT(x.created_at)}</div><p className="pre">{x.body}</p></li>)}</ul>
        {ctx.perms.has("incidents.manage") && <>
          <F label="Kommentar"><textarea className="in" rows={2} value={c} onChange={(e) => setC(e.target.value)} /></F>
          <div className="btn-row">
            {["Neu", "In Bearbeitung", "Erledigt"].map((s) => <button key={s} className={`b ${i.status === s ? "b-gold" : "b-ghost"} b-sm`} onClick={() => act(ctx, () => api("POST", `/api/admin/incidents/${id}`, { status: s, comment: c || undefined }), "Gespeichert.").then(() => { setC(""); reload(); })}>{s}</button>)}
          </div>
        </>}
      </>}
    </Modal>
  );
}
