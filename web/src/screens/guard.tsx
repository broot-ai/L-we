import { useEffect, useMemo, useRef, useState } from "react";
import { api, ApiErr, OfflineErr, newRequestId, serverNow, isTimeSynced } from "../api";
import { fTime, fDateTime, mmss, hhmmss, fDuration, fLate, shiftTypeLabel, fDate } from "../format";
import { Dialog, TopBar, ErrorText, StatusPill, useServerNow, usePoll, useOnline, beep } from "../ui";
import { getPushState, enablePush, disablePush, localNotify, type PushState } from "../push";
import { siteLabel, groupSites } from "../../../server/lib/sites";
import type { Nav, Cfg } from "../main";

// ───────────────────────── Meine Schichten ─────────────────────────

export function MyShifts({ nav }: { nav: Nav }) {
  const [shifts, setShifts] = useState<any[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const now = useServerNow(30_000);
  useEffect(() => { api("GET", "/api/shifts/mine").then((r) => setShifts(r.shifts)).catch((e) => setErr(e.message)); }, []);
  return (
    <div className="screen">
      <TopBar title="Meine Schichten" onBack={() => nav("/")} />
      <main className="content">
        <ErrorText error={err} />
        {shifts?.length === 0 && <p className="muted">Noch keine Schichten.</p>}
        {shifts?.map((s) => (
          <article key={s.id} className="card shift-card">
            <button className="row-btn" onClick={() => setOpen(open === s.id ? null : s.id)} aria-expanded={open === s.id}>
              <div className="row-main">
                <strong>{siteLabel(s.site_code)}</strong> · {shiftTypeLabel(s.shift_type)}
                <div className="muted small">{fDateTime(s.started_at)} – {s.ended_at ? fDateTime(s.ended_at) : "läuft"}</div>
              </div>
              <div className="row-side">
                <span>{fDuration((s.ended_at ?? now) - s.started_at)}</span>
                {s.ended_at ? <span className="pill pill-grey">Beendet{s.end_reason === "admin" ? " (Leitstelle)" : ""}</span> : <StatusPill status={s.status} />}
              </div>
            </button>
            {open === s.id && (
              <div className="checkin-list">
                <h3 className="label">Meldungen ({s.checkins.length})</h3>
                {s.checkins.length === 0 && <p className="muted small">Keine Meldungen.</p>}
                <ol>
                  {s.checkins.map((c: any, i: number) => (
                    <li key={i} className={c.overdue_ms > 0 ? "late" : ""}>
                      <span>{fTime(c.checked_at)} Uhr</span>
                      <span className="muted small">Frist {fTime(c.due_at)}</span>
                      <span className={c.overdue_ms > 0 ? "txt-red" : "txt-green"}>{fLate(c.overdue_ms)}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </article>
        ))}
      </main>
    </div>
  );
}

// ───────────────────────── Vorkommnis melden ─────────────────────────

const CATS = ["Sachschaden", "Technische Störung", "Unbefugter Zutritt", "Sonstiges"];
const URG = [["niedrig", "Niedrig"], ["mittel", "Mittel"], ["hoch", "Hoch"]] as const;

/** Verkleinert das Foto im Browser (max. 1600 px, JPEG). Entfernt dabei auch Metadaten wie GPS-Koordinaten. */
async function shrinkImage(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej()), "image/jpeg", 0.82));
  } catch { return file; }
}

export function IncidentForm({ nav }: { nav: Nav }) {
  const [shift, setShift] = useState<any>(null);
  const [cat, setCat] = useState<string | null>(null);
  const [urg, setUrg] = useState<string>("mittel");
  const [desc, setDesc] = useState("");
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api("GET", "/api/shift/current").then((r) => setShift(r.shift)).catch(() => {}); }, []);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const pick = async (f?: File | null) => {
    if (!f) { setPhoto(null); setPreview(null); return; }
    const b = await shrinkImage(f); setPhoto(b); setPreview(URL.createObjectURL(b));
  };
  const submit = async () => {
    setBusy(true); setErr(null);
    const fd = new FormData();
    fd.set("category", cat ?? ""); fd.set("urgency", urg); fd.set("description", desc);
    if (photo) fd.set("photo", photo, "foto.jpg");
    try { const r = await api("POST", "/api/incidents", fd); nav(`/meldung/${r.incident.id}`); }
    catch (e) { setErr(e instanceof OfflineErr ? "Offline – Meldung wurde NICHT gesendet. Text bleibt erhalten, bitte erneut senden." : (e as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <div className="screen">
      <TopBar title="Vorkommnis melden" onBack={() => nav("/")} />
      <main className="content">
        <div className={`banner ${urg === "hoch" ? "banner-red" : "banner-amber"}`} role="note">
          <strong>Bei akuter Gefahr: Notruf wählen. Meldung ersetzt keinen Notruf.</strong>
          <a className="btn btn-danger" href="tel:112">112 anrufen</a>
        </div>
        <p className="muted">Objekt: <strong>{siteLabel(shift?.site_code)}</strong> (automatisch)</p>
        <section className="card">
          <h2 className="label">Kategorie</h2>
          <div className="grid2" role="radiogroup" aria-label="Kategorie">
            {CATS.map((c) => <button key={c} role="radio" aria-checked={cat === c} className={cat === c ? "choice choice-on" : "choice"} onClick={() => setCat(c)}>{c}</button>)}
          </div>
        </section>
        <section className="card">
          <h2 className="label">Dringlichkeit</h2>
          <div className="segmented" role="radiogroup" aria-label="Dringlichkeit">
            {URG.map(([v, l]) => <button key={v} role="radio" aria-checked={urg === v} className={urg === v ? `seg seg-on urg-${v}` : "seg"} onClick={() => setUrg(v)}>{l}</button>)}
          </div>
        </section>
        <section className="card">
          <label className="label" htmlFor="desc">Beschreibung</label>
          <textarea id="desc" className="input" rows={5} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Was ist passiert? Wo genau?" />
        </section>
        <section className="card">
          <span className="label">Foto (optional)</span>
          {preview ? (
            <div className="photo-preview"><img src={preview} alt="Vorschau" /><button className="btn btn-secondary" onClick={() => pick(null)}>Foto entfernen</button></div>
          ) : (
            <label className="btn btn-secondary btn-lg file-btn">📷 Foto aufnehmen / wählen
              <input type="file" accept="image/*" capture="environment" onChange={(e) => pick(e.target.files?.[0])} hidden />
            </label>
          )}
          <p className="muted small">Fotos werden nur intern gespeichert, ohne öffentlichen Link.</p>
        </section>
        <ErrorText error={err} />
      </main>
      <footer className="bottom-bar">
        <button className="btn btn-primary btn-xl" disabled={!cat || desc.trim().length < 3 || busy || !shift} onClick={submit}>{busy ? "Wird gesendet…" : "Meldung senden"}</button>
      </footer>
    </div>
  );
}

export function MyIncidents({ nav }: { nav: Nav }) {
  const [list, setList] = useState<any[] | null>(null);
  useEffect(() => { api("GET", "/api/incidents").then((r) => setList(r.incidents)).catch(() => setList([])); }, []);
  return (
    <div className="screen">
      <TopBar title="Meine Meldungen" onBack={() => nav("/")} />
      <main className="content">
        {list?.length === 0 && <p className="muted">Keine Meldungen.</p>}
        {list?.map((i) => (
          <button key={i.id} className="card row-btn" onClick={() => nav(`/meldung/${i.id}`)}>
            <div className="row-main"><strong>{i.category}</strong> · {siteLabel(i.site_code)}<div className="muted small">{fDateTime(i.created_at)} · Dringlichkeit {i.urgency}</div></div>
            <StatusPill status={i.status} />
          </button>
        ))}
      </main>
    </div>
  );
}

export function IncidentView({ id, back, admin }: { id: number; back: () => void; admin?: boolean }) {
  const [inc, setInc] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => api("GET", `/api/incidents/${id}`).then((r) => setInc(r.incident)).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, [id]);
  const update = async (body: any) => {
    setBusy(true); setErr(null);
    try { const r = await api("POST", `/api/admin/incidents/${id}`, body); setInc(r.incident); if (body.comment) setComment(""); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="screen">
      <TopBar title={`Meldung #${id}`} onBack={back} />
      <main className="content">
        <ErrorText error={err} />
        {inc && (
          <>
            <section className="card">
              <div className="row-between"><strong>{inc.category}</strong><StatusPill status={inc.status} /></div>
              <p className="muted small">{siteLabel(inc.site_code)} · {fDateTime(inc.created_at)} · {inc.user_name} · Dringlichkeit <strong className={inc.urgency === "hoch" ? "txt-red" : ""}>{inc.urgency}</strong></p>
              <p className="pre">{inc.description}</p>
              {inc.has_photo && <img className="incident-photo" src={inc.photo_url ?? `/api/incidents/${inc.id}/photo`} alt="Foto zur Meldung" />}
            </section>
            <section className="card">
              <h2 className="label">Verlauf</h2>
              {inc.comments.length === 0 && <p className="muted small">Noch keine Kommentare der Leitstelle.</p>}
              {inc.comments.map((c: any, i: number) => <p key={i} className="comment"><span className="muted small">{fDateTime(c.created_at)} · {c.author_name}</span><br />{c.body}</p>)}
            </section>
            {admin && (
              <section className="card">
                <h2 className="label">Bearbeiten</h2>
                <div className="segmented">
                  {["Neu", "In Bearbeitung", "Erledigt"].map((s) => (
                    <button key={s} className={inc.status === s ? "seg seg-on" : "seg"} disabled={busy} onClick={() => update({ status: s })}>{s === "In Bearbeitung" ? "In Arbeit nehmen" : s === "Erledigt" ? "Schließen" : "Neu"}</button>
                  ))}
                </div>
                <textarea className="input" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Kommentar" />
                <button className="btn btn-primary" disabled={busy || !comment.trim()} onClick={() => update({ comment })}>Kommentar speichern</button>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}

// ───────────────────────── Schichtübergabe ─────────────────────────

export function Handover({ siteId, nav }: { siteId: number; nav: Nav }) {
  const [notes, setNotes] = useState<any[] | null>(null);
  const [body, setBody] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api("GET", `/api/handover?site_id=${siteId}`).then((r) => setNotes(r.notes)).catch((e) => setErr(e.message)); }, [siteId]);
  const save = async () => {
    setBusy(true); setErr(null);
    try { const r = await api("POST", "/api/handover", { body }); setNotes(r.notes); setBody(""); }
    catch (e) { setErr(e instanceof OfflineErr ? "Offline – Notiz nicht gespeichert." : (e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="screen">
      <TopBar title="Schichtübergabe" onBack={() => nav("/")} />
      <main className="content">
        <p className="muted small">Notizen für die nächste Schicht auf diesem Objekt. Sichtbar für Mitarbeiter im Dienst auf diesem Objekt und die Leitstelle.</p>
        <section className="card">
          <textarea className="input" rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder="z. B. Tor 2 schließt schwer, Schlüssel im Tresor." />
          <button className="btn btn-primary" disabled={busy || body.trim().length < 2} onClick={save}>{busy ? "Wird gesendet…" : "Notiz speichern"}</button>
        </section>
        <ErrorText error={err} />
        {notes?.map((n) => (
          <article key={n.id} className="card"><p className="muted small">{fDateTime(n.created_at)} · {n.author_name}</p><p className="pre">{n.body}</p></article>
        ))}
        {notes?.length === 0 && <p className="muted">Keine Übergabe-Notizen.</p>}
      </main>
    </div>
  );
}

// ───────────────────────── Benachrichtigungen ─────────────────────────

export function NotificationsScreen({ back, cfg }: { back: () => void; cfg: Cfg }) {
  const [st, setSt] = useState<PushState | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const refresh = () => getPushState().then(setSt);
  useEffect(() => { refresh(); }, []);
  return (
    <div className="screen">
      <TopBar title="Benachrichtigungen" onBack={back} />
      <main className="content">
        <section className={`card ${st?.kind === "on" ? "card-ok" : "card-warn"}`}>
          <h2 className="label">Status auf diesem Gerät</h2>
          <p><strong>{st?.text ?? "Prüfe…"}</strong></p>
          {st?.kind === "off" && cfg.vapid_public_key && <button className="btn btn-primary" onClick={async () => { setErr(null); try { await enablePush(cfg.vapid_public_key!); } catch (e) { setErr((e as Error).message); } refresh(); }}>Push aktivieren</button>}
          {st?.kind === "on" && <>
            <button className="btn btn-secondary" onClick={async () => { const r = await api("POST", "/api/push/test"); setInfo(r.sent ? "Test gesendet." : "Kein Gerät erreicht."); }}>Test senden</button>
            <button className="btn btn-secondary" onClick={async () => { await disablePush(); refresh(); }}>Push deaktivieren</button>
          </>}
          <ErrorText error={err} />{info && <p className="muted">{info}</p>}
        </section>
        <section className="card">
          <h2 className="label">So erinnert die App</h2>
          <ul className="plain">
            <li><strong>1 Minute vorher:</strong> kurze Vorwarnung „Gleich fällig“.</li>
            <li><strong>Nach Ablauf der Meldezeit (Standard 15 min):</strong> Alarm mit Vibration – auch bei gesperrtem Display (wenn Push an ist).</li>
            <li><strong>Solange überfällig:</strong> Wiederholung alle paar Minuten, bis Sie bestätigen.</li>
            <li><strong>Android:</strong> direkt in der Benachrichtigung auf „✓ Ich bin in Ordnung“ tippen – ohne App zu öffnen.</li>
            <li>Ist die App offen: Vollbild-Alarm mit großem Knopf und Ton.</li>
          </ul>
          <p className="muted small">Zeiten stellt die Leitstelle ein.</p>
        </section>
        <section className="card">
          <h2 className="label">Wichtig</h2>
          <ul className="plain">
            <li>Push ist eine <strong>Zusatz-Erinnerung</strong> und kann ausfallen (Akku-Sparmodus, kein Netz, Browser beendet).</li>
            <li>Maßgeblich ist die Uhr in der App. Die Leitstelle sieht Überfälligkeit auch bei gesperrtem Handy.</li>
            <li>Die App ersetzt keinen Notruf und kein Personen-Notsignal-System für Alleinarbeit.</li>
          </ul>
        </section>
      </main>
    </div>
  );
}

export { fDate };
