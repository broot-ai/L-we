// Lion Security – stability checks for dialogs, double clicks and session expiry.
// Run: node tests/e2e/stability.mjs
import { chromium } from "playwright";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const dataDir = mkdtempSync(join(tmpdir(), "lion-stab-"));
const PORT = 20000 + Math.floor(Math.random() * 1000);
const B = `http://localhost:${PORT}`;
const env = { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), DEMO_MODE: "1", NODE_ENV: "test" };
spawnSync("bun", ["run", "scripts/seed-demo.ts"], { cwd: root, env, stdio: "ignore" });
const server = spawn("bun", ["run", "server/index.ts"], { cwd: root, env, stdio: ["ignore", "pipe", "inherit"] });
await new Promise((r) => server.stdout.on("data", (d) => String(d).includes("läuft") && r()));
const stop = () => { try { server.kill(); } catch {} };
process.on("exit", stop);
let failed = 0;
const check = (ok, m) => { console.log((ok ? "✓ " : "✗ ") + m); if (!ok) failed++; };

const browser = await chromium.launch({ channel: "chromium" });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 700 }, locale: "de-DE" });
const p = await ctx.newPage();
const errs = []; p.on("pageerror", (e) => errs.push(e.message));
await p.goto(B + "/");
await p.evaluate(async () => fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json", "x-prosafe": "1" }, body: JSON.stringify({ login: "demo.leitstelle", password: "Demo-Passwort-2026" }) }));
await p.reload(); await p.waitForTimeout(800);

// 1) nested dialogs: admin editor → password dialog; Escape closes only the top one
await p.goto(B + "/#/ls/admins"); await p.waitForTimeout(1000);
// create a second admin to edit (own card cannot reset own password in some roles)
await p.evaluate(async () => fetch("/api/admin/admins", { method: "POST", headers: { "content-type": "application/json", "x-prosafe": "1" }, body: JSON.stringify({ username: "stab.admin", first_name: "Stab", last_name: "Admin", role: "dispatcher", password: "Stabil-Passwort-2026" }) }));
await p.reload(); await p.waitForTimeout(1200);
await p.locator(".admin-card", { hasText: "Stab Admin" }).click(); await p.waitForTimeout(400);
check(await p.locator(".modal").count() === 1, "Admin-Editor öffnet als Dialog");
await p.getByRole("button", { name: "Passwort zurücksetzen" }).click(); await p.waitForTimeout(400);
check(await p.locator(".modal").count() === 2, "Passwort-Dialog öffnet über dem Editor");
check(await p.evaluate(() => document.documentElement.classList.contains("scroll-lock")), "Seite unter dem Dialog gesperrt");
await p.keyboard.press("Escape"); await p.waitForTimeout(350);
check(await p.locator(".modal").count() === 1, "Escape schließt nur den obersten Dialog");
await p.keyboard.press("Escape"); await p.waitForTimeout(350);
check(await p.locator(".modal").count() === 0, "zweites Escape schließt den Editor");
check(!(await p.evaluate(() => document.documentElement.classList.contains("scroll-lock"))), "Seitensperre nach dem Schließen aufgehoben");

// 2) double click on a saving button sends exactly one request
await p.locator(".admin-card", { hasText: "Stab Admin" }).click(); await p.waitForTimeout(300);
await p.getByRole("button", { name: "Passwort zurücksetzen" }).click(); await p.waitForTimeout(300);
let posts = 0;
p.on("request", (r) => { if (r.method() === "POST" && r.url().includes("/password")) posts++; });
await p.route("**/api/admin/admins/*/password", async (route) => { await new Promise((r) => setTimeout(r, 600)); await route.continue(); });
const save = p.locator(".modal").last().getByRole("button", { name: "Speichern" });
await save.dblclick(); await save.click({ force: true }).catch(() => {});
await p.waitForTimeout(1400);
check(posts === 1, `Doppelklick auf „Speichern“ sendet genau 1 Anfrage (gesendet: ${posts})`);
await p.unroute("**/api/admin/admins/*/password");
while (await p.locator(".modal").count()) { await p.keyboard.press("Escape"); await p.waitForTimeout(250); }

// 3) page scroll position survives opening/closing a dialog
await p.setViewportSize({ width: 1280, height: 480 });
await p.goto(B + "/#/ls/settings"); await p.waitForTimeout(1200);
await p.evaluate(() => window.scrollTo(0, 400)); const y0 = await p.evaluate(() => scrollY);
await p.keyboard.press("Control+k"); await p.waitForTimeout(300);
const yA = await p.evaluate(() => scrollY);
await p.mouse.move(640, 60); await p.mouse.wheel(0, 600); await p.waitForTimeout(500);
const yOpen = [yA, await p.evaluate(() => scrollY)];
await p.keyboard.press("Escape"); await p.waitForTimeout(300);
const y1 = await p.evaluate(() => scrollY);
check(y0 > 0 && yOpen[0] === yOpen[1], `Seite scrollt nicht unter der Suche (${yOpen})`);
check(Math.abs(y1 - y0) < 2, `Scrollposition nach dem Schließen erhalten (${y0} → ${y1})`);

// 4) popover closes on a tap outside
await p.setViewportSize({ width: 390, height: 800 });
await p.goto(B + "/#/ls/dashboard"); await p.waitForTimeout(900);
await p.locator(".lang-btn").click(); await p.waitForTimeout(250);
const menu = await p.locator(".dd-menu").boundingBox();
check(!!menu && menu.x >= 0 && menu.x + menu.width <= 390, "Sprachmenü passt auf das Handy");
await p.mouse.click(200, 600); await p.waitForTimeout(250);
check(await p.locator(".dd-menu").count() === 0, "Menü schließt bei Tippen außerhalb");

// 5) session ended elsewhere → login screen explains why
await p.evaluate(async () => fetch("/api/auth/logout", { method: "POST", headers: { "x-prosafe": "1" } }));
await p.goto(B + "/#/ls/employees"); await p.waitForTimeout(1500);
check(await p.getByText("Ihre Sitzung ist abgelaufen").isVisible().catch(() => false), "abgelaufene Sitzung → Hinweis auf der Anmeldeseite");

check(errs.length === 0, "keine JavaScript-Fehler" + (errs.length ? ": " + errs.join(" | ") : ""));
await browser.close(); stop();
console.log(failed ? `${failed} Prüfung(en) fehlgeschlagen.` : "Alle Stabilitäts-Prüfungen bestanden.");
process.exit(failed ? 1 : 0);
