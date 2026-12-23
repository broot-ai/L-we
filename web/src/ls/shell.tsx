import { createPortal } from "react-dom";
// Leitstelle: Rahmen mit Seitenleiste, Befehlssuche, Benachrichtigungen, Sprache, Profil.
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { getLang, setLang, LANGS, t, useLang } from "../i18n";
import { Icon } from "../icons";
import { Ctx, onRealtime, startRealtime, stopRealtime, useData, useLiveTick, useRealtimeState, Loading, Avatar, fitMenu } from "./common";
import { Dashboard, Live } from "./live";
import { Employees, EmployeeDetail, Admins } from "./people";
import { Objects, ObjectDetail, Shifts, ShiftDetail, Violations, ViolationDetail, Incidents } from "./ops";
import { Analytics, Audit, Sessions, Settings, Notifications, Profile } from "./system";
import { beep, useOverlay } from "../ui";
import { usePref } from "../prefs";

type NavItem = [path: string, label: string, icon: string, perm: string];
const NAV: { group: string; items: NavItem[] }[] = [
  { group: "Betrieb", items: [
    ["/ls/dashboard", "Dashboard", "dashboard", "dashboard.view"], ["/ls/live", "Live-Monitoring", "live", "live.view"], ["/ls/violations", "Verstöße", "violation", "violations.view"],
    ["/ls/incidents", "Vorkommnisse", "incidents", "incidents.view"],
  ] },
  { group: "Ressourcen", items: [
    ["/ls/employees", "Mitarbeiter", "employees", "employees.view"], ["/ls/objects", "Objekte", "objects", "objects.view"], ["/ls/shifts", "Schichten", "shifts", "shifts.view"],
    ["/ls/analytics", "Analytics", "analytics", "analytics.view"],
  ] },
  { group: "Verwaltung", items: [
    ["/ls/admins", "Administratoren", "admins", "admins.view"], ["/ls/audit", "Admin-Journal", "audit", "audit.view"], ["/ls/sessions", "Sitzungen", "sessions", "sessions.view"],
    ["/ls/settings", "Einstellungen", "settings", "settings.view"],
  ] },
];
const ALL_ITEMS = NAV.flatMap((g) => g.items.map((i) => Object.assign([...i] as NavItem, { group: g.group })));

interface ToastT { id: number; s: string; tone: string }

export function LeitstelleShell({ user, path, nav, onLogout, onChangePw, totpRequired }: { user: any; path: string; nav: (p: string) => void; onLogout: () => void; onChangePw: () => void; totpRequired: boolean }) {
  useLang();
  const meta = useData<any>(totpRequired ? null : "/api/admin/me");
  const [toasts, setToasts] = useState<ToastT[]>([]);
  const [menu, setMenu] = useState(false);
  const [bell, setBell] = useState(false);
  const [cmd, setCmd] = useState(false);
  const [collapsed, setCollapsed] = usePref("ls_side_v2", "0");
  const rt = useRealtimeState();
  const pushToast = (s: string, tone = "ok") => { const id = Date.now() + Math.random(); setToasts((x) => [...x.slice(-3), { id, s, tone }]); setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), tone === "err" ? 7000 : 4500); };
  useEffect(() => { if (totpRequired) return; startRealtime(); return () => stopRealtime(); }, [totpRequired]);
  // Kritische Ereignisse: Signalton + Hinweis
  useEffect(() => onRealtime((ev) => { if (ev.type === "notice" && ev.priority === "critical") { beep(); pushToast(ev.title ?? t("Kritisch"), "crit"); } }), []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setCmd((x) => !x); }
    };
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  }, []);
  useOverlay(() => setBell(false), { active: bell, lock: false });
  useOverlay(() => setMenu(false), { active: menu });
  const inboxTick = useLiveTick((e) => e.type === "notice");
  const unread = useData<any>(totpRequired ? null : "/api/inbox?unread=1&limit=1", [inboxTick]);
  const crit = useData<any>(totpRequired || !meta.data?.permissions.includes("dashboard.view") ? null : "/api/admin/dashboard", [inboxTick]);

  const ctxBase = { me: { ...user, ...(meta.data?.user ?? {}), role_label: meta.data?.role_label }, nav, toast: (s: string, tone: "ok" | "err" = "ok") => pushToast(s, tone), live: 0 };
  const toastView = <div className="toasts" role="status">{toasts.map((x) => <div key={x.id} className={`toast toast-${x.tone}`}><Icon n={x.tone === "err" ? "alertOctagon" : x.tone === "crit" ? "siren" : "checkCircle"} s={17} /><span>{x.s}</span><button onClick={() => setToasts((y) => y.filter((z) => z.id !== x.id))} aria-label={t("Schließen")}><Icon n="x" s={14} /></button></div>)}</div>;
  if (totpRequired) {
    const ctx: Ctx = { ...ctxBase, perms: new Set() };
    return <div className="ls ls-solo"><main className="ls-main"><Profile ctx={ctx} onPw={onChangePw} forced /></main>{toastView}</div>;
  }
  if (!meta.data) return <div className="ls ls-solo"><main className="ls-main"><Loading rows={6} /></main></div>;
  const perms = new Set<string>(meta.data.permissions);
  const ctx: Ctx = { ...ctxBase, perms };
  const [route, query] = (() => { const [p, q] = path.split("?"); return [p, new URLSearchParams(q ?? "")]; })();
  const first = ALL_ITEMS.find(([, , , p]) => perms.has(p))?.[0] ?? "/ls/profile";
  let m: RegExpMatchArray | null;
  let page;
  const r = route === "/ls" || route === "/leitstelle" || route === "/ls/" ? first : route;
  if (r === "/ls/dashboard" && perms.has("dashboard.view")) page = <Dashboard ctx={ctx} />;
  else if (r === "/ls/live" && perms.has("live.view")) page = <Live ctx={ctx} query={query} key={path} />;
  else if (r === "/ls/violations" && perms.has("violations.view")) page = <Violations ctx={ctx} />;
  else if ((m = r.match(/^\/ls\/violations\/(\d+)$/)) && perms.has("violations.view")) page = <ViolationDetail ctx={ctx} id={+m[1]} key={m[1]} />;
  else if (r === "/ls/objects" && perms.has("objects.view")) page = <Objects ctx={ctx} />;
  else if ((m = r.match(/^\/ls\/objects\/(\d+)$/)) && perms.has("objects.view")) page = <ObjectDetail ctx={ctx} id={+m[1]} key={m[1]} />;
  else if (r === "/ls/employees" && perms.has("employees.view")) page = <Employees ctx={ctx} query={query} key={path} />;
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
  else {
    // known section without the right: no-permission page; anything else (typo, old bookmark): not-found page
    const known = /^\/ls\/(dashboard|live|violations(\/\d+)?|objects(\/\d+)?|employees(\/\d+)?|shifts(\/\d+)?|incidents|analytics|admins|audit|sessions|settings)$/.test(r);
    page = <div className="pg"><div className="empty empty-page"><div className={`empty-ic ${known ? "empty-ic-danger" : ""}`}><Icon n={known ? "lock" : "search"} s={26} /></div><div className="empty-t">{t(known ? "Keine Berechtigung" : "Seite nicht gefunden")}</div><div className="empty-s">{t(known ? "Für diesen Bereich fehlt Ihnen die Berechtigung. Wenden Sie sich an einen Super Admin." : "Diese Adresse gibt es nicht (mehr). Prüfen Sie den Link.")}</div><button className="btn btn-secondary" onClick={() => nav(first)}><Icon n="arrowRight" s={16} />{t("Zur Startseite")}</button></div></div>;
  }
  const n = unread.data?.unread ?? 0;
  const cur = ALL_ITEMS.find(([p]) => r.startsWith(p));
  const critN = (crit.data?.cards.critical ?? 0), overN = (crit.data?.cards.overdue ?? 0);
  const me = ctx.me;
  const myName = [me.first_name, me.last_name].filter(Boolean).join(" ") || me.username;

  return (
    <div className={`ls ${menu ? "nav-open" : ""} ${collapsed === "1" ? "side-c" : ""}`}>
      <aside className="side" aria-label={t("Navigation")}>
        <div className="side-brand">
          <img src="/brand/shield.webp" alt="" />
          <div className="side-brand-t"><b>LION</b><span>SECURITY</span></div>
          <button className="icon-btn side-collapse" onClick={() => setCollapsed(collapsed === "1" ? "0" : "1")} aria-label={t("Seitenleiste ein-/ausklappen")}><Icon n={collapsed === "1" ? "chevronRight" : "chevronLeft"} s={16} /></button>
        </div>
        <nav className="side-nav">
          {NAV.map((g) => {
            const items = g.items.filter(([, , , p]) => perms.has(p));
            if (!items.length) return null;
            return <div key={g.group} className="side-grp"><div className="side-grp-t">{t(g.group)}</div>
              {items.map(([p, l, ic]) => {
                const badge = p === "/ls/live" && overN ? overN : p === "/ls/employees" && crit.data?.cards.pending_approval ? crit.data.cards.pending_approval : 0;
                return <a key={p} href={"#" + p} className={r.startsWith(p) ? "on" : ""} onClick={() => setMenu(false)} title={t(l)}>
                  <Icon n={ic} s={18} /><span>{t(l)}</span>{badge > 0 && <b className={`side-badge ${p === "/ls/live" && critN ? "crit" : ""}`}>{badge}</b>}
                </a>;
              })}
            </div>;
          })}
        </nav>
        <div className="side-foot">
          <div className={`rt rt-${rt}`}><i />{rt === "open" ? t("Live verbunden") : rt === "connecting" ? t("Verbinde…") : t("Aktualisierung alle 15 s")}</div>
          <a className="side-me" href="#/ls/profile" title={t("Profil & Sicherheit")}><Avatar name={myName} size="sm" tone={me.admin_role === "super_admin" ? "gold" : undefined} /><span><b>{myName}</b><small>{t(me.role_label ?? "")}</small></span></a>
        </div>
      </aside>
      <div className="ls-body">
        <header className="topbar">
          <button className="icon-btn ls-burger" aria-label={t("Menü")} onClick={() => setMenu(!menu)}><Icon n="menu" s={20} /></button>
          <div className="crumbs">{cur ? <><span>{t(cur.group)}</span><Icon n="chevronRight" s={14} /><b>{t(cur[1])}</b></> : <b>{t(r === "/ls/profile" ? "Profil & Sicherheit" : r === "/ls/notifications" ? "Benachrichtigungen" : "Lion Security")}</b>}</div>
          <button className="search-trigger" onClick={() => setCmd(true)}><Icon n="search" s={16} /><span>{t("Suchen…")}</span><kbd>⌘K</kbd></button>
          <div className="topbar-r">
            {critN > 0 && <button className="crit-pill" onClick={() => nav("/ls/live?f=critical")}><Icon n="siren" s={15} />{critN}</button>}
            <LangMenu />
            <div className="pop-wrap">
              <button className="icon-btn icon-btn-box bell" aria-label={t("Benachrichtigungen")} onClick={() => setBell(!bell)}><Icon n="bell" s={18} />{n > 0 && <b>{n > 99 ? "99+" : n}</b>}</button>
              {bell && <><div className="pop-ov" onClick={() => setBell(false)} /><Notifications ctx={ctx} compact onPick={() => setBell(false)} /></>}
            </div>
            <ProfileMenu ctx={ctx} name={myName} onLogout={onLogout} />
          </div>
        </header>
        <main className="ls-main"><div className="page-in" key={r}>{page}</div></main>
      </div>
      {menu && <div className="nav-ov" onClick={() => setMenu(false)} />}
      {cmd && <CommandPalette nav={nav} perms={perms} onClose={() => setCmd(false)} />}
      {toastView}
    </div>
  );
}

function LangMenu() {
  useLang();
  const [open, setOpen] = useState(false);
  useOverlay(() => setOpen(false), { active: open, lock: false });
  const cur = LANGS.find((l) => l.code === getLang())!;
  return (
    <div className="pop-wrap">
      <button className="lang-btn" onClick={() => setOpen(!open)} aria-label={t("Sprache")} aria-expanded={open}><Icon n="globe" s={16} />{cur.short}</button>
      {open && <><div className="pop-ov" onClick={() => setOpen(false)} /><div className="dd-menu dd-right" ref={fitMenu}>
        {LANGS.map((l) => <button key={l.code} className={l.code === cur.code ? "on" : ""} onClick={() => { setLang(l.code); setOpen(false); }}><b className="lang-code">{l.short}</b><span><b>{l.label}</b></span>{l.code === cur.code && <Icon n="check" s={15} />}</button>)}
      </div></>}
    </div>
  );
}

function ProfileMenu({ ctx, name, onLogout }: { ctx: Ctx; name: string; onLogout: () => void }) {
  useLang();
  const [open, setOpen] = useState(false);
  useOverlay(() => setOpen(false), { active: open, lock: false });
  const me = ctx.me;
  return (
    <div className="pop-wrap">
      <button className="me-btn" onClick={() => setOpen(!open)} aria-expanded={open}><Avatar name={name} size="sm" tone={me.admin_role === "super_admin" ? "gold" : undefined} /><span className="me-n"><b>{name}</b><small>{t(me.role_label ?? "")}</small></span><Icon n="chevronDown" s={14} /></button>
      {open && <><div className="pop-ov" onClick={() => setOpen(false)} /><div className="dd-menu dd-right" ref={fitMenu}>
        <div className="dd-head"><Avatar name={name} tone={me.admin_role === "super_admin" ? "gold" : undefined} /><span><b>{name}</b><small className="mono">{me.username}</small></span></div>
        <a href="#/ls/profile" onClick={() => setOpen(false)}><Icon n="user" s={16} /><span><b>{t("Profil & Sicherheit")}</b></span></a>
        <a href="#/ls/notifications" onClick={() => setOpen(false)}><Icon n="bell" s={16} /><span><b>{t("Benachrichtigungen")}</b></span></a>
        <button className="dd-danger" onClick={onLogout}><Icon n="logout" s={16} /><span><b>{t("Abmelden")}</b></span></button>
      </div></>}
    </div>
  );
}

/** Befehlspalette (⌘K / Strg+K): Seiten springen + Suche nach Mitarbeitern, Objekten, Verstößen. */
function CommandPalette({ nav, perms, onClose }: { nav: (p: string) => void; perms: Set<string>; onClose: () => void }) {
  useLang();
  useOverlay(onClose);
  const [q, setQ] = useState(""); const [res, setRes] = useState<any[]>([]); const [sel, setSel] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    setSel(0);
    if (q.trim().length < 2) { setRes([]); return; }
    const my = ++seq.current;
    const tm = setTimeout(() => api("GET", "/api/admin/search?q=" + encodeURIComponent(q)).then((r: any) => { if (my === seq.current) setRes(r.results); }).catch(() => {}), 180);
    return () => clearTimeout(tm);
  }, [q]);
  const pages = ALL_ITEMS.filter(([, l, , p]) => perms.has(p) && (!q || t(l).toLowerCase().includes(q.toLowerCase())));
  const items = [
    ...res.map((r) => ({ icon: r.kind === "employee" ? "user" : r.kind === "object" ? "objects" : "violation", title: r.title, sub: r.sub, to: r.kind === "employee" ? `/ls/employees/${r.id}` : r.kind === "object" ? `/ls/objects/${r.id}` : `/ls/violations/${r.id}`, kind: r.kind === "employee" ? "Mitarbeiter" : r.kind === "object" ? "Objekt" : "Verstoß" })),
    ...pages.map(([p, l, ic]) => ({ icon: ic, title: t(l), sub: "", to: p, kind: "Seite" })),
  ];
  const go = (i: number) => { const it = items[i]; if (it) { onClose(); nav(it.to); } };
  return createPortal(
    <div className="modal-ov cmd-ov" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="cmd" role="dialog" aria-label={t("Suchen")}>
        <div className="cmd-in"><Icon n="search" s={18} /><input autoFocus placeholder={t("Name, Telefon, LS-0001, Objekt, V-00001 oder Seite…")} value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 1)); } if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); } if (e.key === "Enter") go(sel); }} /><kbd>Esc</kbd></div>
        <ul className="cmd-list">
          {items.map((it, i) => <li key={i} className={i === sel ? "on" : ""} onMouseEnter={() => setSel(i)} onClick={() => go(i)}><span className="cmd-ic"><Icon n={it.icon} s={16} /></span><span className="cmd-t"><b>{it.title}</b>{it.sub && <small>{it.sub}</small>}</span><span className="cmd-k">{t(it.kind)}</span></li>)}
          {!items.length && <li className="cmd-empty">{t("Keine Treffer.")}</li>}
        </ul>
        <div className="cmd-f"><span><kbd>↑</kbd><kbd>↓</kbd> {t("auswählen")}</span><span><kbd>↵</kbd> {t("öffnen")}</span></div>
      </div>
    </div>, document.body
  );
}
