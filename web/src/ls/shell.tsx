// Leitstelle: Rahmen mit Seitenleiste, Suche, Benachrichtigungen, Sprache, Profil.
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { getLang, setLang, t, useLang } from "../i18n";
import { MARK_URL } from "../brand";
import { Ctx, onRealtime, startRealtime, useData, useLiveTick, useRealtimeState, Loading } from "./common";
import { Dashboard, Live } from "./live";
import { Employees, EmployeeDetail, Admins } from "./people";
import { Objects, ObjectDetail, Shifts, ShiftDetail, Violations, ViolationDetail, Incidents } from "./ops";
import { Analytics, Audit, Sessions, Settings, Notifications, Profile } from "./system";
import { beep } from "../ui";

const NAV: { group: string; items: [path: string, label: string, icon: string, perm: string][] }[] = [
  { group: "Betrieb", items: [
    ["/ls/dashboard", "Dashboard", "◧", "dashboard.view"], ["/ls/live", "Live-Monitoring", "◉", "live.view"], ["/ls/violations", "Verstöße", "⚠", "violations.view"],
    ["/ls/objects", "Objekte", "▦", "objects.view"], ["/ls/employees", "Mitarbeiter", "☺", "employees.view"], ["/ls/shifts", "Schichten", "◷", "shifts.view"],
    ["/ls/incidents", "Vorkommnisse", "✎", "incidents.view"], ["/ls/analytics", "Analytics", "▲", "analytics.view"],
  ] },
  { group: "Verwaltung", items: [
    ["/ls/admins", "Administratoren", "♛", "admins.view"], ["/ls/audit", "Admin-Journal", "☰", "audit.view"], ["/ls/sessions", "Sitzungen", "⎋", "sessions.view"],
    ["/ls/settings", "Einstellungen", "⚙", "settings.view"],
  ] },
];

export function LeitstelleShell({ user, path, nav, onLogout, onChangePw, totpRequired }: { user: any; path: string; nav: (p: string) => void; onLogout: () => void; onChangePw: () => void; totpRequired: boolean }) {
  useLang();
  const meta = useData<any>(totpRequired ? null : "/api/admin/me");
  const [toast, setToast] = useState<{ s: string; tone: string; id: number } | null>(null);
  const [menu, setMenu] = useState(false);
  const [bell, setBell] = useState(false);
  const rt = useRealtimeState();
  useEffect(() => { if (!totpRequired) startRealtime(); }, [totpRequired]);
  // Kritische Ereignisse: Signalton + Hinweis
  useEffect(() => onRealtime((ev) => { if (ev.type === "notice" && ev.priority === "critical") { beep(); setToast({ s: ev.title ?? t("Kritisch"), tone: "err", id: Date.now() }); } }), []);
  useEffect(() => { if (toast) { const i = setTimeout(() => setToast(null), 5000); return () => clearTimeout(i); } }, [toast]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") { setBell(false); setMenu(false); } }; addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, []);
  const inboxTick = useLiveTick((e) => e.type === "notice");
  const unread = useData<any>(totpRequired ? null : "/api/inbox?unread=1&limit=1", [inboxTick]);

  const ctxBase = { me: { ...user, ...(meta.data?.user ?? {}), role_label: meta.data?.role_label }, nav, toast: (s: string, tone: "ok" | "err" = "ok") => setToast({ s, tone, id: Date.now() }), live: 0 };
  if (totpRequired) {
    const ctx: Ctx = { ...ctxBase, perms: new Set() };
    return <div className="ls"><main className="ls-main"><Profile ctx={ctx} onPw={onChangePw} forced /></main>{toast && <div className={`toast toast-${toast.tone}`}>{toast.s}</div>}</div>;
  }
  if (!meta.data) return <div className="ls ls-load"><Loading /></div>;
  const perms = new Set<string>(meta.data.permissions);
  const ctx: Ctx = { ...ctxBase, perms };
  const [route, query] = (() => { const [p, q] = path.split("?"); return [p, new URLSearchParams(q ?? "")]; })();
  const first = NAV.flatMap((g) => g.items).find(([, , , p]) => perms.has(p))?.[0] ?? "/ls/profile";
  let m: RegExpMatchArray | null;
  let page;
  const r = route === "/ls" || route === "/leitstelle" || route === "/ls/" ? first : route;
  if (r === "/ls/dashboard" && perms.has("dashboard.view")) page = <Dashboard ctx={ctx} />;
  else if (r === "/ls/live" && perms.has("live.view")) page = <Live ctx={ctx} query={query} key={path} />;
  else if (r === "/ls/violations" && perms.has("violations.view")) page = <Violations ctx={ctx} />;
  else if ((m = r.match(/^\/ls\/violations\/(\d+)$/)) && perms.has("violations.view")) page = <ViolationDetail ctx={ctx} id={+m[1]} key={m[1]} />;
  else if (r === "/ls/objects" && perms.has("objects.view")) page = <Objects ctx={ctx} />;
  else if ((m = r.match(/^\/ls\/objects\/(\d+)$/)) && perms.has("objects.view")) page = <ObjectDetail ctx={ctx} id={+m[1]} key={m[1]} />;
  else if (r === "/ls/employees" && perms.has("employees.view")) page = <Employees ctx={ctx} query={query} />;
  else if ((m = r.match(/^\/ls\/employees\/(\d+)$/)) && perms.has("employees.view")) page = <EmployeeDetail ctx={ctx} id={+m[1]} key={m[1]} />;
  else if (r === "/ls/shifts" && perms.has("shifts.view")) page = <Shifts ctx={ctx} />;
  else if ((m = r.match(/^\/ls\/shifts\/(\d+)$/)) && perms.has("shifts.view")) page = <ShiftDetail ctx={ctx} id={+m[1]} key={m[1]} />;
  else if (r === "/ls/incidents" && perms.has("incidents.view")) page = <Incidents ctx={ctx} />;
  else if (r === "/ls/analytics" && perms.has("analytics.view")) page = <Analytics ctx={ctx} />;
  else if (r === "/ls/admins" && perms.has("admins.view")) page = <Admins ctx={ctx} />;
  else if (r === "/ls/audit" && perms.has("audit.view")) page = <Audit ctx={ctx} />;
  else if (r === "/ls/sessions" && perms.has("sessions.view")) page = <Sessions ctx={ctx} />;
  else if (r === "/ls/settings" && perms.has("settings.view")) page = <Settings ctx={ctx} />;
  else if (r === "/ls/notifications") page = <Notifications ctx={ctx} />;
  else if (r === "/ls/profile") page = <Profile ctx={ctx} onPw={onChangePw} />;
  else page = <div className="pg"><p className="err">Keine Berechtigung für diesen Bereich oder Seite nicht gefunden.</p><button className="b b-ghost" onClick={() => nav(first)}>→ {t("Dashboard")}</button></div>;
  const n = unread.data?.unread ?? 0;

  return (
    <div className={`ls ${menu ? "nav-open" : ""}`}>
      <aside className="ls-side" aria-label="Navigation">
        <div className="ls-brand"><img src={MARK_URL} alt="" /><div><b>LION</b><span>SECURITY</span></div></div>
        <nav>
          {NAV.map((g) => {
            const items = g.items.filter(([, , , p]) => perms.has(p));
            if (!items.length) return null;
            return <div key={g.group} className="ls-grp"><div className="ls-grp-t">{t(g.group)}</div>
              {items.map(([p, l, ic]) => <a key={p} href={"#" + p} className={r.startsWith(p) ? "on" : ""} onClick={() => setMenu(false)}><i aria-hidden>{ic}</i>{t(l)}</a>)}
            </div>;
          })}
        </nav>
        <div className="ls-side-foot">
          <span className={`rt rt-${rt}`}>● {rt === "open" ? t("Live verbunden") : t("Aktualisierung alle 15 s")}</span>
        </div>
      </aside>
      <div className="ls-body">
        <header className="ls-top">
          <button className="ls-burger" aria-label="Menü" onClick={() => setMenu(!menu)}>☰</button>
          <GlobalSearch nav={nav} />
          <div className="ls-top-r">
            <button className="lang" onClick={() => setLang(getLang() === "de" ? "en" : "de")} aria-label={t("Sprache")}>{getLang() === "de" ? "DE" : "EN"}</button>
            <div className="bell-wrap">
              <button className="bell" aria-label={t("Benachrichtigungen")} onClick={() => setBell(!bell)}>🔔{n > 0 && <b>{n > 99 ? "99+" : n}</b>}</button>
              {bell && <><div className="pop-ov" onClick={() => setBell(false)} /><Notifications ctx={ctx} compact onPick={() => setBell(false)} /></>}
            </div>
            <ProfileMenu ctx={ctx} onLogout={onLogout} />
          </div>
        </header>
        <main className="ls-main">{page}</main>
      </div>
      {menu && <div className="nav-ov" onClick={() => setMenu(false)} />}
      {toast && <div key={toast.id} className={`toast toast-${toast.tone}`} role="status">{toast.s}</div>}
    </div>
  );
}

function ProfileMenu({ ctx, onLogout }: { ctx: Ctx; onLogout: () => void }) {
  const [open, setOpen] = useState(false);
  const me = ctx.me;
  return (
    <div className="pm">
      <button className="pm-btn" onClick={() => setOpen(!open)}><span className="av">{(me.first_name?.[0] ?? me.username[0]).toUpperCase()}</span><span className="pm-n"><b>{[me.first_name, me.last_name].filter(Boolean).join(" ") || me.username}</b><small>{me.role_label}</small></span></button>
      {open && <><div className="pop-ov" onClick={() => setOpen(false)} /><div className="pm-pop">
        <a href="#/ls/profile" onClick={() => setOpen(false)}>{t("Profil & Sicherheit")}</a>
        <button onClick={onLogout}>{t("Abmelden")}</button>
      </div></>}
    </div>
  );
}

function GlobalSearch({ nav }: { nav: (p: string) => void }) {
  const [q, setQ] = useState(""); const [res, setRes] = useState<any[]>([]); const [open, setOpen] = useState(false);
  const seq = useRef(0);
  useEffect(() => {
    if (q.trim().length < 2) { setRes([]); return; }
    const my = ++seq.current;
    const tm = setTimeout(() => api("GET", "/api/admin/search?q=" + encodeURIComponent(q)).then((r: any) => { if (my === seq.current) setRes(r.results); }).catch(() => {}), 200);
    return () => clearTimeout(tm);
  }, [q]);
  const go = (r: any) => { setOpen(false); setQ(""); nav(r.kind === "employee" ? `/ls/employees/${r.id}` : r.kind === "object" ? `/ls/objects/${r.id}` : `/ls/violations/${r.id}`); };
  return (
    <div className="gs">
      <input className="in gs-in" placeholder={t("Suchen…") + " (Name, Telefon, LS-0001, Objekt, V-00001)"} value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
        onKeyDown={(e) => { if (e.key === "Enter" && res[0]) go(res[0]); if (e.key === "Escape") setOpen(false); }} />
      {open && res.length > 0 && <><div className="pop-ov" onClick={() => setOpen(false)} /><ul className="gs-pop">{res.map((r, i) => <li key={i} onClick={() => go(r)}><span className={`gs-k gs-${r.kind}`}>{r.kind === "employee" ? "☺" : r.kind === "object" ? "▦" : "⚠"}</span><b>{r.title}</b><small>{r.sub}</small></li>)}</ul></>}
    </div>
  );
}
