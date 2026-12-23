// Lion Security – visual stability audit.
// Every page × 5 screen sizes: horizontal overflow, elements outside the screen, icons outside their buttons,
// layout shift during loading (CLS), console errors; every primary dialog: inside the screen, page scroll locked/restored.
// Run: node tests/e2e/audit.mjs   → report in /tmp/audit.json, screenshots in /tmp/audit/
import { chromium } from "playwright";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const dataDir = mkdtempSync(join(tmpdir(), "lion-audit-"));
mkdirSync("/tmp/audit", { recursive: true });
const PORT = 19000 + Math.floor(Math.random() * 1000);
const B = `http://localhost:${PORT}`;
const env = { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), DEMO_MODE: "1", TEST_TIME_CONTROL: "1", NODE_ENV: "test" };
spawnSync("bun", ["run", "scripts/seed-demo.ts"], { cwd: root, env, stdio: "ignore" });
const server = spawn("bun", ["run", "server/index.ts"], { cwd: root, env, stdio: ["ignore", "pipe", "inherit"] });
await new Promise((r) => server.stdout.on("data", (d) => String(d).includes("läuft") && r()));
const stop = () => { try { server.kill(); } catch {} };
process.on("exit", stop);
process.on("uncaughtException", (e) => { console.error(e); stop(); process.exit(1); });

const ALL_SIZES = [[320, 568, true], [390, 844, true], [768, 1024, true], [1024, 768, false], [1440, 900, false]];
const SIZES = process.env.AUDIT_SIZES ? ALL_SIZES.filter((s) => process.env.AUDIT_SIZES.split(",").includes(String(s[0]))) : ALL_SIZES;
const LS_PAGES = ["/ls/dashboard", "/ls/live", "/ls/violations", "/ls/incidents", "/ls/employees", "/ls/objects", "/ls/shifts", "/ls/analytics", "/ls/admins", "/ls/audit", "/ls/sessions", "/ls/settings", "/ls/notifications", "/ls/profile"];
const G_PAGES = ["/", "/schichten", "/meldungen", "/meldung/neu", "/benachrichtigungen", "/statistik", "/posteingang", "/passwort"];
const LANGS = (process.env.AUDIT_LANGS ?? "ru").split(",");
const findings = [];
const add = (f) => { findings.push(f); };

const browser = await chromium.launch({ channel: "chromium" });

async function ctxFor(w, h, mobile, lang) {
  const c = await browser.newContext({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile, locale: "de-DE", timezoneId: "Europe/Berlin" });
  await c.addInitScript((l) => {
    try { localStorage.setItem("ls_lang", l); } catch {}
    window.__cls = 0; window.__shifts = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (!e.hadRecentInput && e.value > 0.001) {
        window.__cls += e.value;
        window.__shifts.push({ v: +e.value.toFixed(4), n: (e.sources || []).map((s) => s.node && (s.node.className || s.node.nodeName)).filter(Boolean).slice(0, 3).join(" | ") });
      }
    }).observe({ type: "layout-shift", buffered: true });
  }, lang);
  return c;
}
async function login(page, user) {
  await page.goto(B + "/");
  const r = await page.evaluate(async (u) => (await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json", "x-prosafe": "1" }, body: JSON.stringify({ login: u, password: "Demo-Passwort-2026" }) })).status, user);
  if (r !== 200) throw new Error("login " + user + " " + r);
  await page.reload(); await page.waitForTimeout(800);
}

// geometry probe executed in the page
// W = the device's real screen width. On phones a too-wide page makes the browser zoom the whole layout out,
// so innerWidth itself grows – measuring against it would hide exactly that defect.
const PROBE = (W) => {
  const out = { hOverflow: 0, zoomedOut: innerWidth - W, off: [], icons: [] };
  out.hOverflow = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - W;
  // only real scroll containers (tables, chip rows) may hold content wider than the screen;
  // content cut off by overflow:hidden is exactly the "element runs off the screen" defect
  const clipped = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll)/.test(s.overflowX)) return true; } return false; };
  const decorative = (el) => el.closest("[aria-hidden='true'], .glow, .auth-hero, .kpi-glow") || getComputedStyle(el).pointerEvents === "none";
  const desc = (el) => `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}.${String(el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className).trim().split(/\s+/).slice(0, 2).join(".")} "${(el.innerText || el.getAttribute("aria-label") || "").trim().slice(0, 30)}"`;
  for (const el of document.querySelectorAll("body *")) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const s = getComputedStyle(el);
    if (s.visibility === "hidden" || s.display === "none" || +s.opacity === 0) continue;
    if ((r.right > W + 1 || r.left < -1) && !clipped(el) && !decorative(el) && s.position !== "fixed") out.off.push(desc(el) + ` [${Math.round(r.left)}..${Math.round(r.right)}]`);
    if (el.tagName === "svg" && el.parentElement) {
      const pr = el.parentElement.getBoundingClientRect(); const ps = getComputedStyle(el.parentElement);
      if (/hidden/.test(ps.overflow)) continue;
      if (pr.width && (r.left < pr.left - 1 || r.right > pr.right + 1 || r.top < pr.top - 1 || r.bottom > pr.bottom + 1)) out.icons.push(desc(el.parentElement));
    }
  }
  out.off = out.off.slice(0, 6); out.icons = [...new Set(out.icons)].slice(0, 6);
  return out;
};

async function audit(page, where, size, lang, errs) {
  await page.waitForTimeout(1600);
  const g = await page.evaluate(PROBE, page.viewportSize().width);
  const cls = await page.evaluate(() => ({ cls: +window.__cls.toFixed(4), shifts: window.__shifts.slice(0, 4) }));
  const base = { where, size: size.join("x"), lang };
  if (g.zoomedOut > 1) add({ ...base, kind: "page-zoomed-out", detail: `layout ${g.zoomedOut}px wider than screen`, off: g.off });
  else if (g.hOverflow > 1) add({ ...base, kind: "horizontal-scroll", detail: `${g.hOverflow}px`, off: g.off });
  else if (g.off.length) add({ ...base, kind: "off-screen", detail: g.off });
  if (g.icons.length) add({ ...base, kind: "icon-overflow", detail: g.icons });
  if (cls.cls > 0.02) add({ ...base, kind: "layout-shift", detail: cls });
  if (errs.length) add({ ...base, kind: "console", detail: errs.splice(0) });
  await page.evaluate(() => { window.__cls = 0; window.__shifts = []; });
}

// open each primary action / menu and check the dialog
async function dialogs(page, where, size, lang) {
  const triggers = await page.locator(".pg-actions .btn-primary, .pg-actions .btn:not(.btn-primary)").all();
  for (const t of triggers.slice(0, 3)) {
    if (!(await t.isVisible())) continue;
    const label = (await t.innerText()).trim().slice(0, 30);
    await page.evaluate(() => window.scrollTo(0, 120));
    const y0 = await page.evaluate(() => scrollY);
    await t.click().catch(() => {});
    await page.waitForTimeout(450);
    const m = page.locator(".modal, .dropdown-menu, .menu-pop").last();
    if (!(await m.count()) || !(await m.isVisible())) continue;
    const r = await m.boundingBox(); const vp = page.viewportSize();
    const base = { where: where + " › " + label, size: size.join("x"), lang };
    if (r && (r.x < -1 || r.y < -1 || r.x + r.width > vp.width + 1 || r.y + r.height > vp.height + 1)) add({ ...base, kind: "dialog-off-screen", detail: r });
    const inner = await m.evaluate((el) => { const b = el.querySelector(".modal-body"); return b ? { sh: b.scrollHeight, ch: b.clientHeight, ov: getComputedStyle(b).overflowY } : null; });
    if (inner && inner.sh > inner.ch + 2 && !/(auto|scroll)/.test(inner.ov)) add({ ...base, kind: "dialog-content-cut", detail: inner });
    const locked = await page.evaluate(() => { const y = scrollY; window.scrollBy(0, 300); const moved = scrollY !== y; window.scrollTo(0, y); return { moved, overflow: getComputedStyle(document.body).overflow }; });
    const isModal = await page.locator(".modal-ov").count();
    if (isModal && locked.moved) add({ ...base, kind: "page-scrolls-under-dialog", detail: locked });
    await page.keyboard.press("Escape"); await page.waitForTimeout(350);
    if (isModal && (await page.locator(".modal-ov").count())) { add({ ...base, kind: "dialog-no-escape" }); await page.mouse.click(5, 5); await page.waitForTimeout(300); }
    const y1 = await page.evaluate(() => scrollY);
    if (Math.abs(y1 - y0) > 2) add({ ...base, kind: "scroll-not-restored", detail: { y0, y1 } });
  }
}

for (const lang of LANGS) for (const size of SIZES) {
  const [w, h, mobile] = size;
  // Leitstelle
  const c = await ctxFor(w, h, mobile, lang); const p = await c.newPage(); const errs = [];
  p.on("pageerror", (e) => errs.push("pageerror: " + e.message));
  p.on("console", (m) => { if (m.type() === "error" && !/401|WebSocket/.test(m.text())) errs.push(m.text().slice(0, 160)); });
  await login(p, "demo.leitstelle");
  for (const path of LS_PAGES) {
    await p.goto(B + "/#" + path);
    await audit(p, path, size, lang, errs);
    if (w === 390 || w === 1440) await p.screenshot({ path: `/tmp/audit/${lang}-${w}${path.replaceAll("/", "_")}.png` });
    await dialogs(p, path, size, lang);
  }
  // topbar popovers
  for (const sel of [".topbar-r .icon-btn[aria-label]", ".prof-btn, .topbar-r .user-btn"]) {
    const b = p.locator(sel).first();
    if (await b.count() && await b.isVisible()) {
      await b.click(); await p.waitForTimeout(400);
      const pop = p.locator(".pop, .popover, .dropdown-menu").last();
      if (await pop.count() && await pop.isVisible()) {
        const r = await pop.boundingBox(); const vp = p.viewportSize();
        if (r && (r.x < -1 || r.x + r.width > vp.width + 1 || r.y + r.height > vp.height + 1)) add({ where: "topbar " + sel, size: size.join("x"), lang, kind: "popover-off-screen", detail: r });
      }
      await p.mouse.click(Math.round(w / 2), h - 8); await p.waitForTimeout(300);
      if (await p.locator(".pop-ov").count()) { add({ where: "topbar " + sel, size: size.join("x"), lang, kind: "popover-no-outside-close" }); await p.keyboard.press("Escape"); await p.waitForTimeout(200); }
    }
  }
  if (w <= 1024) {
    const burger = p.locator(".topbar .icon-btn").first();
    if (await burger.count() && await burger.isVisible()) {
      await burger.click(); await p.waitForTimeout(400);
      if (await p.locator(".nav-ov").count()) {
        const lock = await p.evaluate(() => document.documentElement.classList.contains("scroll-lock"));
        if (!lock) add({ where: "mobile sidebar", size: size.join("x"), lang, kind: "drawer-no-scroll-lock" });
        await p.keyboard.press("Escape"); await p.waitForTimeout(300);
        if (await p.locator(".nav-ov").count()) { add({ where: "mobile sidebar", size: size.join("x"), lang, kind: "drawer-no-escape" }); await p.locator(".nav-ov").click({ force: true }); }
      }
    }
  }
  await c.close();
  // guard
  const gc = await ctxFor(w, h, mobile, lang); const g = await gc.newPage(); const gerrs = [];
  g.on("pageerror", (e) => gerrs.push("pageerror: " + e.message));
  g.on("console", (m) => { if (m.type() === "error" && !/401|WebSocket/.test(m.text())) gerrs.push(m.text().slice(0, 160)); });
  const who = `demo.wache${(SIZES.indexOf(size) % 3) + 1}`;
  await login(g, who);
  await g.goto(B + "/"); await audit(g, "guard:start", size, lang, gerrs);
  // start a shift through the API so the active screen is audited too
  const sites = await g.evaluate(async () => (await (await fetch("/api/sites", { headers: { "x-prosafe": "1" } })).json()));
  const list = sites.sites ?? sites;
  const free = Array.isArray(list) ? list.find((s) => !s.occupied && !s.is_group && (s.selectable ?? true)) : null;
  const cur = await g.evaluate(async () => (await (await fetch("/api/shift/current", { headers: { "x-prosafe": "1" } })).json()).shift);
  if (free && !cur) await g.evaluate(async (id) => fetch("/api/shift/start", { method: "POST", headers: { "content-type": "application/json", "x-prosafe": "1" }, body: JSON.stringify({ site_id: id, shift_type: "day", worker_name: "Wache Test", worker_phone: "0151 1234567" }) }), free.id);
  for (const path of G_PAGES) {
    await g.goto(B + "/#" + path);
    await audit(g, "guard:" + path, size, lang, gerrs);
    if (w === 390 || w === 320) await g.screenshot({ path: `/tmp/audit/${lang}-${w}-guard${path.replaceAll("/", "_")}.png` });
  }
  await g.goto(B + "/"); await g.waitForTimeout(800);
  const menu = g.locator(".appbar .icon-btn").last();
  if (await menu.count()) {
    await menu.click(); await g.waitForTimeout(450);
    const sh = g.locator(".sheet");
    if (await sh.count()) {
      const r = await sh.boundingBox(); const vp = g.viewportSize();
      if (r && (r.y < -1 || r.y + r.height > vp.height + 1 || r.x < -1 || r.x + r.width > vp.width + 1)) add({ where: "guard menu", size: size.join("x"), lang, kind: "sheet-off-screen", detail: r });
      const inner = await sh.evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight }));
      if (inner.sh > inner.ch + 2) add({ where: "guard menu", size: size.join("x"), lang, kind: "sheet-needs-scroll", detail: inner });
      await g.screenshot({ path: `/tmp/audit/${lang}-${w}-guard-menu.png` });
      await g.keyboard.press("Escape"); await g.waitForTimeout(300);
      if (await g.locator(".sheet").count()) add({ where: "guard menu", size: size.join("x"), lang, kind: "sheet-no-escape" });
    }
  }
  if (gerrs.length) add({ where: "guard", size: size.join("x"), lang, kind: "console", detail: gerrs });
  await gc.close();
  writeFileSync("/tmp/audit.json", JSON.stringify(findings, null, 1));
  console.log(`· ${lang} ${size.join("x")} done (${findings.length} findings so far)`);
}
await browser.close(); stop();
writeFileSync("/tmp/audit.json", JSON.stringify(findings, null, 1));
const byKind = {}; for (const f of findings) byKind[f.kind] = (byKind[f.kind] ?? 0) + 1;
console.log("FINDINGS", JSON.stringify(byKind));
process.exit(0);
