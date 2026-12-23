// Lion Security – PWA check: manifest, icons, service worker, Chrome installability, Leitstelle push panel.
// Run: node tests/e2e/pwa.mjs
import { chromium } from "playwright";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync } from "node:fs"; import { tmpdir } from "node:os"; import { join, resolve, dirname } from "node:path"; import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const dataDir = mkdtempSync(join(tmpdir(), "lion-pwa-")); mkdirSync("/tmp/pwa", { recursive: true });
const PORT = 21000 + Math.floor(Math.random() * 1000); const B = `http://localhost:${PORT}`;
const env = { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), DEMO_MODE: "1", NODE_ENV: "test" };
spawnSync("bun", ["run", "scripts/seed-demo.ts"], { cwd: root, env, stdio: "ignore" });
const server = spawn("bun", ["run", "server/index.ts"], { cwd: root, env, stdio: ["ignore", "pipe", "inherit"] });
await new Promise((r) => server.stdout.on("data", (d) => String(d).includes("läuft") && r()));
process.on("exit", () => server.kill());
let failed = 0; const check = (ok, m) => { console.log((ok ? "✓ " : "✗ ") + m); if (!ok) failed++; };

// a persistent (non-incognito) profile – Chrome never offers installation in incognito windows
const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "lion-pwa-profile-")), { channel: "chromium", viewport: { width: 1280, height: 860 } });
const b = ctx;
const p = ctx.pages()[0] ?? await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
await p.goto(B + "/"); await p.waitForTimeout(1500);

// manifest + icons
const man = await p.evaluate(async () => (await fetch("/manifest.webmanifest")).json());
check(man.name === "Lion Security" && man.display === "standalone" && man.start_url && man.id, "Manifest: Name, id, start_url, standalone");
for (const ic of [...man.icons, ...man.screenshots]) {
  const r = await p.evaluate(async (src) => { const res = await fetch(src); const bl = await res.blob(); const bm = await createImageBitmap(bl); return [res.status, `${bm.width}x${bm.height}`]; }, ic.src);
  check(r[0] === 200 && r[1] === ic.sizes, `${ic.src} ${ic.sizes} ${ic.purpose ?? ic.form_factor ?? ""}`);
}
check(man.icons.some((i) => i.purpose === "maskable") && man.icons.some((i) => i.sizes === "512x512"), "Maskable-Icon und 512 px vorhanden");
for (const href of ["/favicon.ico", "/icons/apple-touch-icon.png", "/icons/favicon-32.png"]) check((await p.evaluate(async (h) => (await fetch(h)).status, href)) === 200, `${href} erreichbar`);

// service worker controls the page
await p.reload(); await p.waitForTimeout(1500);
const sw = await p.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return { active: !!r?.active, controlled: !!navigator.serviceWorker.controller, push: "PushManager" in window }; });
check(sw.active && sw.controlled, "Service Worker aktiv und steuert die Seite");
check(sw.push, "Push-API verfügbar");

// Chrome's own installability verdict
const cdp = await ctx.newCDPSession(p);
const inst = await cdp.send("Page.getInstallabilityErrors");
check(inst.installabilityErrors.length === 0, "Chrome: installierbar" + (inst.installabilityErrors.length ? " – " + JSON.stringify(inst.installabilityErrors) : ""));

// offline: shell still opens
await ctx.setOffline(true); await p.reload().catch(() => {}); await p.waitForTimeout(1000);
check(await p.locator("body").evaluate((el) => el.innerText.length > 20), "Offline: App-Hülle öffnet sich");
await ctx.setOffline(false);

// Leitstelle: dashboard prompt + push panel in profile
await p.goto(B + "/"); await p.evaluate(async () => fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json", "x-prosafe": "1" }, body: JSON.stringify({ login: "demo.leitstelle", password: "Demo-Passwort-2026" }) }));
await p.goto(B + "/#/ls/profile"); await p.reload(); await p.waitForTimeout(1500);
check(await p.getByText("Benachrichtigungen auf diesem Gerät").isVisible(), "Leitstelle: Push-Bereich im Profil");
await p.screenshot({ path: "/tmp/pwa/profile.png" });
check(errs.length === 0, "keine JavaScript-Fehler" + (errs.length ? ": " + errs.join(" | ") : ""));
await b.close();
console.log(failed ? `${failed} PWA-Prüfung(en) fehlgeschlagen.` : "Alle PWA-Prüfungen bestanden.");
process.exit(failed ? 1 : 0);
