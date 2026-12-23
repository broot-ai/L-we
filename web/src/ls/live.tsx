// Dashboard und Live-Monitoring.
import { PushNudge } from "./devicePush";
import { useMemo, useState } from "react";
import { api } from "../api";
import { t, tr, useLang } from "../i18n";
import { Icon } from "../icons";
import { act, clock, Ctx, Empty, Err, F, fT, liveStatusAt, LiveBadge, Loading, Modal, Page, Panel, qs, ReasonModal, Table, Tag, useData, useLiveTick, useNow, V_STATUS, V_TYPE, fDTs, Person, SearchInput, siteName, num } from "./common";

function Kpi({ label, value, tone, onClick, sub, icon }: { label: string; value: number | string; tone?: string; onClick?: () => void; sub?: string; icon: string }) {
  useLang();
  return (
    <button className={`kpi ${tone ? "kpi-" + tone : ""}`} onClick={onClick} disabled={!onClick}>
      <span className="kpi-top"><span className="kpi-ic"><Icon n={icon} s={18} /></span>{onClick && <Icon n="arrowUpRight" s={15} className="kpi-go" />}</span>
      <span className="kpi-v">{typeof value === "number" ? num(value) : value}</span>
      <span className="kpi-l">{t(label)}</span>
      {sub && <span className="kpi-s">{sub}</span>}
    </button>
  );
}

/** Zeile im Live-Monitoring: Status und Zähler rechnen sekundengenau aus Serverzeit weiter. */
function LiveRowTime({ r, now }: { r: any; now: number }) {
  if (!r.next_due_at || r.ended_at) return <span className="muted">–</span>;
  const d = r.next_due_at - now;
  return d >= 0 ? <span className="mono">{fT(r.next_due_at)} <small className="muted">· {clock(d).slice(3)}</small></span>
    : <span className="mono txt-danger">+{clock(-d)}</span>;
}

export function LiveActions({ r, ctx, reload, compact }: { r: any; ctx: Ctx; reload: () => void; compact?: boolean }) {
  useLang();
  const [dlg, setDlg] = useState<null | "ack" | "close" | "comment">(null);
  const overdue = r.status === "OVERDUE" || r.status === "CRITICAL";
  return (
    <div className="act-row" onClick={(e) => e.stopPropagation()}>
      {r.phone && <a className="btn btn-icon btn-ghost btn-sm" title={t("Anrufen")} href={`tel:${String(r.phone).replace(/[^\d+]/g, "")}`}><Icon n="phone" s={15} />{!compact && t("Anrufen")}</a>}
      {overdue && ctx.perms.has("live.view") && !r.acknowledged && <button className="btn btn-primary btn-sm" onClick={() => setDlg("ack")}><Icon n="check" s={15} /><span className="lbl">{t("Quittieren")}</span></button>}
      {r.acknowledged && <span className="badge badge-info" title={r.acknowledged.comment ?? ""}><Icon n="check" s={12} />{r.acknowledged.admin_name} · {fT(r.acknowledged.created_at)}</span>}
      {ctx.perms.has("live.view") && <button className="btn btn-icon btn-ghost btn-sm" title={t("Kommentar / Übergabe")} onClick={() => setDlg("comment")}><Icon n="message" s={15} />{!compact && t("Kommentar / Übergabe")}</button>}
      {ctx.perms.has("shifts.edit") && r.shift_id && !r.ended_at && <button className="btn btn-icon btn-ghost btn-sm btn-ghost-danger" title={t("Schicht beenden")} onClick={() => setDlg("close")}><Icon n="stop" s={14} />{!compact && t("Schicht beenden")}</button>}
      {dlg === "ack" && <ReasonModal title="Überfälligkeit quittieren" icon="check" label="Kommentar (z. B. „telefonisch erreicht“)" min={0} okLabel="Quittieren" onClose={() => setDlg(null)}
        text={<p>{r.employee} · {tr(r.object)}. {t("Die Frist bleibt bestehen – nur der Mitarbeiter kann sie durch eine Meldung zurücksetzen.")}</p>}
        onOk={(c) => act(ctx, () => api("POST", `/api/admin/shifts/${r.shift_id}/ack`, { comment: c }), "Quittiert.").then((x) => { reload(); return x; })} />}
      {dlg === "close" && <ReasonModal title="Schicht beenden" danger okLabel="Schicht beenden" onClose={() => setDlg(null)}
        text={<p>{r.employee} · {tr(r.object)}. {t("Wird als unberechtigtes Schichtende erfasst (Verstoß) und im Admin-Journal protokolliert.")}</p>}
        onOk={(c) => act(ctx, () => api("POST", `/api/admin/shifts/${r.shift_id}/close`, { reason: c }), "Schicht beendet.").then((x) => { reload(); return x; })} />}
      {dlg === "comment" && <CommentModal r={r} ctx={ctx} onClose={() => { setDlg(null); reload(); }} />}
    </div>
  );
}

function CommentModal({ r, ctx, onClose }: { r: any; ctx: Ctx; onClose: () => void }) {
  useLang();
  const [body, setBody] = useState(""); const [to, setTo] = useState("");
  const d = useData<any>("/api/admin/dispatchers");
  return (
    <Modal title="Kommentar / Übergabe" icon="message" onClose={onClose} actions={<>
      <button className="btn btn-ghost" onClick={onClose}>{t("Abbrechen")}</button>
      <button className="btn btn-primary" disabled={body.trim().length < 2} onClick={async () => { const x = await act(ctx, () => api("POST", `/api/admin/employees/${r.user_id}/comments`, { body, shift_id: r.shift_id, handed_to: to ? +to : undefined }), "Gespeichert."); if (x) onClose(); }}>{t("Speichern")}</button>
    </>}>
      <Person name={r.employee} sub={tr(r.object ?? "")} />
      <F label="Kommentar"><textarea className="input" rows={3} value={body} onChange={(e) => setBody(e.target.value)} autoFocus /></F>
      <F label="Übergeben an" hint="Der gewählte Disponent erhält eine Benachrichtigung."><select className="input" value={to} onChange={(e) => setTo(e.target.value)}><option value="">—</option>{d.data?.dispatchers.filter((x: any) => x.id !== ctx.me.id).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></F>
    </Modal>
  );
}

export function Dashboard({ ctx }: { ctx: Ctx }) {
  useLang();
  const tick = useLiveTick();
  const { data, err, reload } = useData<any>("/api/admin/dashboard", [tick]);
  const now = useNow();
  const hour = +new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", hourCycle: "h23" }).format(now);
  const greet = hour < 11 ? "Guten Morgen" : hour < 18 ? "Guten Tag" : "Guten Abend";
  if (!data) return <Page title="Dashboard" icon="dashboard"><Err e={err} retry={reload} />{!err && <><div className="kpis">{Array.from({ length: 8 }, (_, i) => <div key={i} className="sk sk-kpi" />)}</div><Loading /></>}</Page>;
  const c = data.cards;
  const go = (f: string) => () => ctx.nav("/ls/live?f=" + f);
  const tickOk = data.last_tick_at && now - data.last_tick_at < 3 * 60_000;
  const allOk = !c.overdue && !c.critical;
  return (
    <Page title="Dashboard" icon="dashboard" sub={<>{t(greet)}, {ctx.me.first_name ?? ctx.me.username} · <span className="mono">{fDTs(now)}</span></>}
      actions={<span className={`status-pill ${allOk ? "ok" : c.critical ? "crit" : "warn"}`}><i />{allOk ? t("Alle Posten in Ordnung") : c.critical ? t("{n} kritisch", { n: c.critical }) : t("{n} überfällig", { n: c.overdue })}</span>}>
      <PushNudge onOpen={() => ctx.nav("/ls/profile")} />
      {!tickOk && <div className="alert alert-warning"><Icon n="timer" s={16} /><span>{t("Hintergrundprüfung meldet sich nicht. Verstöße werden trotzdem beim Öffnen der Seiten erkannt.")}</span></div>}
      <div className="kpis">
        <Kpi icon="users" label="Mitarbeiter gesamt" value={c.total_employees} onClick={ctx.perms.has("employees.view") ? () => ctx.nav("/ls/employees") : undefined} sub={c.pending_approval ? t("{n} warten auf Freigabe", { n: c.pending_approval }) : undefined} />
        <Kpi icon="activity" label="Aktive Schichten" value={c.active_shifts} onClick={go("on_shift")} sub={t("{n} heute beendet", { n: c.completed_today })} />
        <Kpi icon="objects" label="Aktive Objekte" value={`${c.active_objects}/${c.total_objects}`} onClick={ctx.perms.has("objects.view") ? () => ctx.nav("/ls/objects") : undefined} />
        <Kpi icon="violation" label="Verstöße heute" value={c.violations_today} tone={c.violations_today ? "amber-soft" : undefined} onClick={ctx.perms.has("violations.view") ? () => ctx.nav("/ls/violations") : undefined} />
        <Kpi icon="checkCircle" label="Bestätigt" value={c.confirmed} tone="green" onClick={go("confirmed")} sub="SAFE" />
        <Kpi icon="timer" label="Bald fällig" value={c.pending} tone="amber" onClick={go("pending")} sub="PENDING" />
        <Kpi icon="clock" label="Überfällig" value={c.overdue} tone={c.overdue ? "red" : undefined} onClick={go("overdue")} sub="OVERDUE" />
        <Kpi icon="siren" label="Kritisch" value={c.critical} tone={c.critical ? "crit" : undefined} onClick={go("critical")} sub="CRITICAL" />
      </div>
      <div className="g2">
        <Panel title="Kritische Ereignisse" icon="siren" tone={data.critical_events.length ? "red" : undefined} actions={data.critical_events.length > 0 && <span className="badge badge-danger">{data.critical_events.length}</span>}>
          {data.critical_events.length ? (
            <ul className="crit-list">
              {data.critical_events.map((r: any) => {
                const s = liveStatusAt(r, now);
                return (
                  <li key={r.shift_id} className={`crit-${s.toLowerCase()}`}>
                    <button className="crit-main" onClick={() => ctx.perms.has("employees.view") && ctx.nav(`/ls/employees/${r.user_id}`)}>
                      <Person name={r.employee} sub={tr(r.object)} size="sm" />
                      <span className="crit-r"><LiveBadge s={s} plain /><span className="mono txt-danger">+{clock(now - r.next_due_at)}</span></span>
                    </button>
                    <LiveActions r={{ ...r, status: s }} ctx={ctx} reload={reload} compact />
                  </li>
                );
              })}
            </ul>
          ) : <Empty icon="shieldCheck" text="Keine kritischen Ereignisse." sub="Alle Mitarbeiter haben ihre Meldungen rechtzeitig abgegeben." />}
        </Panel>
        <Panel title="Letzte Verstöße" icon="violation" actions={ctx.perms.has("violations.view") && <button className="btn btn-ghost btn-sm" onClick={() => ctx.nav("/ls/violations")}>{t("Alle")}<Icon n="arrowRight" s={14} /></button>}>
          {data.recent_violations.length ? <ul className="vlist">
            {data.recent_violations.map((v: any) => (
              <li key={v.id} onClick={() => ctx.perms.has("violations.view") && ctx.nav(`/ls/violations/${v.id}`)}>
                <span className={`vlist-ic v-${v.type}`}><Icon n={v.type === "manual" ? "pencil" : v.type === "unauthorized_end" ? "stop" : "clock"} s={15} /></span>
                <span className="vlist-m"><b>{v.employee_name}</b><small>{t(V_TYPE[v.type])} · {tr(v.object_label ?? "")}</small></span>
                <span className="vlist-r"><Tag v={v.status} map={V_STATUS} /><small className="mono">{fT(v.occurred_at)}</small></span>
              </li>
            ))}
          </ul> : <Empty icon="award" text="Keine Verstöße." />}
        </Panel>
      </div>
      <Panel title="Live-Monitoring" icon="live" flush actions={<button className="btn btn-ghost btn-sm" onClick={() => ctx.nav("/ls/live")}>{t("Öffnen")}<Icon n="arrowRight" s={14} /></button>}>
        <LiveTable rows={data.live} ctx={ctx} reload={reload} now={now} />
      </Panel>
    </Page>
  );
}

function LiveTable({ rows, ctx, reload, now }: { rows: any[]; ctx: Ctx; reload: () => void; now: number }) {
  return (
    <Table rows={rows} rowCls={(r: any) => "row-" + (r.shift_id ? liveStatusAt(r, now) : "OFFLINE").toLowerCase()}
      onRow={ctx.perms.has("employees.view") ? (r: any) => ctx.nav(`/ls/employees/${r.user_id}`) : undefined}
      empty="Niemand im Dienst." emptyIcon="users"
      cols={[
        { h: "Status", c: (r: any) => <LiveBadge s={r.shift_id ? liveStatusAt(r, now) : "OFFLINE"} /> },
        { h: "Mitarbeiter", c: (r: any) => <Person name={r.employee} sub={r.employee_no} /> },
        { h: "Objekt", c: (r: any) => r.object ? <span className="obj-tag"><Icon n="mapPin" s={13} />{tr(r.object)}</span> : <span className="muted">–</span> },
        { h: "Beginn", c: (r: any) => <span className="mono">{fT(r.started_at)}</span>, cls: "nowrap hide-sm" },
        { h: "Letzte Meldung", c: (r: any) => <span className="mono">{fT(r.last_checkin_at)}</span>, cls: "nowrap hide-sm" },
        { h: "Nächste Frist", c: (r: any) => <LiveRowTime r={r} now={now} />, cls: "nowrap" },
        { h: "Verstöße", c: (r: any) => r.violations ? <span className="count count-red">{r.violations}</span> : <span className="count">0</span>, cls: "num hide-sm" },
        { h: "", c: (r: any) => r.shift_id ? <LiveActions r={{ ...r, status: liveStatusAt(r, now) }} ctx={ctx} reload={reload} compact /> : null, cls: "cell-actions" },
      ]} />
  );
}

const FILTERS: [string, string, string][] = [["on_shift", "Im Dienst", "activity"], ["confirmed", "Bestätigt", "checkCircle"], ["pending", "Bald fällig", "timer"], ["overdue", "Überfällig", "clock"], ["critical", "Kritisch", "siren"], ["completed", "Beendet heute", "check"], ["all", "Alle Mitarbeiter", "users"]];

export function Live({ ctx, query }: { ctx: Ctx; query: URLSearchParams }) {
  useLang();
  const [f, setF] = useState(query.get("f") ?? "on_shift");
  const [q, setQ] = useState(""); const [site, setSite] = useState("");
  const tick = useLiveTick();
  const sites = useData<any>("/api/admin/sites");
  const { data, err, reload } = useData<any>(`/api/admin/live${qs({ filter: f, q, site_id: site })}`, [tick]);
  const now = useNow();
  const counts = data?.counts ?? {};
  const cnt: Record<string, number | undefined> = { on_shift: counts.on_shift, confirmed: counts.SAFE, pending: counts.PENDING, overdue: (counts.OVERDUE ?? 0) + (counts.CRITICAL ?? 0), critical: counts.CRITICAL, completed: counts.completed };
  const rows = useMemo(() => data?.rows ?? [], [data]);
  return (
    <Page title="Live-Monitoring" icon="live" sub={<><span className="live-dot" />{t("Echtzeit")} · <span className="mono">{fDTs(now)}</span></>}>
      <div className="chip-tabs" role="tablist">
        {FILTERS.map(([k, l, ic]) => <button key={k} role="tab" aria-selected={f === k} className={`chip-tab ${f === k ? "on" : ""} ct-${k}`} onClick={() => setF(k)}><Icon n={ic} s={15} />{t(l)}{cnt[k] !== undefined && <b>{cnt[k]}</b>}</button>)}
      </div>
      <div className="toolbar">
        <SearchInput value={q} onChange={setQ} placeholder="Name, Personal-Nr., Telefon…" />
        <select className="input input-sm" value={site} onChange={(e) => setSite(e.target.value)}><option value="">{t("Alle Objekte")}</option>{sites.data?.sites.map((s: any) => <option key={s.id} value={s.id}>{siteName(s)}</option>)}</select>
      </div>
      <Err e={err} retry={reload} />
      <Panel flush>{data ? <LiveTable rows={rows} ctx={ctx} reload={reload} now={now} /> : <Loading />}</Panel>
    </Page>
  );
}
