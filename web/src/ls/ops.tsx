// Objekte, Schichten, Verstöße, Vorkommnisse.
import { useState } from "react";
import { api, serverNow } from "../api";
import { t, tr, useLang } from "../i18n";
import { Icon } from "../icons";
import { act, Ctx, Empty, Err, ExportButtons, F, fDT, fDTs, fDur, fMin, fT, LiveBadge, liveStatusAt, Loading, Modal, O_STATUS, Page, Panel, PeriodPicker, pct, qs, ReasonModal, S_STATUS, Table, Tag, useData, useLiveTick, useNow, V_STATUS, V_TYPE, Person, SearchInput, siteName, Avatar } from "./common";
import { ViolationTable, MoreMenu, Meter } from "./people";
import { LiveActions } from "./live";
import { siteLabel } from "../../../server/lib/sites";

// ───────── Objekte ─────────
export function Objects({ ctx }: { ctx: Ctx }) {
  useLang();
  const [status, setStatus] = useState(""); const [q, setQ] = useState("");
  const [edit, setEdit] = useState<any | null>(null);
  const tick = useLiveTick((e) => e.type === "object" || e.type === "shift" || e.type === "checkin");
  const { data, err, reload } = useData<any>(`/api/admin/objects${qs({ status, q })}`, [tick]);
  const totals = data ? data.objects.reduce((a: any, o: any) => ({ on: a.on + o.on_site, prob: a.prob + o.problems, act: a.act + (o.status === "active" ? 1 : 0) }), { on: 0, prob: 0, act: 0 }) : null;
  return (
    <Page title="Objekte" icon="objects" sub={totals ? t("{a} aktiv · {o} Mitarbeiter im Dienst · {p} mit Problemen", { a: totals.act, o: totals.on, p: totals.prob }) : undefined} actions={<>
      <ExportButtons kind="objects" query={{}} perms={ctx.perms} />
      {ctx.perms.has("objects.create") && <button className="btn btn-primary" onClick={() => setEdit({})}><Icon n="plus" s={16} />{t("Objekt anlegen")}</button>}
    </>}>
      <div className="toolbar">
        <div className="seg">{[["", "Alle"], ["active", "aktiv"], ["maintenance", "Wartung"], ["inactive", "inaktiv"]].map(([k, l]) => <button key={k} className={status === k ? "on" : ""} onClick={() => setStatus(k)}>{t(l)}</button>)}</div>
        <SearchInput value={q} onChange={setQ} placeholder="Objekt, Code, Ort…" />
      </div>
      <Err e={err} retry={reload} />
      {!data ? <div className="obj-grid">{Array.from({ length: 8 }, (_, i) => <div key={i} className="sk sk-obj" />)}</div> : !data.objects.length ? <Panel><Empty icon="objects" text="Keine Objekte gefunden." /></Panel> : (
        <div className="obj-grid">
          {data.objects.map((o: any) => {
            const tone = o.problems ? "red" : o.pending ? "amber" : o.on_site ? "green" : "idle";
            return (
              <button key={o.id} className={`obj obj-${tone} ${o.status !== "active" ? "obj-off" : ""}`} onClick={() => ctx.nav(`/ls/objects/${o.id}`)}>
                <div className="obj-h"><span className="obj-ic"><Icon n={o.code.startsWith("STREIFE") ? "route" : o.code.startsWith("HAUS") ? "building" : "door"} s={18} /></span>
                  <div><b>{o.name || tr(o.label)}</b><small className="mono">{o.code}{o.city ? ` · ${o.city}` : ""}</small></div>
                  {o.status !== "active" && <Tag v={o.status} map={O_STATUS} />}</div>
                <div className="obj-state">
                  {o.problems > 0 ? <span className="txt-danger"><Icon n="siren" s={14} />{t("{n} überfällig", { n: o.problems })}</span>
                    : o.pending > 0 ? <span className="txt-warning"><Icon n="timer" s={14} />{t("{n} bald fällig", { n: o.pending })}</span>
                    : o.on_site > 0 ? <span className="txt-success"><Icon n="checkCircle" s={14} />{t("Besetzt · in Ordnung")}</span>
                    : <span className="muted"><Icon n="circle" s={14} />{t("Nicht besetzt")}</span>}
                </div>
                <div className="obj-f">
                  <span><Icon n="activity" s={13} />{o.on_site} {t("im Dienst")}</span>
                  <span><Icon n="users" s={13} />{o.assigned}</span>
                  <span><Icon n="violation" s={13} />{o.violations}</span>
                </div>
              </button>
            );
          })}
        </div>
      )}
      {edit && <ObjectEditor ctx={ctx} o={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />}
    </Page>
  );
}

function ObjectEditor({ ctx, o, onClose, onDone }: { ctx: Ctx; o: any; onClose: () => void; onDone: () => void }) {
  useLang();
  const isNew = !o.id;
  const [v, setV] = useState({ code: o.code ?? "", name: o.name ?? "", address: o.address ?? "", city: o.city ?? "", description: o.description ?? "", contact_name: o.contact_name ?? "", contact_phone: o.contact_phone ?? "", status: o.status ?? "active" });
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  return (
    <Modal title={isNew ? "Objekt anlegen" : siteName(o)} icon="objects" onClose={onClose} wide actions={<>
      <button className="btn btn-ghost" onClick={onClose}>{t("Abbrechen")}</button>
      <button className="btn btn-primary" onClick={async () => { const r = await act(ctx, () => isNew ? api("POST", "/api/admin/objects", v) : api("POST", `/api/admin/objects/${o.id}`, v), "Gespeichert."); if (r) onDone(); }}><Icon n="check" s={16} />{t("Speichern")}</button>
    </>}>
      <div className="form-section"><h3>{t("Objekt")}</h3>
        <div className="fgrid">
          {isNew && <F label="Code" hint="z. B. HAUS-9"><input className="input mono" value={v.code} onChange={set("code")} autoCapitalize="characters" /></F>}
          <F label="Name"><input className="input" value={v.name} onChange={set("name")} placeholder={o.code ? tr(siteLabel(o.code)) : ""} /></F>
          {!isNew && <F label="Status"><select className="input" value={v.status} onChange={set("status")}>{Object.entries(O_STATUS).map(([k, l]) => <option key={k} value={k} disabled={k === "inactive" && !ctx.perms.has("objects.deactivate")}>{t(l)}</option>)}</select></F>}
        </div>
      </div>
      <div className="form-section"><h3>{t("Standort & Kontakt")}</h3>
        <div className="fgrid">
          <F label="Adresse"><input className="input" value={v.address} onChange={set("address")} /></F>
          <F label="Ort"><input className="input" value={v.city} onChange={set("city")} /></F>
          <F label="Ansprechpartner"><input className="input" value={v.contact_name} onChange={set("contact_name")} /></F>
          <F label="Kontakt-Telefon"><input className="input" value={v.contact_phone} onChange={set("contact_phone")} /></F>
        </div>
        <F label="Beschreibung"><textarea className="input" rows={3} value={v.description} onChange={set("description")} /></F>
      </div>
    </Modal>
  );
}

export function ObjectDetail({ ctx, id }: { ctx: Ctx; id: number }) {
  useLang();
  const tick = useLiveTick((e) => e.type === "shift" || e.type === "checkin" || e.type === "object" || e.type === "violation");
  const { data, err, reload } = useData<any>(`/api/admin/objects/${id}`, [tick]);
  const [edit, setEdit] = useState(false);
  const now = useNow();
  if (!data) return <Page title="Objekte" back={() => ctx.nav("/ls/objects")}><Err e={err} retry={reload} />{!err && <Loading />}</Page>;
  const o = data.object, s = data.stats;
  return (
    <Page title={o.name || tr(o.label)} back={() => ctx.nav("/ls/objects")} sub={<><span className="mono">{o.code}</span><span className="sep" /><Tag v={o.status} map={O_STATUS} />{o.address && <><span className="sep" /><Icon n="mapPin" s={13} />{o.address}{o.city ? ", " + o.city : ""}</>}</>} actions={<>
      {o.contact_phone && <a className="btn btn-secondary" href={`tel:${o.contact_phone}`}><Icon n="phone" s={16} />{o.contact_name ?? t("Anrufen")}</a>}
      {ctx.perms.has("objects.edit") && <button className="btn btn-primary" onClick={() => setEdit(true)}><Icon n="pencil" s={16} />{t("Bearbeiten")}</button>}
    </>}>
      {o.description && <p className="lead pre">{o.description}</p>}
      <div className="kpis kpis-sm">
        <div className="kpi kpi-green"><span className="kpi-ic"><Icon n="activity" s={16} /></span><span className="kpi-v">{data.on_site.length}</span><span className="kpi-l">{t("Im Dienst")}</span></div>
        <div className={`kpi ${data.pending.length ? "kpi-amber" : ""}`}><span className="kpi-ic"><Icon n="timer" s={16} /></span><span className="kpi-v">{data.pending.length}</span><span className="kpi-l">{t("Bald fällig")}</span></div>
        <div className={`kpi ${data.problems.length ? "kpi-red" : ""}`}><span className="kpi-ic"><Icon n="clock" s={16} /></span><span className="kpi-v">{data.problems.length}</span><span className="kpi-l">{t("Überfällig")}</span></div>
        <div className="kpi"><span className="kpi-ic"><Icon n="shifts" s={16} /></span><span className="kpi-v">{s.shifts}</span><span className="kpi-l">{t("Schichten")}</span></div>
        <div className="kpi"><span className="kpi-ic"><Icon n="clock" s={16} /></span><span className="kpi-v kpi-v-sm">{fDur(s.hours_ms)}</span><span className="kpi-l">{t("Stunden")}</span></div>
        <div className="kpi"><span className="kpi-ic"><Icon n="percent" s={16} /></span><span className="kpi-v">{pct(s.punctuality)}</span><span className="kpi-l">{t("Pünktlichkeit")}</span></div>
      </div>
      <Panel title="Aktuell im Dienst" icon="activity" flush>
        <Table rows={data.on_site} empty="Niemand im Dienst." emptyIcon="users" onRow={(r: any) => ctx.nav(`/ls/employees/${r.user_id}`)} rowCls={(r: any) => "row-" + liveStatusAt(r, now).toLowerCase()} cols={[
          { h: "Status", c: (r: any) => <LiveBadge s={liveStatusAt(r, now)} /> }, { h: "Mitarbeiter", c: (r: any) => <Person name={r.employee} sub={r.employee_no} /> },
          { h: "Beginn", c: (r: any) => <span className="mono">{fT(r.started_at)}</span> }, { h: "Nächste Frist", c: (r: any) => <span className="mono">{fT(r.next_due_at)}</span> },
          { h: "", c: (r: any) => <LiveActions r={{ ...r, status: liveStatusAt(r, now) }} ctx={ctx} reload={reload} compact />, cls: "cell-actions" },
        ]} />
      </Panel>
      <div className="g2">
        <Panel title="Zugewiesene Mitarbeiter" icon="users">
          {data.assigned.length ? <ul className="plist">{data.assigned.map((u: any) => <li key={u.id} onClick={() => ctx.nav(`/ls/employees/${u.id}`)}><Person name={u.name} sub={<><span className="mono">{u.employee_no}</span> · {u.phone ?? "–"}</>} /><Icon n="chevronRight" s={16} className="muted" /></li>)}</ul> : <Empty icon="users" text="Niemand zugewiesen." />}
        </Panel>
        <Panel title="Verstöße" icon="violation" flush><ViolationTable rows={data.violations.slice(0, 20)} ctx={ctx} /></Panel>
      </div>
      <Panel title="Schichten" icon="shifts" flush>
        <Table rows={data.history} emptyIcon="shifts" onRow={(r: any) => ctx.nav(`/ls/shifts/${r.shift_id}`)} cols={[
          { h: "Beginn", c: (r: any) => fDT(r.started_at), cls: "nowrap" }, { h: "Ende", c: (r: any) => fDT(r.ended_at), cls: "nowrap" }, { h: "Mitarbeiter", c: (r: any) => <Person name={r.employee} size="sm" /> },
          { h: "Dauer", c: (r: any) => fDur((r.ended_at ?? now) - r.started_at), cls: "nowrap" }, { h: "Status", c: (r: any) => <Tag v={r.status_db} map={S_STATUS} /> },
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
    <Page title="Schichten" icon="shifts" sub={data ? t("{n} Einträge", { n: data.total }) : undefined} actions={<>
      <ExportButtons kind="shifts" query={query} perms={ctx.perms} />
      {ctx.perms.has("shifts.create") && <button className="btn btn-primary" onClick={() => setCreate(true)}><Icon n="plus" s={16} />{t("Schicht anlegen")}</button>}
    </>}>
      <div className="toolbar">
        <PeriodPicker value={period} onChange={(p) => { setPeriod(p); setPage(0); }} />
        <select className="input input-sm" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }}><option value="">{t("Alle Status")}</option>{Object.entries(S_STATUS).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select>
        <select className="input input-sm" value={site} onChange={(e) => { setSite(e.target.value); setPage(0); }}><option value="">{t("Alle Objekte")}</option>{sites.data?.sites.map((s: any) => <option key={s.id} value={s.id}>{siteName(s)}</option>)}</select>
        <SearchInput value={q} onChange={(v) => { setQ(v); setPage(0); }} />
      </div>
      <Err e={err} retry={reload} />
      <Panel flush>
        {!data ? <Loading /> : <>
          <Table rows={data.rows} emptyIcon="shifts" empty="Keine Schichten in diesem Zeitraum." onRow={(r: any) => ctx.nav(`/ls/shifts/${r.shift_id}`)} cols={[
            { h: "Beginn", c: (r: any) => <span className="mono">{fDT(r.started_at)}</span>, cls: "nowrap" }, { h: "Ende", c: (r: any) => r.ended_at ? <span className="mono">{fDT(r.ended_at)}</span> : <span className="badge badge-success"><i className="dot dot-live" />{t("läuft")}</span>, cls: "nowrap" },
            { h: "Mitarbeiter", c: (r: any) => <Person name={r.employee} size="sm" /> }, { h: "Objekt", c: (r: any) => tr(r.object) },
            { h: "Dauer", c: (r: any) => fDur(r.actual_ms), cls: "nowrap hide-sm" }, { h: "Meldungen", c: (r: any) => r.confirmations, cls: "num hide-sm" },
            { h: "Verstöße", c: (r: any) => r.violations ? <span className="count count-red">{r.violations}</span> : <span className="count">0</span>, cls: "num" },
            { h: "Status", c: (r: any) => <Tag v={r.status_db} map={S_STATUS} /> }, { h: "Quelle", c: (r: any) => r.source === "admin" ? t("Leitstelle") : "App", cls: "hide-md" },
          ]} />
          <Pager total={data.total} page={page} setPage={setPage} size={50} />
        </>}
      </Panel>
      {create && <CreateShift ctx={ctx} sites={sites.data?.sites ?? []} onClose={() => setCreate(false)} onDone={(id) => { setCreate(false); reload(); ctx.nav(`/ls/shifts/${id}`); }} />}
    </Page>
  );
}

export function Pager({ total, page, setPage, size }: { total: number; page: number; setPage: (n: number) => void; size: number }) {
  useLang();
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1) return null;
  return <div className="pager"><span>{t("{a}–{b} von {n}", { a: page * size + 1, b: Math.min(total, (page + 1) * size), n: total })}</span><button className="btn btn-ghost btn-sm btn-icon" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label={t("Zurück")}><Icon n="chevronLeft" s={16} /></button><b>{page + 1} / {pages}</b><button className="btn btn-ghost btn-sm btn-icon" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)} aria-label={t("Weiter")}><Icon n="chevronRight" s={16} /></button></div>;
}

const toLocalInput = (ms: number) => { const d = new Date(ms); const p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };

function CreateShift({ ctx, sites, onClose, onDone }: { ctx: Ctx; sites: any[]; onClose: () => void; onDone: (id: number) => void }) {
  useLang();
  const emps = useData<any>("/api/admin/employees?status=active");
  const [v, setV] = useState({ user_id: "", site_id: "", started_at: toLocalInput(serverNow() - 4 * 3_600_000), ended_at: "", shift_type: "day", reason: "" });
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  return (
    <Modal title="Schicht anlegen" icon="shifts" onClose={onClose} wide actions={<>
      <button className="btn btn-ghost" onClick={onClose}>{t("Abbrechen")}</button>
      <button className="btn btn-primary" onClick={async () => {
        const r: any = await act(ctx, () => api("POST", "/api/admin/shifts", { ...v, user_id: +v.user_id, site_id: +v.site_id, started_at: new Date(v.started_at).getTime(), ended_at: v.ended_at ? new Date(v.ended_at).getTime() : null }), "Schicht angelegt.");
        if (r?.id) onDone(r.id);
      }}><Icon n="check" s={16} />{t("Anlegen")}</button>
    </>}>
      <p className="alert alert-info"><Icon n="info" s={16} /><span>{t("Für Nachträge (z. B. Papierprotokoll). Wird als „Quelle: Leitstelle“ gekennzeichnet und protokolliert. Ohne Ende läuft die Schicht mit normalen Kontrollfristen.")}</span></p>
      <div className="fgrid">
        <F label="Mitarbeiter"><select className="input" value={v.user_id} onChange={set("user_id")}><option value="">—</option>{emps.data?.employees.map((e: any) => <option key={e.id} value={e.id}>{e.name} ({e.employee_no})</option>)}</select></F>
        <F label="Objekt"><select className="input" value={v.site_id} onChange={set("site_id")}><option value="">—</option>{sites.map((s) => <option key={s.id} value={s.id}>{siteName(s)}</option>)}</select></F>
        <F label="Beginn"><input type="datetime-local" className="input" value={v.started_at} onChange={set("started_at")} /></F>
        <F label="Ende" hint="leer = läuft noch"><input type="datetime-local" className="input" value={v.ended_at} onChange={set("ended_at")} /></F>
        <F label="Typ"><select className="input" value={v.shift_type} onChange={set("shift_type")}><option value="day">{t("Tagschicht")}</option><option value="night">{t("Nachtschicht")}</option></select></F>
      </div>
      <F label="Grund"><textarea className="input" rows={2} value={v.reason} onChange={set("reason")} /></F>
    </Modal>
  );
}

export function ShiftDetail({ ctx, id }: { ctx: Ctx; id: number }) {
  useLang();
  const tick = useLiveTick((e) => e.shift_id === id);
  const { data, err, reload } = useData<any>(`/api/admin/shifts/${id}`, [tick]);
  const [dlg, setDlg] = useState<string | null>(null);
  const now = useNow();
  if (!data) return <Page title="Schicht" back={() => history.back()}><Err e={err} retry={reload} />{!err && <Loading />}</Page>;
  const s = data.shift;
  const st = liveStatusAt(s, now);
  return (
    <Page title={`${t("Schicht")} #${s.shift_id}`} back={() => history.back()} sub={<>{s.employee}<span className="sep" />{tr(s.object)}<span className="sep" /><Tag v={s.status_db} map={S_STATUS} />{!s.ended_at && <LiveBadge s={st} plain />}</>} actions={
      <MoreMenu items={[
        ctx.perms.has("shifts.edit") && ["pencil", "Korrigieren", () => setDlg("adjust")],
        ctx.perms.has("shifts.invalidate") && s.status_db !== "invalid" && ["ban", "Ungültig markieren", () => setDlg("invalid")],
        ctx.perms.has("shifts.delete") && ["trash", "Löschen", () => setDlg("delete"), "danger"],
      ]} />
    }>
      {!s.ended_at && <Panel className="panel-live" title={<><span className="live-dot" />{t("Läuft")}</>} actions={<LiveActions r={{ ...s, status: st }} ctx={ctx} reload={reload} />}><span /></Panel>}
      <div className="kv">
        <div><span>{t("Mitarbeiter")}</span><b className="link" onClick={() => ctx.nav(`/ls/employees/${s.user_id}`)}>{s.employee} <small className="mono">{s.employee_no}</small></b></div>
        <div><span>{t("Telefon")}</span><b className="mono">{s.phone ?? "–"}</b></div>
        <div><span>{t("Objekt")}</span><b className="link" onClick={() => ctx.nav(`/ls/objects/${s.site_id}`)}>{tr(s.object)}</b></div>
        <div><span>{t("Beginn")}</span><b className="mono">{fDTs(s.started_at)}</b></div>
        <div><span>{t("Ende")}</span><b className="mono">{fDTs(s.ended_at)}</b></div>
        <div><span>{t("Dauer")}</span><b>{fDur((s.ended_at ?? now) - s.started_at)}</b></div>
        <div><span>{t("Kontrolle")}</span><b>{t("alle {n} min", { n: s.interval_min })} · PENDING {s.warn_min} · CRITICAL {s.critical_min} <small className="muted">v{s.settings_version}</small></b></div>
        <div><span>{t("Quelle")}</span><b>{s.source === "admin" ? t("Leitstelle") : "App"}</b></div>
        {s.close_reason && <div><span>{t("Grund")}</span><b>{tr(s.close_reason)}</b></div>}
        {s.invalid_reason && <div><span>{t("ungültig")}</span><b className="txt-danger">{s.invalid_reason}</b></div>}
      </div>
      <div className="g2">
        <Panel title="Meldungen" icon="checkCircle">
          {data.confirmations.length ? <ol className="timeline">{data.confirmations.map((c: any, i: number) => <li key={i} className={c.overdue_ms > 0 ? "late" : "ok"}><b className="mono">{fT(c.checked_at)}</b><span className="hint">{t("Frist")} {fT(c.due_at)}</span>{c.overdue_ms > 0 ? <span className="badge badge-danger">+{fMin(c.overdue_ms)}</span> : <span className="badge badge-success">{t("pünktlich")}</span>}</li>)}</ol> : <Empty icon="checkCircle" text="Noch keine Meldungen." />}
        </Panel>
        <Panel title="Verstöße" icon="violation" flush><ViolationTable rows={data.violations} ctx={ctx} /></Panel>
      </div>
      {(data.adjustments.length > 0 || data.acknowledgements.length > 0) && <Panel title="Korrekturen & Quittierungen" icon="history">
        <ul className="feed">
          {data.adjustments.map((a: any) => <li key={"a" + a.id}><div className="feed-h"><Avatar name={a.admin_name} size="sm" /><b>{a.admin_name}</b><span>{fDT(a.created_at)}</span></div>{a.field === "started_at" ? t("Beginn") : t("Ende")}: <span className="mono strike">{fDTs(+a.old_value)}</span> → <b className="mono">{fDTs(+a.new_value)}</b><div className="hint">{a.reason}</div></li>)}
          {data.acknowledgements.map((a: any, i: number) => <li key={"k" + i}><div className="feed-h"><Avatar name={a.admin_name} size="sm" /><b>{a.admin_name}</b><span>{fDT(a.created_at)}</span></div>{t("Quittiert")} ({t("Frist")} {fT(a.due_at)}){a.comment && <span className="hint"> – {a.comment}</span>}</li>)}
        </ul>
      </Panel>}
      {dlg === "adjust" && <AdjustModal ctx={ctx} s={s} onClose={() => { setDlg(null); reload(); }} />}
      {dlg === "invalid" && <ReasonModal title="Ungültig markieren" danger okLabel="Ungültig markieren" onClose={() => setDlg(null)} onOk={(r) => act(ctx, () => api("POST", `/api/admin/shifts/${id}/invalidate`, { reason: r }), "Gespeichert.").then((x) => { reload(); return x; })} />}
      {dlg === "delete" && <ReasonModal title="Schicht löschen" danger okLabel="Endgültig löschen" onClose={() => setDlg(null)} text={<p>{t("Schicht und Meldungen werden gelöscht. Verstöße bleiben erhalten. Der vollständige Stand vorher wird im Admin-Journal gespeichert.")}</p>}
        onOk={(r) => act(ctx, () => api("POST", `/api/admin/shifts/${id}/delete`, { reason: r }), "Gelöscht.").then((x) => { if (x) ctx.nav("/ls/shifts"); return x; })} />}
    </Page>
  );
}

function AdjustModal({ ctx, s, onClose }: { ctx: Ctx; s: any; onClose: () => void }) {
  useLang();
  const [field, setField] = useState(s.ended_at ? "ended_at" : "started_at");
  const [val, setVal] = useState(toLocalInput(s[field] ?? s.started_at));
  const [reason, setReason] = useState("");
  return (
    <Modal title="Korrigieren" icon="pencil" onClose={onClose} actions={<><button className="btn btn-ghost" onClick={onClose}>{t("Abbrechen")}</button>
      <button className="btn btn-primary" disabled={reason.trim().length < 3} onClick={async () => { if (await act(ctx, () => api("POST", `/api/admin/shifts/${s.shift_id}/adjust`, { field, value: new Date(val).getTime(), reason }), "Gespeichert.")) onClose(); }}>{t("Speichern")}</button></>}>
      <p className="modal-text">{t("Originalwert bleibt in der Korrektur-Historie und im Admin-Journal erhalten.")}</p>
      <div className="fgrid">
        <F label="Feld"><select className="input" value={field} onChange={(e) => { setField(e.target.value); setVal(toLocalInput(s[e.target.value] ?? s.started_at)); }}><option value="started_at">{t("Beginn")}</option>{s.ended_at && <option value="ended_at">{t("Ende")}</option>}</select></F>
        <F label="Neuer Wert"><input type="datetime-local" className="input" value={val} onChange={(e) => setVal(e.target.value)} /></F>
      </div>
      <F label="Grund"><textarea className="input" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></F>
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
    <Page title="Verstöße" icon="violation" sub={data ? t("{n} Einträge", { n: data.total }) : undefined} actions={<>
      <ExportButtons kind="violations" query={query} perms={ctx.perms} />
      {ctx.perms.has("violations.manage") && <button className="btn btn-primary" onClick={() => setCreate(true)}><Icon n="plus" s={16} />{t("Verstoß erfassen")}</button>}
    </>}>
      <div className="toolbar">
        <PeriodPicker value={period} onChange={(p) => { setPeriod(p); setPage(0); }} />
        <select className="input input-sm" value={type} onChange={(e) => { setType(e.target.value); setPage(0); }}><option value="">{t("Alle Typen")}</option>{Object.entries(V_TYPE).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select>
        <select className="input input-sm" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }}><option value="">{t("Alle Status")}</option>{Object.entries(V_STATUS).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select>
        <SearchInput value={q} onChange={(v) => { setQ(v); setPage(0); }} />
      </div>
      <Err e={err} retry={reload} />
      <Panel flush>{!data ? <Loading /> : <><ViolationTable rows={data.rows} ctx={ctx} /><Pager total={data.total} page={page} setPage={setPage} size={50} /></>}</Panel>
      {create && <CreateViolation ctx={ctx} onClose={() => setCreate(false)} onDone={(id) => { setCreate(false); reload(); ctx.nav(`/ls/violations/${id}`); }} />}
    </Page>
  );
}

function CreateViolation({ ctx, onClose, onDone }: { ctx: Ctx; onClose: () => void; onDone: (id: number) => void }) {
  useLang();
  const emps = useData<any>("/api/admin/employees");
  const [v, setV] = useState({ user_id: "", comment: "" });
  return (
    <Modal title="Verstoß erfassen" icon="violation" onClose={onClose} actions={<><button className="btn btn-ghost" onClick={onClose}>{t("Abbrechen")}</button>
      <button className="btn btn-primary" disabled={!v.user_id || v.comment.trim().length < 3} onClick={async () => { const r: any = await act(ctx, () => api("POST", "/api/admin/violations", { user_id: +v.user_id, comment: v.comment }), "Verstoß erfasst."); if (r?.id) onDone(r.id); }}>{t("Anlegen")}</button></>}>
      <F label="Mitarbeiter"><select className="input" value={v.user_id} onChange={(e) => setV({ ...v, user_id: e.target.value })}><option value="">—</option>{emps.data?.employees.map((e: any) => <option key={e.id} value={e.id}>{e.name} ({e.employee_no})</option>)}</select></F>
      <F label="Beschreibung"><textarea className="input" rows={3} value={v.comment} onChange={(e) => setV({ ...v, comment: e.target.value })} /></F>
      <small className="hint">{t("Der Mitarbeiter wird benachrichtigt.")}</small>
    </Modal>
  );
}

const V_FLOW = ["new", "under_review", "confirmed", "disputed", "resolved"];
export function ViolationDetail({ ctx, id }: { ctx: Ctx; id: number }) {
  useLang();
  const tick = useLiveTick((e) => e.type === "violation");
  const { data, err, reload } = useData<any>(`/api/admin/violations/${id}`, [tick]);
  const [comment, setComment] = useState(""); const [note, setNote] = useState("");
  if (!data) return <Page title="Verstoß" back={() => history.back()}><Err e={err} retry={reload} />{!err && <Loading />}</Page>;
  const v = data.violation;
  const upd = (b: any, ok = "Gespeichert.") => act(ctx, () => api("POST", `/api/admin/violations/${id}`, b), ok).then((x) => { if (x) { setComment(""); setNote(""); reload(); } });
  const evLabel = (e: any) => e.kind === "status" ? <>{t(V_STATUS[e.from_status])} <Icon n="arrowRight" s={12} /> <b>{t(V_STATUS[e.to_status])}</b></> : e.kind === "note" ? t("Interne Notiz") : e.kind === "created" ? t("erstellt") : e.kind === "overdue_update" ? t("Meldung eingegangen") : t("Kommentar");
  return (
    <Page title={`${t("Verstoß")} ${v.no}`} back={() => history.back()} sub={<><span className={`vtype v-${v.type}`}>{t(V_TYPE[v.type])}</span><span className="sep" /><Tag v={v.status} map={V_STATUS} /></>}>
      <div className="kv">
        <div><span>{t("Mitarbeiter")}</span><b className="link" onClick={() => ctx.nav(`/ls/employees/${v.user_id}`)}>{v.employee_name} <small className="mono">{v.employee_no}</small></b></div>
        <div><span>{t("Objekt")}</span><b>{tr(v.object_label ?? "–")}</b></div>
        <div><span>{t("Schicht")}</span><b className={v.shift_id ? "link" : ""} onClick={() => v.shift_id && ctx.nav(`/ls/shifts/${v.shift_id}`)}>{v.shift_id ? "#" + v.shift_id : "–"}</b></div>
        <div><span>{t("Frist")}</span><b className="mono">{fDTs(v.due_at)}</b></div>
        <div><span>{t("Erkannt")}</span><b className="mono">{fDTs(v.occurred_at)}</b></div>
        <div><span>{t("Verspätung")}</span><b>{v.overdue_ms ? fMin(v.overdue_ms) : "–"}{v.resolved_at ? ` · ${t("Meldung um {t}", { t: fT(v.resolved_at) })}` : v.type === "missed_checkin" ? ` · ${t("noch keine Meldung")}` : ""}</b></div>
        <div><span>{t("Quelle")}</span><b>{v.source === "system" ? t("System (automatisch)") : `${t("Leitstelle")} · ${v.created_by_name ?? ""}`}</b></div>
        {v.comment && <div className="kv-wide"><span>{t("Kommentar")}</span><b>{tr(v.comment)}</b></div>}
      </div>
      {ctx.perms.has("violations.manage") && <Panel title="Bearbeitung" icon="pencil">
        <div className="stepper">
          {V_FLOW.map((k) => <button key={k} className={`stepper-s ${v.status === k ? "on" : ""} st-${k}`} disabled={v.status === k} onClick={() => upd({ status: k, comment: comment || undefined })}><i />{t(V_STATUS[k])}</button>)}
        </div>
        <div className="fgrid fgrid-2">
          <F label="Kommentar" hint="Sichtbar im Verlauf"><textarea className="input" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} /></F>
          <F label="Interne Notiz" hint="Nur für die Leitstelle"><textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></F>
        </div>
        <div className="btn-row"><button className="btn btn-secondary" disabled={!comment.trim() && !note.trim()} onClick={() => upd({ comment: comment || undefined, note: note || undefined })}><Icon n="plus" s={15} />{t("Hinzufügen")}</button></div>
      </Panel>}
      <Panel title="Verlauf" icon="history">
        <ol className="vtimeline">{data.events.map((e: any) => <li key={e.id} className={`ev-${e.kind}`}>
          <span className="vt-dot" />
          <div className="feed-h"><b>{e.actor_name ?? t("System")}</b><span className="mono">{fDTs(e.created_at)}</span><span className="vt-k">{evLabel(e)}</span></div>
          {e.body && <p className="pre">{tr(e.body)}</p>}
        </li>)}</ol>
      </Panel>
    </Page>
  );
}

// ───────── Vorkommnisse (Meldungen der Mitarbeiter mit Foto) ─────────
const INC_TONE: Record<string, string> = { "Neu": "warning", "In Bearbeitung": "info", "Erledigt": "success" };
export function Incidents({ ctx }: { ctx: Ctx }) {
  useLang();
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const { data, err, reload } = useData<any>(`/api/incidents${qs({ status })}`);
  return (
    <Page title="Vorkommnisse" icon="incidents">
      <div className="toolbar"><div className="seg">{[["", "Alle"], ["Neu", "Neu"], ["In Bearbeitung", "In Bearbeitung"], ["Erledigt", "Erledigt"]].map(([k, l]) => <button key={k} className={status === k ? "on" : ""} onClick={() => setStatus(k)}>{t(l)}</button>)}</div></div>
      <Err e={err} retry={reload} />
      <Panel flush>{!data ? <Loading /> : <Table rows={data.incidents} emptyIcon="incidents" empty="Keine Vorkommnisse." onRow={(i: any) => setOpen(i.id)} cols={[
        { h: "Zeit", c: (i: any) => <span className="mono">{fDT(i.created_at)}</span>, cls: "nowrap" }, { h: "Mitarbeiter", c: (i: any) => <Person name={i.user_name} size="sm" /> }, { h: "Objekt", c: (i: any) => tr(siteLabel(i.site_code)) },
        { h: "Typ", c: (i: any) => t(i.category) }, { h: "Dringlichkeit", c: (i: any) => <span className={`badge ${i.urgency === "hoch" ? "badge-danger" : i.urgency === "mittel" ? "badge-warning" : "badge-muted"}`}>{t(i.urgency)}</span> },
        { h: "Foto", c: (i: any) => i.has_photo ? <Icon n="camera" s={16} /> : "", cls: "hide-sm" }, { h: "Status", c: (i: any) => <span className={`badge badge-${INC_TONE[i.status] ?? "muted"}`}><i className="dot" />{t(i.status)}</span> },
      ]} />}</Panel>
      {open && <IncidentModal ctx={ctx} id={open} onClose={() => { setOpen(null); reload(); }} />}
    </Page>
  );
}

function IncidentModal({ ctx, id, onClose }: { ctx: Ctx; id: number; onClose: () => void }) {
  useLang();
  const { data, reload } = useData<any>(`/api/incidents/${id}`);
  const [c, setC] = useState("");
  const i = data?.incident;
  return (
    <Modal title={t("Vorkommnis #{id}", { id })} icon="incidents" onClose={onClose} wide>
      {!i ? <Loading rows={3} /> : <>
        <div className="kv-inline"><span><small>{t("Typ")}</small><b>{t(i.category)}</b></span><span><small>{t("Dringlichkeit")}</small><b>{t(i.urgency)}</b></span><span><small>{t("Mitarbeiter")}</small><b>{i.user_name}</b></span><span><small>{t("Objekt")}</small><b>{tr(siteLabel(i.site_code))}</b></span><span><small>{t("Zeit")}</small><b>{fDT(i.created_at)}</b></span></div>
        <p className="pre lead">{i.description}</p>
        {i.has_photo && <img className="inc-photo" src={`/api/incidents/${id}/photo`} alt={t("Foto zur Meldung")} />}
        {i.comments.length > 0 && <ul className="feed">{i.comments.map((x: any, k: number) => <li key={k}><div className="feed-h"><Avatar name={x.author_name} size="sm" /><b>{x.author_name}</b><span>{fDT(x.created_at)}</span></div><p className="pre">{x.body}</p></li>)}</ul>}
        {ctx.perms.has("incidents.manage") && <div className="form-section">
          <F label="Kommentar"><textarea className="input" rows={2} value={c} onChange={(e) => setC(e.target.value)} /></F>
          <div className="seg">
            {["Neu", "In Bearbeitung", "Erledigt"].map((s) => <button key={s} className={i.status === s ? "on" : ""} onClick={() => act(ctx, () => api("POST", `/api/admin/incidents/${id}`, { status: s, comment: c || undefined }), "Gespeichert.").then(() => { setC(""); reload(); })}>{t(s)}</button>)}
          </div>
        </div>}
      </>}
    </Modal>
  );
}

export { Meter };
