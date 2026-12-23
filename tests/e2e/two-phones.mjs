// E2E: zwei Telefone (Mitarbeiter) + Leitstelle im echten Browser gegen den echten Server.
// Aufruf:  bun run build && node tests/e2e/two-phones.mjs
// Server-Uhr wird über /api/test/advance vorgestellt (nur mit TEST_TIME_CONTROL=1, nie in Produktion).
import { chromium, devices } from "playwright";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const root = resolve(import.meta.dirname, "../..");
const shots = process.env.SHOTS_DIR ?? join(root, "screenshots");
mkdirSync(shots, { recursive: true });
const dataDir = mkdtempSync(join(tmpdir(), "prosafe-e2e-"));
const PORT = 18000 + Math.floor(Math.random() * 1000);
const BASE = `http://localhost:${PORT}`;
const env = { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), DEMO_MODE: "1", TEST_TIME_CONTROL: "1", NODE_ENV: "test" };
const PW = "Demo-Passwort-2026";
const results = [];
const step = async (name, fn) => {
  const t = Date.now();
  try { await fn(); results.push(["✓", name]); console.log("✓", name, `(${Date.now() - t} ms)`); }
  catch (e) { results.push(["✗", name]); console.error("✗", name, "\n", e); throw e; }
};

spawnSync("bun", ["run", "scripts/seed-demo.ts"], { cwd: root, env, stdio: "inherit" });
const server = spawn("bun", ["run", "server/index.ts"], { cwd: root, env, stdio: ["ignore", "pipe", "inherit"] });
await new Promise((ok) => server.stdout.on("data", (d) => { process.stdout.write(d); if (String(d).includes("läuft")) ok(); }));

const advance = (min) => fetch(`${BASE}/api/test/advance`, { method: "POST", headers: { "x-prosafe": "1", "content-type": "application/json" }, body: JSON.stringify({ ms: min * 60_000 }) });
const shot = (page, name) => page.screenshot({ path: join(shots, name + ".png"), fullPage: false });

const browser = await chromium.launch({ channel: "chromium" });   // volle Chromium-Version (Benachrichtigungen)
const phone = { ...devices["Pixel 7"], locale: "de-DE", timezoneId: "Europe/Berlin" };
const annaCtx = await browser.newContext(phone);
await annaCtx.grantPermissions(["notifications"], { origin: BASE });   // Headless blockiert sonst; echtes Handy fragt nach
const benCtx = await browser.newContext(phone);
const adminCtx = await browser.newContext({ viewport: { width: 1360, height: 860 }, locale: "de-DE", timezoneId: "Europe/Berlin" });
const anna = await annaCtx.newPage(), ben = await benCtx.newPage(), admin = await adminCtx.newPage();

async function login(page, user) {
  await page.goto(BASE);
  await page.getByRole("button", { name: user.includes("leitstelle") ? /^Leitstelle/ : /^Mitarbeiter/ }).click();
  await page.getByLabel("Benutzername").fill(user);
  await page.getByLabel("Passwort").fill(PW);
  await page.getByRole("button", { name: "Anmelden" }).click();
}
async function startShift(page, code, name = "Ben Beispiel", phone = "0151 2222222") {
  await page.getByText("Dienst anmelden", { exact: false }).first().waitFor();
  await page.getByLabel("Vor- und Nachname").fill(name);
  await page.getByLabel("Telefonnummer").fill(phone);
  await page.getByRole("radio", { name: /Tagschicht/ }).click();
  await page.getByRole("radio", { name: code, exact: true }).click();
  await page.getByRole("button", { name: `Dienst anmelden · ${code}` }).click();
  await page.getByTestId("clock").waitFor();
}
const clockText = (page) => page.getByTestId("clock").innerText();
async function hideAlarm(page) {
  const a = page.locator(".alarm");
  if (await a.isVisible().catch(() => false)) await a.getByRole("button", { name: "Ausblenden" }).click();
}
const dbCount = async (page, path) => page.evaluate(async (p) => (await (await fetch(p)).json()), path);

try {
  await step("Login-Seite + Demomodus-Hinweis", async () => {
    await anna.goto(BASE);
    await anna.getByText("Demomodus · nur fiktive Daten").waitFor();
    await anna.getByAltText("Löwe Service GmbH").waitFor();
    assert.ok(await anna.getByAltText("Löwe Service GmbH").evaluate((i) => i.complete && i.naturalWidth > 0), "Logo lädt");
    await anna.getByRole("button", { name: /Leitstelle/ }).waitFor();
    await shot(anna, "01-login");
  });

  await step("Telefon 1: Login → Blöcke Häuser/Eingang/Ausgang/Streife → Haus 1 → 15-Minuten-Countdown", async () => {
    await login(anna, "demo.wache1");
    await anna.locator(".site-block-title").first().waitFor();
    const blocks = await anna.locator(".site-block-title").allInnerTexts();
    assert.deepEqual(blocks, ["Häuser", "Eingang allgemein", "Ausgang allgemein", "Streife"]);
    const labels = await anna.locator(".site").allInnerTexts();
    assert.equal(labels.length, 18);
    assert.deepEqual(labels.slice(8), ["Eingang 1", "Eingang 2", "Ausgang 1", "Ausgang 2", "Streife 1", "Streife 2", "Streife 3", "Streife 4", "Streife 5", "Streife 6"]);
    await anna.getByRole("radio", { name: "Haus 1", exact: true }).click();
    await anna.getByRole("button", { name: "Dienst anmelden · Haus 1" }).click();          // ohne Angaben → Hinweis
    await anna.getByRole("button", { name: "Vor- und Nachname eingeben" }).waitFor();
    await anna.getByLabel("Vor- und Nachname").fill("Anna Muster");
    await anna.getByLabel("Telefonnummer").fill("0151 1111111");
    await shot(anna, "02-dienst-anmelden");
    await anna.getByRole("button", { name: "Dienst anmelden · Haus 1" }).click();
    await anna.getByTestId("clock").waitFor();
    const t = await clockText(anna);
    assert.match(t, /^1[45]:\d\d$/, `Countdown startet bei ~15:00, ist ${t}`);
    assert.ok(await anna.getByTestId("checkin").isEnabled(), "Knopf jederzeit drückbar");
    assert.match(await anna.locator(".tb-meta").innerText(), /Anna Muster/);
    await anna.getByText("Erinnerung ist aus").waitFor();                         // Push ist serverseitig automatisch eingerichtet
    await anna.getByRole("button", { name: "🔔 Erinnerung einschalten" }).waitFor();
    await shot(anna, "03-im-dienst-countdown");
  });

  await step("Telefon 2: zweiter Mitarbeiter auf DEMSELBEN Objekt (Haus 1)", async () => {
    await login(ben, "demo.wache2");
    await startShift(ben, "Haus 1");
  });

  await step("Leitstelle: zwei getrennte Zeilen für Haus 1", async () => {
    await login(admin, "demo.leitstelle");
    await admin.getByText("Im Dienst").first().waitFor();
    await admin.getByTestId("row-HAUS-1-demo.wache1").waitFor();
    await admin.getByTestId("row-HAUS-1-demo.wache2").waitFor();
  });

  await step("+14:30 min: Vorwarnung „Gleich fällig“", async () => {
    await advance(14.5);
    await anna.reload();
    await anna.getByText("Gleich fällig").waitFor();
    await shot(anna, "04a-gleich-faellig");
  });

  await step("+19 min, Neuladen: Vollbild-Alarm „Überfällig seit 00:04“ (ab Fristablauf, nicht ab Beginn)", async () => {
    await advance(4.5);
    await anna.reload();
    await anna.getByTestId("alarm-checkin").waitFor();
    await anna.getByText("15 Minuten sind um").waitFor();
    const t = await anna.locator(".alarm-digits").innerText();
    assert.match(t, /^00:04:\d\d$/, `erwartet 00:04:xx, ist ${t}`);
    await shot(anna, "04-alarm-ueberfaellig");
    await hideAlarm(anna);
    assert.match(await clockText(anna), /^00:04:\d\d$/);
    await shot(anna, "04b-ueberfaellig-ring");
    await anna.reload();
  });

  await step("Doppeltipp „Ich bin in Ordnung“ → genau eine Meldung, nächste Frist +15", async () => {
    await anna.getByTestId("alarm-checkin").dblclick();
    await anna.locator(".success").waitFor(); await anna.waitForTimeout(450);
    await shot(anna, "05a-bestaetigt-gross");
    await anna.getByText(/Bestätigt um/).waitFor();
    await anna.locator(".success").waitFor({ state: "detached" });
    const r = await dbCount(anna, "/api/shifts/mine");
    assert.equal(r.shifts[0].checkins.length, 1, "nur eine Meldung");
    assert.ok(r.shifts[0].checkins[0].overdue_ms >= 4 * 60_000 && r.shifts[0].checkins[0].overdue_ms < 5 * 60_000, "Verspätung ≈ 4 min gespeichert");
    const t = await clockText(anna);
    assert.match(t, /^1[45]:\d\d$/, `neuer Countdown ≈15:00, ist ${t}`);
    await shot(anna, "05-bestaetigt");
  });

  await step("Leitstelle: Überfällige oben, „Zur Kenntnis genommen“ setzt Timer nicht zurück", async () => {
    await admin.reload();
    const first = admin.locator("tbody tr").first();
    await first.getByText("Überfällig").waitFor();
    assert.match(await first.innerText(), /Ben Beispiel/);
    assert.match(await first.innerText(), /0151 2222222/);
    await first.getByRole("button", { name: "Zur Kenntnis" }).click();
    await admin.getByPlaceholder(/Kommentar/).fill("Telefonisch erreicht");
    await admin.getByRole("button", { name: "Speichern" }).click();
    await admin.getByText(/✓ Zur Kenntnis/).waitFor();
    assert.match(await admin.locator("tbody tr").first().innerText(), /Überfällig/);
    await shot(admin, "06-leitstelle-uebersicht");
  });

  await step("Netz weg: „Offline · Bestätigung nicht übermittelt“, nichts gezählt; danach erneut senden", async () => {
    await ben.reload(); await ben.getByTestId("alarm-checkin").waitFor();
    await benCtx.setOffline(true);
    await ben.getByTestId("alarm-checkin").click();
    await ben.getByText("Offline · Bestätigung nicht übermittelt").waitFor();
    await shot(ben, "07-offline");
    await benCtx.setOffline(false);
    const before = await dbCount(ben, "/api/shifts/mine");
    assert.equal(before.shifts[0].checkins.length, 0, "Offline-Tipp hat nichts gezählt");
    await ben.getByRole("button", { name: "Erneut senden" }).click();
    await ben.getByText(/Bestätigt um/).waitFor();
    const after = await dbCount(ben, "/api/shifts/mine");
    assert.equal(after.shifts[0].checkins.length, 1);
  });

  await step("Ausloggen mit aktivem Dienst: Warnung, Dienst bleibt offen", async () => {
    await anna.getByRole("button", { name: "Menü" }).click();
    await anna.getByRole("button", { name: "Ausloggen" }).click();
    await anna.getByText("Ausloggen beendet Ihren Dienst nicht.").waitFor();
    await shot(anna, "08-ausloggen-warnung");
    await anna.getByRole("button", { name: "Trotzdem ausloggen" }).click();
    await anna.getByRole("button", { name: /Mitarbeiter/ }).waitFor();
    await advance(16);
    await admin.reload();
    await admin.getByTestId("row-HAUS-1-demo.wache1").getByText("Überfällig").waitFor();
  });

  await step("Vorkommnis mit Foto → Leitstelle sieht Foto, nimmt in Arbeit, Mitarbeiter sieht Status", async () => {
    await login(anna, "demo.wache1");
    await anna.getByTestId("clock").waitFor();
    await anna.locator(".alarm").getByRole("button", { name: "Vorkommnis melden" }).click();   // direkt aus dem Alarm
    await anna.getByText("Bei akuter Gefahr: Notruf wählen. Meldung ersetzt keinen Notruf.").waitFor();
    await anna.getByRole("radio", { name: "Unbefugter Zutritt" }).click();
    await anna.getByRole("radio", { name: "Hoch" }).click();
    await anna.getByLabel("Beschreibung").fill("Person am Zaun Nordseite, hat sich entfernt.");
    // kleines Test-JPEG erzeugen
    const jpg = await anna.evaluate(async () => {
      const c = document.createElement("canvas"); c.width = 320; c.height = 200;
      const g = c.getContext("2d"); g.fillStyle = "#1b3d66"; g.fillRect(0, 0, 320, 200); g.fillStyle = "#fff"; g.font = "28px sans-serif"; g.fillText("Testfoto Zaun", 60, 110);
      return c.toDataURL("image/jpeg").split(",")[1];
    });
    const file = join(dataDir, "zaun.jpg"); writeFileSync(file, Buffer.from(jpg, "base64"));
    await anna.locator('input[type="file"]').setInputFiles(file);
    await anna.getByAltText("Vorschau").waitFor();
    await shot(anna, "09-vorkommnis");
    await anna.getByRole("button", { name: "Meldung senden" }).click();
    await anna.getByText("Meldung #").waitFor();
    const img = anna.getByAltText("Foto zur Meldung");
    await img.waitFor();
    assert.ok(await img.evaluate((i) => i.complete && i.naturalWidth > 0), "eigenes Foto lädt");
    await admin.getByRole("button", { name: "Meldungen" }).click();
    await admin.getByText("Unbefugter Zutritt").click();
    await admin.getByAltText("Foto zur Meldung").waitFor();
    assert.ok(await admin.getByAltText("Foto zur Meldung").evaluate((i) => i.complete && i.naturalWidth > 0), "Admin sieht Foto");
    await admin.getByRole("button", { name: "In Arbeit nehmen" }).click();
    await admin.getByPlaceholder("Kommentar").fill("Streife informiert.");
    await admin.getByRole("button", { name: "Kommentar speichern" }).click();
    await admin.getByText("Streife informiert.").waitFor();
    await shot(admin, "10-leitstelle-meldung");
    await anna.reload(); await anna.getByText("In Bearbeitung").waitFor();
    // Ben darf Annas Foto nicht abrufen
    const id = anna.url().match(/meldung\/(\d+)/)[1];
    const st = await ben.evaluate(async (i) => (await fetch(`/api/incidents/${i}/photo`)).status, id);
    assert.equal(st, 404);
  });

  await step("Schichtübergabe: Notiz für nächste Schicht auf Haus 1", async () => {
    await anna.goto(BASE + "/#/"); await anna.getByTestId("clock").waitFor(); await hideAlarm(anna);
    await anna.getByRole("button", { name: "Schichtübergabe" }).click();
    await anna.getByPlaceholder(/Tor 2/).fill("Tor 2 schließt schwer. Schlüssel im Tresor.");
    await anna.getByRole("button", { name: "Notiz speichern" }).click();
    await anna.getByText("Tor 2 schließt schwer. Schlüssel im Tresor.").waitFor();
    await ben.goto(BASE + "/#/"); await ben.getByTestId("clock").waitFor(); await hideAlarm(ben);
    await ben.getByRole("button", { name: "Schichtübergabe" }).click();
    await ben.getByText("Tor 2 schließt schwer. Schlüssel im Tresor.").waitFor();
  });

  await step("Bestätigen direkt aus der Benachrichtigung (Service Worker) → App aktualisiert sich", async () => {
    await benCtx.grantPermissions(["notifications"], { origin: BASE });
    await ben.goto(BASE + "/#/"); await ben.getByTestId("alarm-checkin").waitFor();
    const before = (await dbCount(ben, "/api/shifts/mine")).shifts[0].checkins.length;
    const sw = benCtx.serviceWorkers()[0] ?? await benCtx.waitForEvent("serviceworker");
    const shown = await sw.evaluate(async () => {
      await checkinFromNotification();                               // dasselbe wie Tipp auf „✓ Ich bin in Ordnung“
      return (await self.registration.getNotifications()).map((n) => n.title + " | " + n.body);
    });
    assert.ok(shown.some((s) => s.startsWith("✓ Bestätigt")), "Ergebnis-Benachrichtigung: " + shown.join(";"));
    const after = (await dbCount(ben, "/api/shifts/mine")).shifts[0].checkins.length;
    assert.equal(after, before + 1);
    await ben.locator(".alarm").waitFor({ state: "detached" });          // App hat sich ohne Neuladen aktualisiert
    await ben.getByText("Nächste Meldung in").waitFor();
    // zweiter Tipp direkt danach zählt nicht (10-s-Sperre)
    const again = await sw.evaluate(async () => { await checkinFromNotification(); return (await self.registration.getNotifications()).map((n) => n.body); });
    assert.ok(again.some((s) => s.includes("Gerade eben bestätigt")), again.join(";"));
    assert.equal((await dbCount(ben, "/api/shifts/mine")).shifts[0].checkins.length, after);
  });

  await step("Dienst abmelden mit Bestätigung → Meine Schichten zeigt Verlauf", async () => {
    await ben.goto(BASE + "/#/"); await ben.getByTestId("clock").waitFor(); await hideAlarm(ben);
    await ben.getByRole("button", { name: "Dienst abmelden" }).click();
    await ben.getByRole("button", { name: "Ja, Dienst beenden" }).click();
    await ben.getByText("Meine Schichten").waitFor();
    await ben.getByText("Haus 1").first().click();
    await ben.getByText(/Meldungen \(2\)/).waitFor();
    await shot(ben, "11-meine-schichten");
  });

  await step("Leitstelle schließt vergessene Schicht mit Pflicht-Grund; Journal + CSV", async () => {
    await admin.getByRole("button", { name: "Zurück" }).click();
    await admin.getByRole("button", { name: "Übersicht" }).click();
    const row = admin.getByTestId("row-HAUS-1-demo.wache1");
    await row.getByRole("button", { name: "Schließen" }).click();
    const btn = admin.getByRole("button", { name: "Schicht schließen" });
    assert.ok(await btn.isDisabled(), "ohne Grund gesperrt");
    await admin.getByLabel("Grund (Pflicht)").fill("Abmeldung vergessen, telefonisch bestätigt");
    await btn.click();
    await row.waitFor({ state: "detached" });
    await admin.getByRole("button", { name: "Journal" }).click();
    await admin.getByText(/Beendet · Leitstelle/).waitFor();
    await shot(admin, "12-journal");
    const csv = await admin.evaluate(async () => (await fetch("/api/admin/journal.csv")).text());
    assert.match(csv, /Schicht-ID;Objekt;Mitarbeiter/);
    assert.match(csv, /;Haus 1;Anna Muster;0151 1111111;(Tag|Nacht)schicht/);
  });

  await step("Mitarbeiter hat keinen Zugriff auf Leitstelle-API", async () => {
    const st = await anna.evaluate(async () => (await fetch("/api/admin/overview")).status);
    assert.equal(st, 403);
  });

  await step("Service Worker cacht keine API-Antworten", async () => {
    await anna.goto(BASE); await anna.waitForTimeout(800);
    const keys = await anna.evaluate(async () => {
      const out = []; for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(new URL(r.url).pathname); return out;
    });
    assert.ok(keys.length > 0, "App-Hülle gecacht");
    assert.ok(!keys.some((k) => k.startsWith("/api/")), "keine /api/-Einträge: " + keys.join(","));
  });

  await step("Nachtmodus und Menü (Screenshot)", async () => {
    const n = await (await browser.newContext({ ...phone, colorScheme: "dark" })).newPage();
    await login(n, "demo.wache3"); await startShift(n, "Streife 2", "Nina Nacht", "0151 3333333");
    await n.waitForTimeout(300);
    await shot(n, "14-nachtmodus");
    await n.getByRole("button", { name: "Menü" }).click();
    await shot(n, "15-menue");
  });

  await step("Leitstelle löscht eine laufende Schicht; kein Audit-Bereich mehr", async () => {
    await admin.goto(BASE + "/#/leitstelle");
    const row = admin.getByTestId("row-STREIFE-2-demo.wache3");
    await row.getByRole("button", { name: /löschen/i }).click();
    await admin.getByRole("button", { name: "Endgültig löschen" }).click();
    await row.waitFor({ state: "detached" });
    await admin.getByRole("button", { name: "Journal" }).click();
    assert.equal(await admin.getByText("Ereignisse & Audit").count(), 0);
  });

  await step("Mobile Leitstelle-Ansicht (Screenshot)", async () => {
    const m = await (await browser.newContext(phone)).newPage();
    await login(m, "demo.leitstelle");
    await m.getByText("Überfällig").first().waitFor().catch(() => {});
    await m.waitForTimeout(500);
    await shot(m, "13-leitstelle-mobil");
  });
} finally {
  await browser.close();
  server.kill();
  console.log(`\n${results.filter((r) => r[0] === "✓").length}/${results.length} E2E-Schritte bestanden`);
}
