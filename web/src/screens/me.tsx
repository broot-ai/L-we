// Mitarbeiter: eigene Statistik, eigene Verstöße, Benachrichtigungen, Warten auf Freigabe.
import { useEffect, useState } from "react";
import { api } from "../api";
import { ErrorText, TopBar, usePoll } from "../ui";
import { fDateTime, fDuration } from "../format";
import type { Nav } from "../main";

const V_TYPE: Record<string, string> = { missed_checkin: "Kontrollmeldung verpasst", late_checkin: "Verspätete Meldung", unauthorized_end: "Schicht ohne Abmeldung beendet", invalid_shift: "Ungültige Schicht", manual: "Von der Leitstelle erfasst" };
const V_STATUS: Record<string, string> = { new: "Neu", under_review: "In Prüfung", confirmed: "Bestätigt", disputed: "Angefochten", resolved: "Erledigt" };

export function MyStats({ nav }: { nav: Nav }) {
  const [d, setD] = useState<any>(null); const [err, setErr] = useState<string | null>(null);
  const [range, setRange] = useState<"week" | "month" | "all">("month");
  useEffect(() => { api("GET", "/api/me/overview").then(setD).catch((e) => setErr(e.message)); }, []);
  const s = d?.stats[range];
  return (
    <div className="screen">
      <TopBar title="Meine Statistik" onBack={() => nav("/")} />
      <main className="content">
        <ErrorText error={err} />
        {d && <>
          <div className="segmented" role="radiogroup">
            {([["week", "7 Tage"], ["month", "30 Tage"], ["all", "Gesamt"]] as const).map(([k, l]) => <button key={k} role="radio" aria-checked={range === k} className={range === k ? "seg seg-on" : "seg"} onClick={() => setRange(k)}>{l}</button>)}
          </div>
          <div className="me-stats">
            <div><b>{s.total_shifts}</b><span>Schichten</span></div>
            <div><b>{fDuration(s.total_ms)}</b><span>Stunden</span></div>
            <div><b>{s.confirmations}</b><span>Bestätigungen</span></div>
            <div className="ok"><b>{s.punctuality == null ? "–" : String(s.punctuality).replace(".", ",") + " %"}</b><span>Pünktlich</span></div>
            <div className={s.violations ? "bad" : ""}><b>{s.violations}</b><span>Verstöße</span></div>
            <div><b>{s.objects_worked}</b><span>Objekte</span></div>
          </div>
          <section className="card">
            <h2 className="label">Meine Objekte</h2>
            {d.sites.length ? <div className="chip-list">{d.sites.map((x: any) => <span key={x.id} className="chip-s">{x.label}</span>)}</div> : <p className="muted">Noch kein Objekt zugewiesen.</p>}
          </section>
          <section className="card">
            <h2 className="label">Meine Verstöße</h2>
            {!d.violations.length && <p className="muted">Keine Verstöße. 👍</p>}
            {d.violations.map((v: any) => (
              <div key={v.id} className="v-row">
                <div><b>{V_TYPE[v.type] ?? v.type}</b><div className="muted small">{fDateTime(v.occurred_at)} · {v.object_label ?? ""}{v.overdue_ms ? ` · ${Math.round(v.overdue_ms / 60000)} min` : ""}</div></div>
                <span className="pill pill-grey">{V_STATUS[v.status] ?? v.status}</span>
              </div>
            ))}
          </section>
        </>}
      </main>
    </div>
  );
}

export function MyInbox({ nav }: { nav: Nav }) {
  const [d, setD] = useState<any>(null);
  const load = () => api("GET", "/api/inbox?limit=100").then(setD).catch(() => {});
  usePoll(load, 30_000);
  return (
    <div className="screen">
      <TopBar title="Benachrichtigungen" onBack={() => nav("/")} right={d?.unread ? <button className="btn btn-sm btn-secondary" onClick={() => api("POST", "/api/inbox/read", { all: true }).then(load)}>Alle gelesen</button> : undefined} />
      <main className="content">
        {d && !d.rows.length && <p className="muted">Keine Benachrichtigungen.</p>}
        {d?.rows.map((n: any) => (
          <article key={n.id} className={`card ib-card ib-${n.priority} ${n.read_at ? "" : "ib-unread"}`} onClick={() => !n.read_at && api("POST", "/api/inbox/read", { ids: [n.id] }).then(load)}>
            <strong>{n.title}</strong>{n.body && <p>{n.body}</p>}<span className="muted small">{fDateTime(n.created_at)}</span>
          </article>
        ))}
      </main>
    </div>
  );
}

export function Pending({ me, onLogout, onRefresh }: { me: any; onLogout: () => void; onRefresh: () => void }) {
  return (
    <div className="screen center">
      <div className="card narrow pending-card">
        <div className="pending-ic" aria-hidden>⏳</div>
        <h2>Registrierung eingegangen</h2>
        <p>Hallo {me.first_name}, Ihr Konto <b>{me.employee_no}</b> wartet auf Freigabe durch die Leitstelle.</p>
        <p className="muted small">Sobald die Freigabe erfolgt ist, können Sie Dienste anmelden. Bei Fragen wenden Sie sich bitte an Ihre Leitstelle.</p>
        <button className="btn btn-primary" onClick={onRefresh}>Status prüfen</button>
        <button className="btn btn-secondary" onClick={onLogout}>Abmelden</button>
      </div>
    </div>
  );
}
