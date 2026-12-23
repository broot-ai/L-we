// Mitarbeiter: eigene Statistik, eigene Verstöße, Benachrichtigungen, Warten auf Freigabe.
import { useEffect, useState } from "react";
import { api } from "../api";
import { ErrorText, TopBar, usePoll, Empty, SkeletonList, LangSwitch } from "../ui";
import { fDateTime, fDuration } from "../format";
import { t, tr, useLang } from "../i18n";
import { Icon } from "../icons";
import type { Nav } from "../main";

const V_TYPE: Record<string, string> = { missed_checkin: "Kontrollmeldung verpasst", late_checkin: "Verspätete Meldung", unauthorized_end: "Schicht ohne Abmeldung beendet", invalid_shift: "Ungültige Schicht", manual: "Von der Leitstelle erfasst" };
const V_STATUS: Record<string, string> = { new: "Neu", under_review: "In Prüfung", confirmed: "Bestätigt", disputed: "Angefochten", resolved: "Erledigt" };

export function MyStats({ nav }: { nav: Nav }) {
  useLang();
  const [d, setD] = useState<any>(null); const [err, setErr] = useState<string | null>(null);
  const [range, setRange] = useState<"week" | "month" | "all">("month");
  useEffect(() => { api("GET", "/api/me/overview").then(setD).catch((e) => setErr(e.message)); }, []);
  const s = d?.stats[range];
  const pct = s?.punctuality;
  return (
    <div className="screen">
      <TopBar title={t("Meine Statistik")} onBack={() => nav("/")} />
      <main className="content">
        <ErrorText error={err} />
        {!d && !err && <SkeletonList rows={3} />}
        {d && <>
          <div className="seg seg-fill" role="radiogroup">
            {([["week", "7 Tage"], ["month", "30 Tage"], ["all", "Gesamt"]] as const).map(([k, l]) => <button key={k} role="radio" aria-checked={range === k} className={range === k ? "on" : ""} onClick={() => setRange(k)}>{t(l)}</button>)}
          </div>
          <section className="card score">
            <div className="score-ring" style={{ ["--p" as any]: `${pct ?? 0}%` }}><span>{pct == null ? "–" : `${Math.round(pct)}%`}</span></div>
            <div><span className="label">{t("Pünktlichkeit")}</span><b>{pct == null ? t("Noch keine Meldungen") : pct >= 95 ? t("Ausgezeichnet") : pct >= 80 ? t("Gut") : t("Ausbaufähig")}</b><small>{t("Anteil der Meldungen vor Fristende")}</small></div>
          </section>
          <div className="mini-stats">
            <div><Icon n="shifts" s={18} /><b>{s.total_shifts}</b><span>{t("Schichten")}</span></div>
            <div><Icon n="clock" s={18} /><b>{fDuration(s.total_ms)}</b><span>{t("Stunden")}</span></div>
            <div><Icon n="checkCircle" s={18} /><b>{s.confirmations}</b><span>{t("Bestätigungen")}</span></div>
            <div className={s.violations ? "bad" : ""}><Icon n="violation" s={18} /><b>{s.violations}</b><span>{t("Verstöße")}</span></div>
          </div>
          <section className="card">
            <h2 className="label">{t("Meine Objekte")}</h2>
            {d.sites.length ? <div className="chips">{d.sites.map((x: any) => <span key={x.id} className="chip on"><Icon n="mapPin" s={13} />{x.name || tr(x.label)}</span>)}</div> : <p className="hint">{t("Noch kein Objekt zugewiesen.")}</p>}
          </section>
          <section className="card">
            <h2 className="label">{t("Meine Verstöße")}</h2>
            {!d.violations.length && <Empty icon="award" title={t("Keine Verstöße.")} text={t("Weiter so!")} />}
            {d.violations.map((v: any) => (
              <div key={v.id} className="v-row">
                <span className="row-ic row-ic-danger"><Icon n="violation" s={16} /></span>
                <div><b>{t(V_TYPE[v.type] ?? v.type)}</b><small>{fDateTime(v.occurred_at)} · {tr(v.object_label ?? "")}{v.overdue_ms ? ` · ${Math.round(v.overdue_ms / 60000)} min` : ""}</small></div>
                <span className="badge badge-muted">{t(V_STATUS[v.status] ?? v.status)}</span>
              </div>
            ))}
          </section>
        </>}
      </main>
    </div>
  );
}

export function MyInbox({ nav }: { nav: Nav }) {
  useLang();
  const [d, setD] = useState<any>(null); const [err, setErr] = useState<string | null>(null);
  const load = () => api("GET", "/api/inbox?limit=100").then((r) => { setD(r); setErr(null); }).catch((e) => setErr(e.message));
  const markRead = (body: unknown) => api("POST", "/api/inbox/read", body).then(load).catch((e) => setErr(e.message));
  usePoll(load, 30_000);
  return (
    <div className="screen">
      <TopBar title={t("Benachrichtigungen")} onBack={() => nav("/")} right={d?.unread ? <button className="btn btn-ghost btn-sm" onClick={() => markRead({ all: true })}><Icon n="checkCircle" s={15} />{t("Alle gelesen")}</button> : undefined} />
      <main className="content">
        {err && <ErrorText error={err} />}
        {!d && !err && <SkeletonList />}
        {d && !d.rows.length && <Empty icon="inbox" title={t("Keine Benachrichtigungen.")} />}
        {d?.rows.map((n: any) => (
          <article key={n.id} className={`notice notice-${n.priority} ${n.read_at ? "" : "unread"}`} onClick={() => !n.read_at && markRead({ ids: [n.id] })}>
            <span className="notice-ic"><Icon n={n.priority === "critical" ? "siren" : n.priority === "warning" ? "violation" : "info"} s={18} /></span>
            <div><b>{tr(n.title)}</b>{n.body && <p>{tr(n.body)}</p>}<small>{fDateTime(n.created_at)}</small></div>
          </article>
        ))}
      </main>
    </div>
  );
}

export function Pending({ me, onLogout, onRefresh }: { me: any; onLogout: () => void; onRefresh: () => void }) {
  useLang();
  return (
    <div className="auth auth-single">
      <main className="auth-main">
        <div className="auth-top"><LangSwitch /></div>
        <div className="auth-card auth-card-c">
          <div className="pending-ic"><Icon n="hourglass" s={34} /></div>
          <h1>{t("Registrierung eingegangen")}</h1>
          <p>{t("Hallo {name}, Ihr Konto {no} wartet auf Freigabe durch die Leitstelle.", { name: me.first_name, no: me.employee_no })}</p>
          <ol className="progress-steps">
            <li className="done"><Icon n="check" s={14} />{t("Konto erstellt")}</li>
            <li className="cur"><span className="spin spin-sm" />{t("Prüfung durch die Leitstelle")}</li>
            <li><Icon n="shield" s={14} />{t("Dienst anmelden")}</li>
          </ol>
          <p className="hint">{t("Sobald die Freigabe erfolgt ist, können Sie Dienste anmelden. Bei Fragen wenden Sie sich bitte an Ihre Leitstelle.")}</p>
          <button className="btn btn-primary btn-lg btn-block" onClick={onRefresh}><Icon n="refresh" s={18} />{t("Status prüfen")}</button>
          <button className="btn btn-ghost btn-block" onClick={onLogout}><Icon n="logout" s={16} />{t("Abmelden")}</button>
        </div>
      </main>
    </div>
  );
}
