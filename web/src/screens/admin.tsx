import { useEffect, useRef, useState } from "react";
import { api, OfflineErr } from "../api";
import { fTime, fTimeS, fDateTime, hhmmss, fDuration, fLate, shiftTypeLabel, berlinIsoDate } from "../format";
import { Dialog, ErrorText, StatusPill, useServerNow, usePoll, beep, DateSelect } from "../ui";
import { IncidentView, NotificationsScreen } from "./guard";
import { siteLabel, groupSites, siteGroupTitle } from "../../../server/lib/sites";
import { BRAND, LOGO_WHITE_URL, BRAND_FULL } from "../brand";
import type { Nav, Cfg } from "../main";

const TABS = [
  ["/leitstelle", "Übersicht"], ["/leitstelle/meldungen", "Meldungen"], ["/leitstelle/journal", "Journal"],
  ["/leitstelle/konten", "Konten"], ["/leitstelle/objekte", "Objekte"], ["/leitstelle/einstellungen", "Einstellungen"],
] as const;

export function AdminShell({ path, nav, cfg, onLogout, user }: { path: string; nav: Nav; cfg: Cfg; onLogout: () => void; user: any }) {
  const m = path.match(/^\/leitstelle\/meldungen\/(\d+)$/);
  if (m) return <IncidentView id={+m[1]} back={() => nav("/leitstelle/meldungen")} admin />;
  if (path === "/leitstelle/push") return <NotificationsScreen back={() => nav("/leitstelle/einstellungen")} cfg={cfg} />;
  return (
    <div className="screen admin">
      <header className="admin-top">
        <div className="admin-brand"><img className="admin-logo" src={LOGO_WHITE_URL} alt={BRAND_FULL} /><span className="admin-sep" aria-hidden>|</span><span>Leitstelle</span></div>
        <nav className="tabs" aria-label="Bereiche">
          {TABS.map(([p, l]) => <button key={p} className={path === p ? "tab tab-on" : "tab"} onClick={() => nav(p)}>{l}</button>)}
        </nav>
        <div className="admin-user"><span className="muted small">{user.display_name}</span><button className="btn btn-secondary btn-sm" onClick={onLogout}>Ausloggen</button></div>
      </header>
      <main className="admin-main">
        {path === "/leitstelle" && <Overview />}
        {path === "/leitstelle/meldungen" && <Incidents nav={nav} />}
        {path === "/leitstelle/journal" && <Journal />}
        {path === "/leitstelle/konten" && <Accounts me={user} />}
        {path === "/leitstelle/objekte" && <Sites />}
        {path === "/leitstelle/einstellungen" && <Settings nav={nav} />}
      </main>
    </div>
  );
}

function useSites() {
  const [sites, setSites] = useState<any[]>([]);
  useEffect(() => { api("GET", "/api/admin/sites").then((r) => setSites(r.sites)).catch(() => {}); }, []);
  return sites;
}

// ───────────────────────── Live-Übersicht ─────────────────────────

function Overview() {
  const sites = useSites();
  const [f, setF] = useState({ site_id: "", status: "", date: "", shift_type: "" });
  const [data, setData] = useState<any>(null);
  const [lastOk, setLastOk] = useState<number | null>(null);
  const [connErr, setConnErr] = useState<string | null>(null);
  const [detail, setDetail] = useState<number | null>(null);
  const [ack, setAck] = useState<any>(null);
  const [close, setClose] = useState<any>(null);
  const [del, setDel] = useState<any>(null);
  const now = useServerNow(1000);
  const lastOverdue = useRef(0);

  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString();
  const load = async () => {
    try {
      const r = await api("GET", `/api/admin/overview${qs ? "?" + qs : ""}`);
      setData(r); setLastOk(Date.now()); setConnErr(null);
      if (r.counts.overdue > lastOverdue.current) beep();               // akustischer Hinweis bei neuer Überfälligkeit
      lastOverdue.current = r.counts.overdue;
      document.title = r.counts.overdue ? `(${r.counts.overdue}) Überfällig · ${BRAND}` : `${BRAND} · Leitstelle`;
    } catch (e) {
      setConnErr(e instanceof OfflineErr ? "Verbindung zum Server verloren." : (e as Error).message);
    }
  };
  usePoll(load, 5000, [qs]);
  const stale = !lastOk || Date.now() - lastOk > 20_000;

  // Zeiten lokal mit Serverzeit nachführen (zwischen den Abrufen)
  const rows = (data?.rows ?? []).map((r: any) => {
    if (r.kind !== "shift") return r;
    const over = now >= r.next_due_at;
    return { ...r, status: over ? "Überfällig" : "Im Dienst", overdue_ms: over ? now - r.next_due_at : 0 };
  });

  return (
    <>
      {(connErr || (lastOk && stale)) && <div className="banner banner-red" role="alert"><strong>⚠ {connErr ?? "Keine aktuellen Daten."}</strong> Angezeigte Werte können veraltet sein.</div>}
      <div className="kpis">
        <div className="kpi kpi-red"><span>{data?.counts.overdue ?? "–"}</span>Überfällig</div>
        <div className="kpi kpi-green"><span>{data?.counts.active ?? "–"}</span>Im Dienst</div>
        <div className="kpi"><span>{data?.counts.empty ?? "–"}</span>Nicht besetzt</div>
        <div className="kpi kpi-plain"><span className="small">Aktualisiert</span>{lastOk ? fTimeS(lastOk) : "–"}</div>
      </div>
      <div className="filters">
        <select className="input" value={f.site_id} onChange={(e) => setF({ ...f, site_id: e.target.value })} aria-label="Objekt">
          <option value="">Alle Objekte</option>{sites.map((s) => <option key={s.id} value={s.id}>{siteLabel(s.code)}</option>)}
        </select>
        <select className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} aria-label="Status">
          <option value="">Alle Status</option><option>Überfällig</option><option>Im Dienst</option><option>Nicht besetzt</option>
        </select>
        <select className="input" value={f.shift_type} onChange={(e) => setF({ ...f, shift_type: e.target.value })} aria-label="Schichttyp">
          <option value="">Tag & Nacht</option><option value="day">Tagschicht</option><option value="night">Nachtschicht</option>
        </select>
        <DateSelect value={f.date} onChange={(v) => setF({ ...f, date: v })} allLabel="Alle Tage" label="Beginn am" />
      </div>
      <table className="table overview">
        <thead><tr><th>Status</th><th>Objekt</th><th>Mitarbeiter</th><th>Schicht</th><th>Beginn</th><th>Letzte Meldung</th><th>Nächste Frist</th><th>Überfällig</th><th></th></tr></thead>
        <tbody>
          {rows.map((r: any, i: number) => {
            const prev = rows[i - 1];
            const grp = r.kind === "empty" ? siteGroupTitle(r.site_code) : null;
            const head = r.kind === "empty" && (!prev || prev.kind !== "empty" || siteGroupTitle(prev.site_code) !== grp)
              ? <tr key={"g" + r.site_id} className="group-row"><td colSpan={9}>{grp} · nicht besetzt</td></tr> : null;
            if (r.kind === "empty") return [head,
              <tr key={"e" + r.site_id} className="row-empty">
                <td data-l="Status"><StatusPill status="Nicht besetzt" /></td><td data-l="Objekt" className="cell-obj"><strong>{siteLabel(r.site_code)}</strong></td>
                <td className="muted hide-sm">–</td><td className="hide-sm" /><td className="hide-sm" /><td className="hide-sm" /><td className="hide-sm" /><td className="hide-sm" /><td className="hide-sm" />
              </tr>];
            return (
            <tr key={r.id} className={r.status === "Überfällig" ? "row-over" : ""} data-testid={`row-${r.site_code}-${r.username}`}>
              <td data-l="Status"><StatusPill status={r.status} />{r.acknowledged && <div className="ack small">✓ Zur Kenntnis {fTime(r.acknowledged.created_at)}</div>}</td>
              <td data-l="Objekt" className="cell-obj"><strong>{siteLabel(r.site_code)}</strong></td>
              <td data-l="Mitarbeiter"><div className="who">{r.user_name}</div>{r.worker_phone && <a className="tel" href={`tel:${r.worker_phone.replace(/[^\d+]/g, "")}`}>📞 {r.worker_phone}</a>}</td>
              <td data-l="Schicht">{shiftTypeLabel(r.shift_type)}</td>
              <td data-l="Beginn">{fDateTime(r.started_at)}</td>
              <td data-l="Letzte Meldung">{r.last_checkin_at ? fTime(r.last_checkin_at) : "–"}</td>
              <td data-l="Nächste Frist">{fTime(r.next_due_at)}</td>
              <td data-l="Überfällig" className={r.overdue_ms ? "txt-red strong" : "muted"}>{r.overdue_ms ? hhmmss(r.overdue_ms) : "–"}</td>
              <td className="cell-actions">
                <button className="btn btn-sm btn-secondary" onClick={() => setDetail(r.id)}>Verlauf</button>
                {r.status === "Überfällig" && !r.acknowledged && <button className="btn btn-sm btn-amber" onClick={() => setAck(r)}>Zur Kenntnis</button>}
                <button className="btn btn-sm btn-danger-outline" onClick={() => setClose(r)}>Schließen</button>
                <button className="btn btn-sm btn-danger" onClick={() => setDel(r)} aria-label={`Schicht ${siteLabel(r.site_code)} löschen`}>Löschen</button>
              </td>
            </tr>
            );
          })}
        </tbody>
      </table>
      {detail && <ShiftDetail id={detail} onClose={() => setDetail(null)} onDeleted={() => { setDetail(null); load(); }} />}
      {del && <DeleteDialog row={del} onDone={(ok) => { setDel(null); if (ok) load(); }} />}
      {ack && <AckDialog row={ack} onDone={() => { setAck(null); load(); }} />}
      {close && <CloseDialog row={close} onDone={() => { setClose(null); load(); }} />}
    </>
  );
}

function AckDialog({ row, onDone }: { row: any; onDone: () => void }) {
  const [c, setC] = useState(""); const [err, setErr] = useState<string | null>(null);
  const save = async () => { try { await api("POST", `/api/admin/shifts/${row.id}/ack`, { comment: c }); onDone(); } catch (e) { setErr((e as Error).message); } };
  return (
    <Dialog title={`Zur Kenntnis genommen · ${siteLabel(row.site_code)}`} onClose={onDone}
      actions={<><button className="btn btn-secondary" onClick={onDone}>Abbrechen</button><button className="btn btn-amber" onClick={save}>Speichern</button></>}>
      <p>{row.user_name} · Frist {fTime(row.next_due_at)} Uhr.</p>
      <p className="muted small">Das ist <strong>keine</strong> Meldung im Namen des Mitarbeiters. Der Timer läuft weiter, bis er sich selbst meldet.</p>
      <textarea className="input" rows={3} value={c} onChange={(e) => setC(e.target.value)} placeholder="Kommentar, z. B. „Telefonisch erreicht, Funkloch“" />
      <ErrorText error={err} />
    </Dialog>
  );
}

function CloseDialog({ row, onDone }: { row: any; onDone: () => void }) {
  const [reason, setReason] = useState(""); const [err, setErr] = useState<string | null>(null);
  const save = async () => { try { await api("POST", `/api/admin/shifts/${row.id}/close`, { reason }); onDone(); } catch (e) { setErr((e as Error).message); } };
  return (
    <Dialog title={`Schicht schließen · ${siteLabel(row.site_code)}`} tone="danger" onClose={onDone}
      actions={<><button className="btn btn-secondary" onClick={onDone}>Abbrechen</button><button className="btn btn-danger" disabled={reason.trim().length < 3} onClick={save}>Schicht schließen</button></>}>
      <p>{row.user_name}, Beginn {fDateTime(row.started_at)}.</p>
      <p className="muted small">Nur für vergessene Abmeldungen. Grund, Zeitpunkt und Ihr Name werden im Journal gespeichert; der bisherige Verlauf bleibt unverändert.</p>
      <label className="label" htmlFor="reason">Grund (Pflicht)</label>
      <textarea id="reason" className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
      <ErrorText error={err} />
    </Dialog>
  );
}

/** Schicht endgültig löschen – mit Sicherheitsabfrage. */
function DeleteDialog({ row, onDone }: { row: any; onDone: (deleted: boolean) => void }) {
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); try { await api("POST", `/api/admin/shifts/${row.id}/delete`); onDone(true); } catch (e) { setErr((e as Error).message); setBusy(false); } };
  return (
    <Dialog title={`Schicht löschen · ${siteLabel(row.site_code)}`} tone="danger" onClose={() => onDone(false)}
      actions={<><button className="btn btn-secondary" onClick={() => onDone(false)}>Abbrechen</button><button className="btn btn-danger" disabled={busy} onClick={go}>Endgültig löschen</button></>}>
      <p><strong>{row.user_name}</strong>, Beginn {fDateTime(row.started_at)}.</p>
      <p>Die Schicht und alle ihre Meldungen werden <strong>unwiderruflich gelöscht</strong>. Läuft sie noch, endet sie sofort – der Mitarbeiter sieht danach „Dienst anmelden“.</p>
      <p className="muted small">Vorkommnisse aus dieser Schicht bleiben erhalten.</p>
      <ErrorText error={err} />
    </Dialog>
  );
}

function ShiftDetail({ id, onClose, onDeleted }: { id: number; onClose: () => void; onDeleted?: () => void }) {
  const [s, setS] = useState<any>(null);
  const [del, setDel] = useState(false);
  useEffect(() => { api("GET", `/api/shifts/${id}`).then((r) => setS(r.shift)); }, [id]);
  return (
    <Dialog title={s ? `${siteLabel(s.site_code)} · ${s.user_name}` : "Lade…"} onClose={onClose} actions={<>{s && onDeleted && <button className="btn btn-danger-outline" onClick={() => setDel(true)}>Schicht löschen</button>}<button className="btn btn-secondary" onClick={onClose}>Schließen</button></>}>
      {del && s && <DeleteDialog row={s} onDone={(ok) => { setDel(false); if (ok) onDeleted?.(); }} />}
      {s && <>
        {s.worker_phone && <p>📞 <a className="tel" href={`tel:${s.worker_phone.replace(/[^\d+]/g, "")}`}>{s.worker_phone}</a></p>}
        <p>{shiftTypeLabel(s.shift_type)} · {fDateTime(s.started_at)} – {s.ended_at ? fDateTime(s.ended_at) : "läuft"} · {fDuration((s.ended_at ?? Date.now()) - s.started_at)}</p>
        {s.end_reason === "admin" && <p className="banner banner-amber">Von Leitstelle geschlossen ({s.closed_by_name}): {s.close_reason}</p>}
        <h3 className="label">Meldungen ({s.checkins.length})</h3>
        <ol className="checkin-list">
          {s.checkins.map((c: any, i: number) => <li key={i}><span>{fTime(c.checked_at)}</span><span className="muted small">Frist {fTime(c.due_at)}</span><span className={c.overdue_ms ? "txt-red" : "txt-green"}>{fLate(c.overdue_ms)}</span></li>)}
        </ol>
        {s.acknowledgements.length > 0 && <>
          <h3 className="label">Zur Kenntnis genommen</h3>
          {s.acknowledgements.map((a: any, i: number) => <p key={i} className="small">{fTime(a.created_at)} · {a.admin_name} · Frist {fTime(a.due_at)}{a.comment ? ` · „${a.comment}“` : ""}</p>)}
        </>}
      </>}
    </Dialog>
  );
}

// ───────────────────────── Meldungen ─────────────────────────

function Incidents({ nav }: { nav: Nav }) {
  const [status, setStatus] = useState("");
  const [list, setList] = useState<any[]>([]);
  usePoll(() => api("GET", `/api/incidents${status ? "?status=" + encodeURIComponent(status) : ""}`).then((r) => setList(r.incidents)).catch(() => {}), 15_000, [status]);
  return (
    <>
      <div className="filters">
        {["", "Neu", "In Bearbeitung", "Erledigt"].map((s) => <button key={s} className={status === s ? "tab tab-on" : "tab"} onClick={() => setStatus(s)}>{s || "Alle"}</button>)}
      </div>
      <table className="table">
        <thead><tr><th>Status</th><th>Eingang</th><th>Objekt</th><th>Kategorie</th><th>Dringlichkeit</th><th>Mitarbeiter</th><th>Foto</th></tr></thead>
        <tbody>
          {list.map((i) => (
            <tr key={i.id} className="clickable" onClick={() => nav(`/leitstelle/meldungen/${i.id}`)}>
              <td data-l="Status"><StatusPill status={i.status} /></td><td data-l="Eingang">{fDateTime(i.created_at)}</td><td data-l="Objekt"><strong>{siteLabel(i.site_code)}</strong></td>
              <td data-l="Kategorie">{i.category}</td><td data-l="Dringlichkeit" className={i.urgency === "hoch" ? "txt-red strong" : ""}>{i.urgency}</td><td data-l="Mitarbeiter">{i.user_name}</td><td data-l="Foto">{i.has_photo ? "📷" : ""}</td>
            </tr>
          ))}
          {!list.length && <tr><td colSpan={7} className="muted">Keine Meldungen.</td></tr>}
        </tbody>
      </table>
    </>
  );
}

// ───────────────────────── Journal ─────────────────────────

function Journal() {
  const sites = useSites();
  const today = berlinIsoDate(Date.now());
  const [f, setF] = useState({ site_id: "", date_from: today, date_to: today, shift_type: "", status: "" });
  const [rows, setRows] = useState<any[]>([]);
  const [detail, setDetail] = useState<number | null>(null);
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString();
  const [reload, setReload] = useState(0);
  useEffect(() => { api("GET", `/api/admin/journal?${qs}`).then((r) => setRows(r.shifts)).catch(() => {}); }, [qs, reload]);
  return (
    <>
      <>
        <div className="filters">
          <select className="input" value={f.site_id} onChange={(e) => setF({ ...f, site_id: e.target.value })} aria-label="Objekt"><option value="">Alle Objekte</option>{sites.map((s) => <option key={s.id} value={s.id}>{siteLabel(s.code)}</option>)}</select>
          <label className="filter-l">von <DateSelect value={f.date_from} onChange={(v) => setF({ ...f, date_from: v })} allLabel="Beliebig" label="von" /></label>
          <label className="filter-l">bis <DateSelect value={f.date_to} onChange={(v) => setF({ ...f, date_to: v })} allLabel="Beliebig" label="bis" /></label>
          <select className="input" value={f.shift_type} onChange={(e) => setF({ ...f, shift_type: e.target.value })} aria-label="Schichttyp"><option value="">Tag & Nacht</option><option value="day">Tagschicht</option><option value="night">Nachtschicht</option></select>
          <select className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} aria-label="Status"><option value="">Alle</option><option>Im Dienst</option><option>Überfällig</option><option>Beendet</option></select>
          {(window as any).__PROSAFE_DEMO__
            ? <span className="muted small">CSV-Export im echten Betrieb</span>
            : <a className="btn btn-primary btn-sm" href={`/api/admin/journal.csv?${qs}`} download>CSV exportieren</a>}
        </div>
        <table className="table">
          <thead><tr><th>Objekt</th><th>Mitarbeiter</th><th>Schicht</th><th>Beginn</th><th>Ende</th><th>Dauer</th><th>Meldungen</th><th>verspätet</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id} className="clickable" onClick={() => setDetail(s.id)}>
                <td data-l="Objekt"><strong>{siteLabel(s.site_code)}</strong></td><td data-l="Mitarbeiter">{s.user_name}{s.worker_phone ? <div className="muted small">{s.worker_phone}</div> : null}</td><td data-l="Schicht">{shiftTypeLabel(s.shift_type)}</td>
                <td data-l="Beginn">{fDateTime(s.started_at)}</td><td data-l="Ende">{s.ended_at ? fDateTime(s.ended_at) : "–"}</td>
                <td data-l="Dauer">{fDuration((s.ended_at ?? Date.now()) - s.started_at)}</td><td data-l="Meldungen">{s.checkin_count}</td>
                <td data-l="verspätet" className={s.late_count ? "txt-red" : ""}>{s.late_count}{s.max_overdue_ms ? ` (max ${fLate(s.max_overdue_ms)})` : ""}</td>
                <td data-l="Status">{s.ended_at ? <span className="pill pill-grey">Beendet{s.end_reason === "admin" ? " · Leitstelle" : ""}</span> : <StatusPill status={s.status} />}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={9} className="muted">Keine Schichten im Zeitraum.</td></tr>}
          </tbody>
        </table>
      </>
      {detail && <ShiftDetail id={detail} onClose={() => setDetail(null)} onDeleted={() => { setDetail(null); setReload((x) => x + 1); }} />}
    </>
  );
}

// ───────────────────────── Konten ─────────────────────────

function Accounts({ me }: { me: any }) {
  const [users, setUsers] = useState<any[]>([]);
  const [form, setForm] = useState({ username: "", display_name: "", role: "guard", password: "" });
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [reset, setReset] = useState<any>(null);
  const load = () => api("GET", "/api/admin/users").then((r) => setUsers(r.users));
  useEffect(() => { load(); }, []);
  const create = async () => {
    setErr(null); setInfo(null);
    try { await api("POST", "/api/admin/users", form); setInfo(`Konto „${form.username}“ angelegt. Passwort persönlich übergeben; beim ersten Login muss es geändert werden.`); setForm({ username: "", display_name: "", role: "guard", password: "" }); load(); }
    catch (e) { setErr((e as Error).message); }
  };
  const upd = async (id: number, body: any) => { setErr(null); try { await api("POST", `/api/admin/users/${id}`, body); load(); } catch (e) { setErr((e as Error).message); } };
  return (
    <>
      <section className="card">
        <h2 className="label">Neues Konto</h2>
        <div className="form-grid">
          <input className="input" placeholder="Benutzername (z. B. m.mustermann)" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} autoComplete="off" />
          <input className="input" placeholder="Anzeigename" value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />
          <select className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}><option value="guard">Mitarbeiter</option><option value="admin">Leitstelle (Admin)</option></select>
          <input className="input" type="text" placeholder="Startpasswort (min. 10 Zeichen)" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" />
          <button className="btn btn-primary" onClick={create}>Anlegen</button>
        </div>
        <ErrorText error={err} />{info && <p className="banner banner-green">{info}</p>}
      </section>
      <table className="table">
        <thead><tr><th>Name</th><th>Benutzer</th><th>Rolle</th><th>Status</th><th>Offener Dienst</th><th></th></tr></thead>
        <tbody>{users.map((u) => (
          <tr key={u.id} className={u.active ? "" : "row-inactive"}>
            <td data-l="Name">{u.display_name}</td><td data-l="Benutzer" className="mono">{u.username}</td>
            <td data-l="Rolle">{u.role === "admin" ? "Leitstelle" : "Mitarbeiter"}</td>
            <td data-l="Status">{u.active ? (u.must_change_pw ? "aktiv · Passwort ändern" : "aktiv") : "deaktiviert"}</td>
            <td data-l="Offener Dienst">{u.open_shifts ? "ja" : "–"}</td>
            <td className="cell-actions">
              {u.id !== me.id && <button className="btn btn-sm btn-secondary" onClick={() => upd(u.id, { active: !u.active })}>{u.active ? "Deaktivieren" : "Aktivieren"}</button>}
              <button className="btn btn-sm btn-secondary" onClick={() => setReset(u)}>Passwort zurücksetzen</button>
            </td>
          </tr>
        ))}</tbody>
      </table>
      {reset && <ResetPw user={reset} onDone={() => { setReset(null); load(); }} />}
    </>
  );
}

function ResetPw({ user, onDone }: { user: any; onDone: () => void }) {
  const [pw, setPw] = useState(""); const [err, setErr] = useState<string | null>(null);
  const save = async () => { try { await api("POST", `/api/admin/users/${user.id}`, { password: pw }); onDone(); } catch (e) { setErr((e as Error).message); } };
  return (
    <Dialog title={`Passwort zurücksetzen · ${user.username}`} onClose={onDone} actions={<><button className="btn btn-secondary" onClick={onDone}>Abbrechen</button><button className="btn btn-primary" disabled={pw.length < 10} onClick={save}>Speichern</button></>}>
      <p className="muted small">Alle Sitzungen des Kontos werden abgemeldet (ein laufender Dienst bleibt offen). Beim nächsten Login muss das Passwort geändert werden.</p>
      <input className="input" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Neues Startpasswort" autoComplete="new-password" />
      <ErrorText error={err} />
    </Dialog>
  );
}

// ───────────────────────── Objekte ─────────────────────────

function Sites() {
  const [sites, setSites] = useState<any[]>([]);
  const [code, setCode] = useState(""); const [err, setErr] = useState<string | null>(null);
  const load = () => api("GET", "/api/admin/sites").then((r) => setSites(r.sites));
  useEffect(() => { load(); }, []);
  const add = async () => { setErr(null); try { await api("POST", "/api/admin/sites", { code }); setCode(""); load(); } catch (e) { setErr((e as Error).message); } };
  return (
    <>
      <section className="card">
        <h2 className="label">Objekt hinzufügen</h2>
        <p className="muted small">Code mit Gruppe und Nummer, z. B. HAUS-9, EINGANG-3, AUSGANG-3, STREIFE-7 – erscheint automatisch im passenden Block.</p>
        <div className="form-grid"><input className="input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="z. B. HAUS-9" /><button className="btn btn-primary" onClick={add}>Hinzufügen</button></div>
        <ErrorText error={err} />
      </section>
      {groupSites(sites.filter((s) => s.active)).map((g) => (
        <section key={g.title} className="card">
          <h2 className="label">{g.title}</h2>
          <div className="site-admin-grid">
            {g.sites.map((s: any) => (
              <div key={s.id} className={`card site-admin ${s.active ? "" : "row-inactive"}`}>
                <strong>{siteLabel(s.code)}</strong>
                <button className="btn btn-sm btn-secondary" onClick={async () => { await api("POST", `/api/admin/sites/${s.id}`, { active: !s.active }); load(); }}>{s.active ? "Deaktivieren" : "Aktivieren"}</button>
              </div>
            ))}
          </div>
        </section>
      ))}
      {sites.some((s) => !s.active) && (
        <details className="card">
          <summary>Deaktivierte Objekte ({sites.filter((s) => !s.active).length}) – bleiben im Journal erhalten</summary>
          <div className="site-admin-grid">
            {sites.filter((s) => !s.active).map((s) => (
              <div key={s.id} className="card site-admin row-inactive"><strong>{siteLabel(s.code)}</strong>
                <button className="btn btn-sm btn-secondary" onClick={async () => { await api("POST", `/api/admin/sites/${s.id}`, { active: true }); load(); }}>Aktivieren</button></div>
            ))}
          </div>
        </details>
      )}
    </>
  );
}

// ───────────────────────── Einstellungen ─────────────────────────

function Settings({ nav }: { nav: Nav }) {
  const [s, setS] = useState<Record<string, string> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [applyRunning, setApplyRunning] = useState(true);
  const [ivInfo, setIvInfo] = useState<string | null>(null);
  useEffect(() => { api("GET", "/api/admin/settings").then((r) => setS(r.settings)); }, []);
  if (!s) return <p className="muted">Lade…</p>;
  const set = (k: string, v: string) => setS({ ...s, [k]: v });
  const save = async (fromCard = false) => {
    setErr(null); setInfo(null); setIvInfo(null);
    try {
      const r = await api("POST", "/api/admin/settings", { ...s, apply_running: applyRunning });
      setS(r.settings);
      (fromCard ? setIvInfo : setInfo)(applyRunning ? `Gespeichert. Meldeintervall ${r.settings.checkin_interval_min} min gilt ab sofort – auch für laufende Dienste.` : "Gespeichert. Das Meldeintervall gilt für neu angemeldete Dienste.");
    } catch (e) { setErr((e as Error).message); }
  };
  const PRESETS = [5, 10, 15, 20, 30, 45, 60];
  return (
    <div className="settings">
      <section className="card interval-card">
        <h2 className="label">Meldeintervall – „Ich bin in Ordnung“</h2>
        <p className="muted small">Wie oft sich jeder Mitarbeiter melden muss.</p>
        <div className="preset-row" role="radiogroup" aria-label="Meldeintervall">
          {PRESETS.map((m) => (
            <button key={m} role="radio" aria-checked={+s.checkin_interval_min === m} className={+s.checkin_interval_min === m ? "preset preset-on" : "preset"} onClick={() => set("checkin_interval_min", String(m))}>{m} min</button>
          ))}
        </div>
        <label className="field interval-custom"><span>Andere Zeit (1–240 Minuten)</span>
          <input className="input" type="text" inputMode="numeric" value={s.checkin_interval_min} onChange={(e) => set("checkin_interval_min", e.target.value.replace(/\D/g, "").slice(0, 3))} />
        </label>
        <label className="field field-row"><input type="checkbox" checked={applyRunning} onChange={(e) => setApplyRunning(e.target.checked)} /><span>Sofort auch für <strong>laufende Dienste</strong> übernehmen (neue Frist = letzte Meldung + neues Intervall)</span></label>
        <button className="btn btn-primary" onClick={() => save(true)}>Meldeintervall speichern</button>
        {ivInfo && <p className="banner banner-green">{ivInfo}</p>}
      </section>
      <section className="card"><h2 className="label">Schichtzeiten</h2><div className="form-grid">
        <Field s={s} set={set} k="day_start" label="Tagschicht Beginn (HH:MM)" type="hhmm" /><Field s={s} set={set} k="day_end" label="Tagschicht Ende (HH:MM)" type="hhmm" />
        <Field s={s} set={set} k="night_start" label="Nachtschicht Beginn (HH:MM)" type="hhmm" /><Field s={s} set={set} k="night_end" label="Nachtschicht Ende (HH:MM)" type="hhmm" />
      </div></section>
      <section className="card"><h2 className="label">Meldungen & Benachrichtigungen</h2><div className="form-grid">
        <Toggle s={s} set={set} k="reminder_enabled" label="Erinnerung an Mitarbeiter bei Fälligkeit (Push)" />
        <Field s={s} set={set} k="prewarn_min" label="Vorwarnung X min vorher (0 = aus)" type="number" />
        <Field s={s} set={set} k="reminder_repeat_min" label="Wiederholen alle X min, solange überfällig (0 = aus)" type="number" />
        <Toggle s={s} set={set} k="escalation_enabled" label="Benachrichtigung an Leitstelle bei Überfälligkeit (Push)" />
        <Field s={s} set={set} k="escalation_after_min" label="… nach X Minuten Überfälligkeit" type="number" />
      </div>
      <p className="muted small">Push ist nicht garantiert. Die Übersicht zeigt Überfälligkeit immer – unabhängig von Push.</p>
      <button className="btn btn-secondary btn-sm" onClick={() => nav("/leitstelle/push")}>Push auf diesem Gerät einrichten</button></section>
      <section className="card"><h2 className="label">Aufbewahrung (Datenschutz)</h2><div className="form-grid">
        <Field s={s} set={set} k="retention_days" label="Schichten, Meldungen, Fotos, Übergaben (Tage)" type="number" />
      </div>
      <p className="muted small">Gelöscht werden nur beendete Schichten und erledigte Meldungen. Prüfung stündlich.</p></section>
      <ErrorText error={err} />{info && <p className="banner banner-green">{info}</p>}
      <button className="btn btn-primary" onClick={() => save(false)}>Einstellungen speichern</button>
    </div>
  );
}

type FP = { s: Record<string, string>; set: (k: string, v: string) => void; k: string; label: string; type?: string };
function Field({ s, set, k, label, type = "text" }: FP) {
  return <label className="field"><span>{label}</span><input className="input" type={type === "hhmm" ? "text" : type} inputMode={type === "hhmm" || type === "number" ? "numeric" : undefined} placeholder={type === "hhmm" ? "06:00" : undefined} maxLength={type === "hhmm" ? 5 : undefined} value={s[k]} onChange={(e) => set(k, e.target.value)} /></label>;
}
function Toggle({ s, set, k, label }: FP) {
  return <label className="field field-row"><input type="checkbox" checked={s[k] === "1"} onChange={(e) => set(k, e.target.checked ? "1" : "0")} /><span>{label}</span></label>;
}
