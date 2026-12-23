import { useEffect, useState } from "react";
import { api, OfflineErr } from "../api";
import { fTime, fDateTime, fDuration, fLate, shiftTypeLabel, fDate } from "../format";
import { TopBar, ErrorText, StatusPill, useServerNow, Empty, SkeletonList } from "../ui";
import { getPushState, enablePush, disablePush, type PushState } from "../push";
import { siteLabel } from "../../../server/lib/sites";
import { t, tr, useLang } from "../i18n";
import { Icon } from "../icons";
import type { Nav, Cfg } from "../main";

const siteOf = (code?: string | null) => (code ? tr(siteLabel(code)) : "–");

// ───────────────────────── Meine Schichten ─────────────────────────

export function MyShifts({ nav }: { nav: Nav }) {
  useLang();
  const [shifts, setShifts] = useState<any[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const now = useServerNow(30_000);
  useEffect(() => { api("GET", "/api/shifts/mine").then((r) => setShifts(r.shifts)).catch((e) => setErr(e.message)); }, []);
  return (
    <div className="screen">
      <TopBar title={t("Meine Schichten")} onBack={() => nav("/")} />
      <main className="content">
        <ErrorText error={err} />
        {!shifts && !err && <SkeletonList />}
        {shifts?.length === 0 && <Empty icon="shifts" title={t("Noch keine Schichten.")} text={t("Abgeschlossene Dienste erscheinen hier mit allen Meldungen.")} />}
        {shifts?.map((s) => (
          <article key={s.id} className="card card-flush">
            <button className="row" onClick={() => setOpen(open === s.id ? null : s.id)} aria-expanded={open === s.id}>
              <span className="row-ic"><Icon n={s.shift_type === "night" ? "moon" : "sun"} s={18} /></span>
              <div className="row-main">
                <b>{siteOf(s.site_code)}</b>
                <small>{fDateTime(s.started_at)} – {s.ended_at ? fTime(s.ended_at) : t("läuft")}</small>
              </div>
              <div className="row-side">
                <span className="mono">{fDuration((s.ended_at ?? now) - s.started_at)}</span>
                {s.ended_at ? <span className="badge badge-muted">{t("Beendet")}{s.end_reason === "admin" ? ` · ${t("Leitstelle")}` : ""}</span> : <StatusPill status={s.status} />}
              </div>
              <Icon n="chevronDown" s={16} className={`row-chev ${open === s.id ? "open" : ""}`} />
            </button>
            {open === s.id && (
              <div className="row-detail">
                <div className="label">{t("Meldungen")} · {s.checkins.length}</div>
                {s.checkins.length === 0 && <p className="hint">{t("Keine Meldungen.")}</p>}
                <ol className="timeline">
                  {s.checkins.map((c: any, i: number) => (
                    <li key={i} className={c.overdue_ms > 0 ? "late" : "ok"}>
                      <b className="mono">{fTime(c.checked_at)}</b>
                      <span className="hint">{t("Frist")} {fTime(c.due_at)}</span>
                      <span className={c.overdue_ms > 0 ? "txt-danger" : "txt-success"}>{fLate(c.overdue_ms)}</span>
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

const CATS: [string, string][] = [["Sachschaden", "pencil"], ["Technische Störung", "zap"], ["Unbefugter Zutritt", "door"], ["Sonstiges", "moreH"]];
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
  useLang();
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
    catch (e) { setErr(e instanceof OfflineErr ? t("Offline – Meldung wurde NICHT gesendet. Text bleibt erhalten, bitte erneut senden.") : (e as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <div className="screen">
      <TopBar title={t("Vorkommnis melden")} sub={shift ? siteOf(shift.site_code) : undefined} onBack={() => nav("/")} />
      <main className="content">
        <div className={`alert ${urg === "hoch" ? "alert-danger" : "alert-warning"} alert-col`} role="note">
          <strong><Icon n="siren" s={16} />{t("Bei akuter Gefahr: Notruf wählen. Meldung ersetzt keinen Notruf.")}</strong>
          <a className="btn btn-danger" href="tel:112"><Icon n="phone" s={16} />{t("112 anrufen")}</a>
        </div>
        {!shift && <p className="alert alert-info"><Icon n="info" s={16} /><span>{t("Meldungen sind nur während eines Dienstes möglich.")}</span></p>}
        <section className="card">
          <h2 className="label">{t("Kategorie")}</h2>
          <div className="choice-grid" role="radiogroup" aria-label={t("Kategorie")}>
            {CATS.map(([c, ic]) => <button key={c} role="radio" aria-checked={cat === c} className={`choice ${cat === c ? "on" : ""}`} onClick={() => setCat(c)}><Icon n={ic} s={20} />{t(c)}</button>)}
          </div>
        </section>
        <section className="card">
          <h2 className="label">{t("Dringlichkeit")}</h2>
          <div className="seg seg-fill" role="radiogroup" aria-label={t("Dringlichkeit")}>
            {URG.map(([v, l]) => <button key={v} role="radio" aria-checked={urg === v} className={urg === v ? `on urg-${v}` : ""} onClick={() => setUrg(v)}>{t(l)}</button>)}
          </div>
        </section>
        <section className="card">
          <label className="label" htmlFor="desc">{t("Beschreibung")}</label>
          <textarea id="desc" className="input" rows={5} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder={t("Was ist passiert? Wo genau?")} />
        </section>
        <section className="card">
          <span className="label">{t("Foto (optional)")}</span>
          {preview ? (
            <div className="photo-preview"><img src={preview} alt={t("Vorschau")} /><button className="btn btn-secondary" onClick={() => pick(null)}><Icon n="trash" s={16} />{t("Foto entfernen")}</button></div>
          ) : (
            <label className="dropzone"><Icon n="camera" s={26} /><b>{t("Foto aufnehmen / wählen")}</b><small>{t("Fotos werden nur intern gespeichert, ohne öffentlichen Link.")}</small>
              <input type="file" accept="image/*" capture="environment" onChange={(e) => pick(e.target.files?.[0])} hidden />
            </label>
          )}
        </section>
        <ErrorText error={err} />
      </main>
      <footer className="bottom-bar">
        <button className="btn btn-primary btn-xl btn-block" disabled={!cat || desc.trim().length < 3 || busy || !shift} onClick={submit}>{busy ? <span className="spin" /> : <Icon n="send" s={18} />}{busy ? t("Wird gesendet…") : t("Meldung senden")}</button>
      </footer>
    </div>
  );
}

export function MyIncidents({ nav }: { nav: Nav }) {
  useLang();
  const [list, setList] = useState<any[] | null>(null); const [err, setErr] = useState<string | null>(null);
  const load = () => { setErr(null); api("GET", "/api/incidents").then((r) => setList(r.incidents)).catch((e) => setErr(e.message)); };
  useEffect(load, []);
  return (
    <div className="screen">
      <TopBar title={t("Meine Meldungen")} onBack={() => nav("/")} />
      <main className="content">
        {err && !list && <><ErrorText error={err} /><button className="btn btn-secondary btn-block" onClick={load}><Icon n="refresh" s={16} />{t("Erneut versuchen")}</button></>}
        {!list && !err && <SkeletonList />}
        {list?.length === 0 && <Empty icon="clipboard" title={t("Keine Meldungen.")} text={t("Vorkommnisse, die Sie im Dienst melden, erscheinen hier.")} />}
        {list?.map((i) => (
          <button key={i.id} className="card card-flush row" onClick={() => nav(`/meldung/${i.id}`)}>
            <span className={`row-ic ${i.urgency === "hoch" ? "row-ic-danger" : ""}`}><Icon n={i.has_photo ? "camera" : "fileText"} s={18} /></span>
            <div className="row-main"><b>{t(i.category)}</b><small>{siteOf(i.site_code)} · {fDateTime(i.created_at)} · {t("Dringlichkeit")}: {t(i.urgency)}</small></div>
            <StatusPill status={i.status} />
          </button>
        ))}
      </main>
    </div>
  );
}

export function IncidentView({ id, back }: { id: number; back: () => void }) {
  useLang();
  const [inc, setInc] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api("GET", `/api/incidents/${id}`).then((r) => setInc(r.incident)).catch((e) => setErr(e.message)); }, [id]);
  return (
    <div className="screen">
      <TopBar title={t("Meldung #{id}", { id })} onBack={back} />
      <main className="content">
        <ErrorText error={err} />
        {!inc && !err && <SkeletonList rows={2} />}
        {inc && (
          <>
            <section className="card">
              <div className="row-between"><b className="h3">{t(inc.category)}</b><StatusPill status={inc.status} /></div>
              <p className="hint">{siteOf(inc.site_code)} · {fDateTime(inc.created_at)} · {inc.user_name} · {t("Dringlichkeit")}: <strong className={inc.urgency === "hoch" ? "txt-danger" : ""}>{t(inc.urgency)}</strong></p>
              <p className="pre">{inc.description}</p>
              {inc.has_photo && <img className="incident-photo" src={inc.photo_url ?? `/api/incidents/${inc.id}/photo`} alt={t("Foto zur Meldung")} />}
            </section>
            <section className="card">
              <h2 className="label">{t("Verlauf")}</h2>
              {inc.comments.length === 0 && <p className="hint">{t("Noch keine Kommentare der Leitstelle.")}</p>}
              <ul className="feed">{inc.comments.map((c: any, i: number) => <li key={i}><div className="feed-h"><b>{c.author_name}</b> · {fDateTime(c.created_at)}</div><p className="pre">{c.body}</p></li>)}</ul>
            </section>
          </>
        )}
      </main>
    </div>
  );
}

// ───────────────────────── Schichtübergabe ─────────────────────────

export function Handover({ siteId, nav }: { siteId: number; nav: Nav }) {
  useLang();
  const [notes, setNotes] = useState<any[] | null>(null);
  const [body, setBody] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api("GET", `/api/handover?site_id=${siteId}`).then((r) => setNotes(r.notes)).catch((e) => setErr(e.message)); }, [siteId]);
  const save = async () => {
    setBusy(true); setErr(null);
    try { const r = await api("POST", "/api/handover", { body }); setNotes(r.notes); setBody(""); }
    catch (e) { setErr(e instanceof OfflineErr ? t("Offline – Notiz nicht gespeichert.") : (e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="screen">
      <TopBar title={t("Schichtübergabe")} onBack={() => nav("/")} />
      <main className="content">
        <p className="hint">{t("Notizen für die nächste Schicht auf diesem Objekt. Sichtbar für Mitarbeiter im Dienst auf diesem Objekt und die Leitstelle.")}</p>
        <section className="card">
          <textarea className="input" rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder={t("z. B. Tor 2 schließt schwer, Schlüssel im Tresor.")} />
          <button className="btn btn-primary btn-block" disabled={busy || body.trim().length < 2} onClick={save}>{busy ? <span className="spin" /> : <Icon n="send" s={16} />}{busy ? t("Wird gesendet…") : t("Notiz speichern")}</button>
        </section>
        <ErrorText error={err} />
        {!notes && !err && <SkeletonList rows={2} />}
        {notes?.map((n) => (
          <article key={n.id} className="card note"><div className="feed-h"><span className="avatar avatar-sm">{(n.author_name ?? "?")[0]}</span><b>{n.author_name}</b> · {fDateTime(n.created_at)}</div><p className="pre">{n.body}</p></article>
        ))}
        {notes?.length === 0 && <Empty icon="notebook" title={t("Keine Übergabe-Notizen.")} />}
      </main>
    </div>
  );
}

// ───────────────────────── Benachrichtigungen ─────────────────────────

export function NotificationsScreen({ back, cfg }: { back: () => void; cfg: Cfg }) {
  useLang();
  const [st, setSt] = useState<PushState | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const refresh = () => getPushState().then(setSt);
  useEffect(() => { refresh(); }, []);
  const on = st?.kind === "on";
  return (
    <div className="screen">
      <TopBar title={t("Erinnerungen & Push")} onBack={back} />
      <main className="content">
        <section className={`card ${on ? "card-ok" : "card-warn"}`}>
          <div className="push-state"><span className={`push-ic ${on ? "on" : ""}`}><Icon n={on ? "bell" : "bellOff"} s={22} /></span>
            <div><span className="label">{t("Status auf diesem Gerät")}</span><b>{st ? t(st.text) : t("Prüfe…")}</b></div></div>
          {st?.kind === "off" && cfg.vapid_public_key && <button className="btn btn-primary btn-block" onClick={async () => { setErr(null); try { await enablePush(cfg.vapid_public_key!); } catch (e) { setErr((e as Error).message); } refresh(); }}><Icon n="bell" s={16} />{t("Push aktivieren")}</button>}
          {on && <div className="btn-row">
            <button className="btn btn-secondary" onClick={async () => { const r = await api("POST", "/api/push/test"); setInfo(r.sent ? t("Test gesendet.") : t("Kein Gerät erreicht.")); }}><Icon n="send" s={16} />{t("Test senden")}</button>
            <button className="btn btn-ghost" onClick={async () => { await disablePush(); refresh(); }}>{t("Push deaktivieren")}</button>
          </div>}
          <ErrorText error={err} />{info && <p className="hint">{info}</p>}
        </section>
        <section className="card">
          <h2 className="label">{t("So erinnert die App")}</h2>
          <ul className="checklist">
            <li><Icon n="timer" s={16} /><span><strong>{t("1 Minute vorher:")}</strong> {t("kurze Vorwarnung „Gleich fällig“.")}</span></li>
            <li><Icon n="siren" s={16} /><span><strong>{t("Nach Ablauf der Meldezeit:")}</strong> {t("Alarm mit Vibration – auch bei gesperrtem Display (wenn Push an ist).")}</span></li>
            <li><Icon n="refresh" s={16} /><span><strong>{t("Solange überfällig:")}</strong> {t("Wiederholung alle paar Minuten, bis Sie bestätigen.")}</span></li>
            <li><Icon n="smartphone" s={16} /><span><strong>Android:</strong> {t("direkt in der Benachrichtigung auf „Ich bin in Ordnung“ tippen – ohne App zu öffnen.")}</span></li>
            <li><Icon n="monitor" s={16} /><span>{t("Ist die App offen: Vollbild-Alarm mit großem Knopf und Ton.")}</span></li>
          </ul>
          <p className="hint">{t("Zeiten stellt die Leitstelle ein.")}</p>
        </section>
        <section className="card">
          <h2 className="label">{t("Wichtig")}</h2>
          <ul className="checklist checklist-warn">
            <li><Icon n="info" s={16} /><span>{t("Push ist eine Zusatz-Erinnerung und kann ausfallen (Akku-Sparmodus, kein Netz, Browser beendet).")}</span></li>
            <li><Icon n="info" s={16} /><span>{t("Maßgeblich ist die Uhr in der App. Die Leitstelle sieht Überfälligkeit auch bei gesperrtem Handy.")}</span></li>
            <li><Icon n="info" s={16} /><span>{t("Die App ersetzt keinen Notruf und kein Personen-Notsignal-System für Alleinarbeit.")}</span></li>
          </ul>
        </section>
      </main>
    </div>
  );
}

export { fDate, shiftTypeLabel };
