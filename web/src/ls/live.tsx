// Dashboard und Live-Monitoring.
import { useMemo, useState } from "react";
import { api } from "../api";
import { t, useLang } from "../i18n";
import { act, clock, Ctx, Empty, Err, F, fT, liveStatusAt, LiveBadge, Loading, Modal, Page, Panel, qs, ReasonModal, Table, Tag, useData, useLiveTick, useNow, V_STATUS, V_TYPE, fDTs } from "./common";

function Kpi({ label, value, tone, onClick, sub }: { label: string; value: number | string; tone?: string; onClick?: () => void; sub?: string }) {
  return (
    <button className={`kpi ${tone ? "kpi-" + tone : ""}`} onClick={onClick} disabled={!onClick}>
      <span className="kpi-v">{value}</span><span className="kpi-l">{t(label)}</span>{sub && <span className="kpi-s">{sub}</span>}
    </button>
  );
}

/** Zeile im Live-Monitoring: Status und Zähler rechnen sekundengenau aus Serverzeit weiter. */
function LiveRowTime({ r, now }: { r: any; now: number }) {
  if (!r.next_due_at || r.ended_at) return <span className="muted">–</span>;
  const d = r.next_due_at - now;
  return d >= 0 ? <span className="mono">{fT(r.next_due_at)} <small className="muted">({clock(d).slice(3)})</small></span>
    : <span className="mono txt-red">{t("seit")} {clock(-d)}</span>;
}

export function LiveActions({ r, ctx, reload, compact }: { r: any; ctx: Ctx; reload: () => void; compact?: boolean }) {
  useLang();
  const [dlg, setDlg] = useState<null | "ack" | "close" | "comment">(null);
  const overdue = r.status === "OVERDUE" || r.status === "CRITICAL";
  return (
    <div className="act-row" onClick={(e) => e.stopPropagation()}>
      {r.phone && <a className="b b-ghost b-sm" href={`tel:${String(r.phone).replace(/[^\d+]/g, "")}`}>☎ {compact ? "" : t("Anrufen")}</a>}
      {overdue && ctx.perms.has("live.view") && !r.acknowledged && <button className="b b-gold b-sm" onClick={() => setDlg("ack")}>✓ {t("Quittieren")}</button>}
      {r.acknowledged && <span className="tag tag-blue" title={r.acknowledged.comment ?? ""}>✓ {r.acknowledged.admin_name} {fT(r.acknowledged.created_at)}</span>}
      {ctx.perms.has("live.view") && <button className="b b-ghost b-sm" onClick={() => setDlg("comment")}>💬{compact ? "" : " " + t("Kommentar / Übergabe")}</button>}
      {ctx.perms.has("shifts.edit") && r.shift_id && !r.ended_at && <button className="b b-ghost b-sm b-dangerish" onClick={() => setDlg("close")}>■ {compact ? "" : t("Schicht beenden")}</button>}
      {dlg === "ack" && <ReasonModal title="Überfälligkeit quittieren" label="Kommentar (z. B. „telefonisch erreicht“)" min={0} okLabel="Quittieren" onClose={() => setDlg(null)}
        text={<p className="muted">{t("Quittieren")}: {r.employee} · {r.object}. Die Frist bleibt bestehen – nur der Mitarbeiter kann sie durch eine Meldung zurücksetzen.</p>}
        onOk={(c) => act(ctx, () => api("POST", `/api/admin/shifts/${r.shift_id}/ack`, { comment: c }), "Quittiert.").then((x) => { reload(); return x; })} />}
      {dlg === "close" && <ReasonModal title="Schicht beenden" danger okLabel="Schicht beenden" onClose={() => setDlg(null)}
        text={<p className="muted">{r.employee} · {r.object}. Wird als <b>unberechtigtes Schichtende</b> erfasst (Verstoß) und im Admin-Journal protokolliert.</p>}
        onOk={(c) => act(ctx, () => api("POST", `/api/admin/shifts/${r.shift_id}/close`, { reason: c }), "Schicht beendet.").then((x) => { reload(); return x; })} />}
      {dlg === "comment" && <CommentModal r={r} ctx={ctx} onClose={() => { setDlg(null); reload(); }} />}
    </div>
  );
}

function CommentModal({ r, ctx, onClose }: { r: any; ctx: Ctx; onClose: () => void }) {
  const [body, setBody] = useState(""); const [to, setTo] = useState("");
  const d = useData<any>("/api/admin/dispatchers");
  return (
    <Modal title="Kommentar / Übergabe" onClose={onClose} actions={<>
      <button className="b b-ghost" onClick={onClose}>{t("Abbrechen")}</button>
      <button className="b b-gold" disabled={body.trim().length < 2} onClick={async () => { const x = await act(ctx, () => api("POST", `/api/admin/employees/${r.user_id}/comments`, { body, shift_id: r.shift_id, handed_to: to ? +to : undefined }), "Gespeichert."); if (x) onClose(); }}>{t("Speichern")}</button>
    </>}>
      <p className="muted">{r.employee} · {r.object ?? ""}</p>
      <F label="Kommentar"><textarea className="in" rows={3} value={body} onChange={(e) => setBody(e.target.value)} autoFocus /></F>
      <F label="Übergeben an"><select className="in" value={to} onChange={(e) => setTo(e.target.value)}><option value="">—</option>{d.data?.dispatchers.filter((x: any) => x.id !== ctx.me.id).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></F>
    </Modal>
  );
}

export function Dashboard({ ctx }: { ctx: Ctx }) {
  useLang();
  const tick = useLiveTick();
  const { data, err } = useData<any>("/api/admin/dashboard", [tick]);
  const now = useNow();
  if (!data) return <Page title="Dashboard"><Err e={err} />{!err && <Loading />}</Page>;
  const c = data.cards;
  const go = (f: string) => () => ctx.nav("/ls/live?f=" + f);
  const tickOk = data.last_tick_at && now - data.last_tick_at < 3 * 60_000;
  return (
    <Page title="Dashboard" sub={<>{fDTs(data.server_time)}{!tickOk && <span className="tag tag-amber" style={{ marginLeft: 8 }}>{t("Cron-Prüfung")}: {t("läuft nicht")}</span>}</>}>
      <div className="kpis">
        <Kpi label="Mitarbeiter gesamt" value={c.total_employees} onClick={ctx.perms.has("employees.view") ? () => ctx.nav("/ls/employees") : undefined} sub={c.pending_approval ? `${c.pending_approval} ${t("Warten auf Freigabe")}` : undefined} />
        <Kpi label="Aktive Schichten" value={c.active_shifts} onClick={go("on_shift")} />
        <Kpi label="Aktive Objekte" value={`${c.active_objects}/${c.total_objects}`} onClick={ctx.perms.has("objects.view") ? () => ctx.nav("/ls/objects") : undefined} />
        <Kpi label="Bestätigt (SAFE)" value={c.confirmed} tone="green" onClick={go("confirmed")} />
        <Kpi label="Bald fällig (PENDING)" value={c.pending} tone="amber" onClick={go("pending")} />
        <Kpi label="Überfällig (OVERDUE)" value={c.overdue} tone={c.overdue ? "red" : undefined} onClick={go("overdue")} />
        <Kpi label="Kritisch (CRITICAL)" value={c.critical} tone={c.critical ? "crit" : undefined} onClick={go("critical")} />
        <Kpi label="Verstöße heute" value={c.violations_today} onClick={ctx.perms.has("violations.view") ? () => ctx.nav("/ls/violations") : undefined} sub={`${c.completed_today} ${t("Beendet heute")}`} />
      </div>
      <div className="g2">
        <Panel title="Kritische Ereignisse" tone={data.critical_events.length ? "red" : undefined}>
          {data.critical_events.length ? (
            <ul className="crit-list">
              {data.critical_events.map((r: any) => {
                const s = liveStatusAt(r, now);
                return (
                  <li key={r.shift_id} className={`crit-${s.toLowerCase()}`}>
                    <div className="crit-main" onClick={() => ctx.perms.has("employees.view") && ctx.nav(`/ls/employees/${r.user_id}`)}>
                      <LiveBadge s={s} /><b>{r.employee}</b><span className="muted">{r.object}</span>
                      <span className="mono txt-red">{t("seit")} {clock(now - r.next_due_at)}</span>
                    </div>
                    <LiveActions r={{ ...r, status: s }} ctx={ctx} reload={() => {}} compact />
                  </li>
                );
              })}
            </ul>
          ) : <Empty text="Keine kritischen Ereignisse." />}
        </Panel>
        <Panel title="Letzte Verstöße" actions={ctx.perms.has("violations.view") && <button className="b b-ghost b-sm" onClick={() => ctx.nav("/ls/violations")}>→</button>}>
          <Table rows={data.recent_violations} onRow={ctx.perms.has("violations.view") ? (v: any) => ctx.nav(`/ls/violations/${v.id}`) : undefined} cols={[
            { h: "Zeit", c: (v: any) => fDTs(v.occurred_at), cls: "nowrap" },
            { h: "Mitarbeiter", c: (v: any) => v.employee_name },
            { h: "Typ", c: (v: any) => t(V_TYPE[v.type]) },
            { h: "Status", c: (v: any) => <Tag v={v.status} map={V_STATUS} /> },
          ]} />
        </Panel>
      </div>
      <Panel title="Live-Monitoring" actions={<button className="b b-ghost b-sm" onClick={() => ctx.nav("/ls/live")}>→</button>}>
        <LiveTable rows={data.live} ctx={ctx} reload={() => {}} now={now} />
      </Panel>
    </Page>
  );
}

function LiveTable({ rows, ctx, reload, now }: { rows: any[]; ctx: Ctx; reload: () => void; now: number }) {
  return (
    <Table rows={rows} rowCls={(r: any) => "row-" + liveStatusAt(r, now).toLowerCase()}
      onRow={ctx.perms.has("employees.view") ? (r: any) => ctx.nav(`/ls/employees/${r.user_id}`) : undefined}
      empty="Niemand im Dienst."
      cols={[
        { h: "Status", c: (r: any) => <LiveBadge s={r.shift_id ? liveStatusAt(r, now) : "OFFLINE"} /> },
        { h: "Mitarbeiter", c: (r: any) => <><b>{r.employee}</b><div className="muted small">{r.employee_no}</div></> },
        { h: "Objekt", c: (r: any) => r.object ?? "–" },
        { h: "Beginn", c: (r: any) => fT(r.started_at), cls: "nowrap" },
        { h: "Letzte Meldung", c: (r: any) => fT(r.last_checkin_at), cls: "nowrap" },
        { h: "Nächste Frist", c: (r: any) => <LiveRowTime r={r} now={now} />, cls: "nowrap" },
        { h: "Verstöße", c: (r: any) => r.violations ? <span className="tag tag-red">{r.violations}</span> : <span className="muted">0</span> },
        { h: "", c: (r: any) => r.shift_id ? <LiveActions r={{ ...r, status: liveStatusAt(r, now) }} ctx={ctx} reload={reload} compact /> : null },
      ]} />
  );
}

const FILTERS: [string, string][] = [["on_shift", "Im Dienst"], ["confirmed", "Bestätigt"], ["pending", "Bald fällig"], ["overdue", "Überfällig"], ["critical", "Kritisch"], ["completed", "Beendet heute"], ["all", "Alle Mitarbeiter"]];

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
    <Page title="Live-Monitoring" sub={data ? fDTs(data.server_time) : undefined}>
      <div className="toolbar">
        <div className="sg">{FILTERS.map(([k, l]) => <button key={k} className={f === k ? "on" : ""} onClick={() => setF(k)}>{t(l)}{cnt[k] !== undefined && <b className="cnt">{cnt[k]}</b>}</button>)}</div>
        <input className="in in-sm" placeholder={t("Suchen…")} value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="in in-sm" value={site} onChange={(e) => setSite(e.target.value)}><option value="">{t("Objekte")}: {t("Alle")}</option>{sites.data?.sites.map((s: any) => <option key={s.id} value={s.id}>{s.name || s.code}</option>)}</select>
      </div>
      <Err e={err} />
      <Panel>{data ? <LiveTable rows={rows} ctx={ctx} reload={reload} now={now} /> : <Loading />}</Panel>
    </Page>
  );
}
