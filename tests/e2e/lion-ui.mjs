// Lion Security – Oberflächen-Test mit echtem Server: Registrierung, Freigabe, Dienst, Überfälligkeit, Verstöße, Rechte.
// Aufruf: node tests/e2e/lion-ui.mjs   (Screenshots nach /tmp/lsshots)
import { chromium } from "playwright";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const dataDir = mkdtempSync(join(tmpdir(), "lion-e2e-"));
mkdirSync("/tmp/lsshots", { recursive: true });
const PORT = 18000 + Math.floor(Math.random() * 1000);
const B = `http://localhost:${PORT}`;
const env = { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), DEMO_MODE: "1", TEST_TIME_CONTROL: "1", NODE_ENV: "test" };
spawnSync("bun", ["run", "scripts/seed-demo.ts"], { cwd: root, env, stdio: "inherit" });
const server = spawn("bun", ["run", "server/index.ts"], { cwd: root, env, stdio: ["ignore", "pipe", "inherit"] });
await new Promise((r) => server.stdout.on("data", (d) => String(d).includes("läuft") && r()));
process.on("exit", () => { try { server.kill(); } catch {} });
process.on("uncaughtException", (e) => { console.error(e); try { server.kill(); } catch {} process.exit(1); });
const fail = (m) => { console.error("FEHLER: " + m); server.kill(); process.exit(1); };
const expect = async (cond, m) => { if (!(await cond)) fail(m); else console.log("✓ " + m); };
const browser = await chromium.launch({ channel: "chromium" });
const errs = [];
const mk = async (w, h, mobile) => {
  const c = await browser.newContext({ viewport: { width: w, height: h }, isMobile: !!mobile, hasTouch: !!mobile, locale: "de-DE", timezoneId: "Europe/Berlin" });
  const p = await c.newPage();
  p.on("pageerror", (e) => errs.push("pageerror: " + e.message));
  p.on("console", (m) => { if (m.type() === "error" && !/401|WebSocket|Failed to load resource/.test(m.text())) errs.push("console: " + m.text()); });
  return p;
};
const shot = (p, n) => p.screenshot({ path: `/tmp/lsshots/${n}.png`, fullPage: false });
const adv = (p, min) => p.evaluate(async (m) => fetch("/api/test/advance", { method: "POST", headers: { "x-prosafe": "1", "content-type": "application/json" }, body: JSON.stringify({ ms: m * 60000 }) }), min);

// 1) Registrierung zweier Mitarbeiter
const regs = [["Lena", "Krause", "0151 11122233", ["HAUS-1"]], ["Tom", "Weber", "0170 4445566", ["HAUS-2", "EINGANG-1"]], ["Mira", "Schulz", "0160 7778899", ["STREIFE-1"]]];
const guards = [];
for (const [f, l, ph, own] of regs) {
  const g = await mk(390, 844, true);
  await g.goto(B + "/");
  await g.getByRole("button", { name: /Mitarbeiter/ }).click();
  await g.getByRole("button", { name: "Konto erstellen" }).click();
  await g.getByLabel("Vorname").fill(f); await g.getByLabel("Nachname").fill(l); await g.getByLabel("Telefon").fill(ph);
  await g.locator('input[autocomplete="new-password"]').first().fill("Sicher-12345"); await g.getByLabel("Passwort wiederholen").fill("Sicher-12345");
  // without an object the form refuses
  await g.getByRole("button", { name: "Registrieren" }).click();
  await g.getByText("Bitte mindestens ein Objekt wählen.").waitFor();
  if (!guards.length) await shot(g, "m00-register-sites");
  for (const code of own) await g.locator(`.reg-sites [data-code="${code}"]`).click();
  await g.getByRole("button", { name: "Registrieren" }).click();
  await g.getByText("Registrierung eingegangen").waitFor();
  guards.push(g);
}
await shot(guards[0], "m01-pending");
await expect(guards[0].getByText("wartet auf Freigabe").isVisible(), "Selbstregistrierung → Warten auf Freigabe");

// 2) Leitstelle
const a = await mk(1440, 900);
await a.goto(B + "/");
await a.getByRole("button", { name: /Leitstelle/ }).waitFor(); await shot(a, "a00-login");
await a.getByRole("button", { name: /Leitstelle/ }).click();
await a.getByLabel("Benutzername").fill("demo.leitstelle"); await a.getByLabel("Passwort", { exact: true }).fill("Demo-Passwort-2026");
await a.getByRole("button", { name: "Anmelden" }).click();
await a.getByRole("heading", { name: "Dashboard" }).waitFor();
await shot(a, "a01-dashboard-empty");
// Freigabe + Zuweisung über die Oberfläche
await a.goto(B + "/#/ls/employees?status=pending");
await a.getByText("Lena Krause").waitFor();
await shot(a, "a02-employees-pending");
// own choice from registration is already assigned; the Leitstelle adds one more each
const plan = { "Lena Krause": ["Haus 5"], "Tom Weber": ["Haus 6"], "Mira Schulz": ["Streife 2"] };
for (const [name, objs] of Object.entries(plan)) {
  await a.goto(B + "/#/ls/employees?status=pending");
  await a.getByText(name).click();
  await a.getByRole("button", { name: /Freigeben/ }).click();
  await a.waitForTimeout(300);
  for (const o of objs) { await a.locator("select").filter({ hasText: "Objekt zuweisen" }).selectOption({ label: o }); await a.waitForTimeout(300); }
}
await shot(a, "a03-employee-detail");
await expect(a.locator(".chip.on", { hasText: "Streife 1" }).isVisible(), "Freigabe und Objekt-Zuweisung über die Oberfläche");

// 3) Mitarbeiter starten Dienst
for (const g of guards) {
  await g.getByRole("button", { name: "Status prüfen" }).click();
  await g.waitForTimeout(500);
  const site = g.locator("button.site").first(); await site.click();
  await g.getByRole("button", { name: /Dienst anmelden ·/ }).click();
  await g.waitForTimeout(600);
}
await shot(guards[1], "m02-active");
await expect(guards[1].getByText("Nächste Meldung in").isVisible(), "Mitarbeiter startet Dienst ohne erneute Namenseingabe");
await adv(a, 13);                    // Lena/Tom/Mira jetzt PENDING
await guards[0].reload(); await guards[0].waitForTimeout(800);
await guards[0].getByRole("button", { name: /Ich bin in Ordnung/ }).first().click().catch(() => errs.push("checkin button not found"));
await guards[0].waitForTimeout(600);
await adv(a, 4);                     // Tom/Mira OVERDUE (17 min)
await a.goto(B + "/#/ls/dashboard"); await a.waitForTimeout(1200);
await shot(a, "a04-dashboard-overdue");
await adv(a, 9);                     // 26 min → CRITICAL
await a.goto(B + "/#/ls/live"); await a.waitForTimeout(1500);
await shot(a, "a05-live-critical");
await expect(a.locator(".lb-critical").count().then((n) => n === 2), "Live-Monitoring: zwei Mitarbeiter CRITICAL, sekundengenau");
await expect(a.locator(".lb-safe, .lb-pending").count().then((n) => n === 1), "Live-Monitoring: Lena nach Meldung nicht überfällig");
await guards[1].reload(); await guards[1].waitForTimeout(800);
await shot(guards[1], "m03-overdue");
await guards[1].locator("button", { hasText: "Ich bin in Ordnung" }).first().click({ force: true, timeout: 5000 }).catch((e) => errs.push("checkin2: " + e.message.slice(0, 200)));
await a.goto(B + "/#/ls/violations"); await a.waitForTimeout(1200);
await shot(a, "a06-violations");
await a.locator("tbody tr").first().click(); await a.waitForTimeout(800);
await a.getByRole("button", { name: "In Prüfung" }).click(); await a.waitForTimeout(500);
await shot(a, "a07-violation-detail");
await expect(a.getByText("Neu → In Prüfung").isVisible().catch(() => false).then(async (v) => v || (await a.locator(".vtimeline").textContent()).includes("In Prüfung")), "Verstoß-Status geändert, Verlauf protokolliert");
// Admin anlegen
await a.goto(B + "/#/ls/admins"); await a.waitForTimeout(600);
await a.getByRole("button", { name: /Administrator anlegen/ }).click();
await a.getByLabel("Benutzername").fill("dispo1"); await a.getByLabel("Vorname").fill("Sven"); await a.getByLabel("Nachname").fill("Albers");
await a.getByLabel("Startpasswort").fill("Start-Passwort-1");
await a.locator(".role-opt", { hasText: "Dispatcher" }).click();
await shot(a, "a08-admin-editor");
await a.locator(".modal").getByRole("button", { name: "Speichern" }).click(); await a.waitForTimeout(600);
await shot(a, "a09-admins");
await expect(a.getByText("Sven Albers").isVisible(), "Administrator mit Rolle Dispatcher angelegt");
for (const [path, n] of [["/ls/objects", "a10-objects"], ["/ls/shifts", "a11-shifts"], ["/ls/analytics", "a12-analytics"], ["/ls/audit", "a13-audit"], ["/ls/sessions", "a14-sessions"], ["/ls/settings", "a15-settings"], ["/ls/notifications", "a16-notifications"], ["/ls/profile", "a17-profile"]]) {
  await a.goto(B + "/#" + path); await a.waitForTimeout(1000); await shot(a, n);
}
await a.goto(B + "/#/ls/objects"); await a.waitForTimeout(600); await a.locator(".obj").first().click(); await a.waitForTimeout(800); await shot(a, "a18-object-detail");
await a.goto(B + "/#/ls/dashboard"); await a.waitForTimeout(800);
await a.locator(".bell").click(); await a.waitForTimeout(500); await shot(a, "a19-bell");
await a.keyboard.press("Escape");
await a.locator(".search-trigger").click(); await a.locator(".cmd-in input").fill("LS-000"); await a.waitForTimeout(600); await shot(a, "a20-search"); await a.keyboard.press("Escape");
// Sprachen: jede Seite einmal auf Russisch und Englisch prüfen – keine deutschen Reste in der Navigation
const setLang = async (p, label) => { await p.locator(".lang-btn").click(); await p.locator(".dd-menu button", { hasText: label }).click(); await p.waitForTimeout(300); };
await setLang(a, "Русский");
for (const [path, n] of [["/ls/dashboard", "r01-dashboard"], ["/ls/live", "r02-live"], ["/ls/violations", "r03-violations"], ["/ls/employees", "r04-employees"], ["/ls/objects", "r05-objects"], ["/ls/shifts", "r06-shifts"], ["/ls/analytics", "r07-analytics"], ["/ls/admins", "r08-admins"], ["/ls/audit", "r09-audit"], ["/ls/sessions", "r10-sessions"], ["/ls/settings", "r11-settings"], ["/ls/profile", "r12-profile"], ["/ls/incidents", "r13-incidents"], ["/ls/notifications", "r14-notifications"]]) {
  await a.goto(B + "/#" + path); await a.waitForTimeout(900); await shot(a, n);
  const side = await a.locator(".side-nav").textContent();
  if (/Verstöße|Mitarbeiter|Schichten|Einstellungen/.test(side)) fail("Deutsche Navigation trotz Russisch auf " + path);
}
await expect(a.locator(".side-nav").textContent().then((s) => s.includes("Мониторинг") && s.includes("Нарушения")), "Russisch: Navigation übersetzt");
await setLang(a, "English");
await a.goto(B + "/#/ls/live"); await a.waitForTimeout(800); await shot(a, "a21-live-en");
await expect(a.locator(".side-nav").textContent().then((s) => s.includes("Live monitoring") && s.includes("Violations")), "Englisch: Navigation übersetzt");
await setLang(a, "Deutsch");
// Mobil Leitstelle
const am = await mk(390, 844, true);
await am.goto(B + "/"); await am.getByRole("button", { name: /Leitstelle/ }).click();
await am.getByLabel("Benutzername").fill("demo.leitstelle"); await am.getByLabel("Passwort", { exact: true }).fill("Demo-Passwort-2026"); await am.getByRole("button", { name: "Anmelden" }).click();
await am.waitForTimeout(1200); await shot(am, "a22-mobile-dashboard");
// Mitarbeiter-Statistik
await guards[0].goto(B + "/#/statistik"); await guards[0].waitForTimeout(800); await shot(guards[0], "m04-stats");
// Mitarbeiter-App auf Russisch
await guards[2].evaluate(() => localStorage.setItem("ls_lang", "ru")); await guards[2].goto(B + "/"); await guards[2].waitForTimeout(1200); await shot(guards[2], "m05-active-ru");
await expect(guards[2].getByText("Я в порядке").first().isVisible(), "Mitarbeiter-App auf Russisch");
await guards[2].locator(".alarm-link").last().click().catch(() => {}); await guards[2].waitForTimeout(300); await shot(guards[2], "m07-active-ru-hidden");
await guards[2].locator(".appbar .icon-btn").last().click(); await guards[2].waitForTimeout(400); await shot(guards[2], "m06-menu-ru"); await guards[2].keyboard.press("Escape");
// Tablet
const tab = await mk(820, 1180, true);
await tab.goto(B + "/"); await tab.getByRole("button", { name: /Leitstelle/ }).click();
await tab.getByLabel("Benutzername").fill("demo.leitstelle"); await tab.getByLabel("Passwort", { exact: true }).fill("Demo-Passwort-2026"); await tab.getByRole("button", { name: "Anmelden" }).click();
await tab.waitForTimeout(1500); await shot(tab, "t01-tablet-dashboard");
await tab.goto(B + "/#/ls/employees"); await tab.waitForTimeout(900); await shot(tab, "t02-tablet-employees");
// Startseite auf Russisch (Desktop)
const lp = await mk(1440, 900); await lp.goto(B + "/"); await lp.evaluate(() => localStorage.setItem("ls_lang", "ru")); await lp.reload(); await lp.getByRole("button", { name: /Диспетчерская|Leitstelle/ }).first().waitFor(); await lp.waitForTimeout(400); await shot(lp, "r00-login");
// Dispatcher sieht keine Verwaltung
const d = await mk(1280, 800);
await d.goto(B + "/"); await d.getByRole("button", { name: /Leitstelle/ }).click();
await d.getByLabel("Benutzername").fill("dispo1"); await d.getByLabel("Passwort", { exact: true }).fill("Start-Passwort-1"); await d.getByRole("button", { name: "Anmelden" }).click();
await d.getByLabel("Aktuelles Passwort").fill("Start-Passwort-1"); await d.getByLabel(/Neues Passwort/).fill("Dispo-Passwort-77"); await d.getByLabel("Wiederholen").fill("Dispo-Passwort-77");
await d.getByRole("button", { name: "Speichern" }).click();
await d.getByRole("heading", { name: "Dashboard" }).waitFor();
await expect(d.locator(".side").textContent().then((s) => !s.includes("Administratoren") && !s.includes("Admin-Journal") && s.includes("Live-Monitoring")), "Dispatcher: Verwaltung ausgeblendet (Server prüft zusätzlich)");
await d.goto(B + "/#/ls/admins"); await d.waitForTimeout(500);
await expect(d.getByText("Keine Berechtigung", { exact: true }).isVisible(), "Dispatcher: Direktaufruf /ls/admins gesperrt");
const real = errs.filter((e) => !e.includes("navigator.vibrate"));
for (const e of real) console.log("  JS: " + e);
await expect(real.length === 0, "Keine JavaScript-Fehler" + (real.length ? ": " + real.join(" | ") : ""));
await browser.close();
server.kill();
console.log("Alle Oberflächen-Prüfungen bestanden.");
