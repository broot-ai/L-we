// Baut die Browser-Demo als EINE HTML-Datei (JS und CSS eingebettet) nach dist-demo/index.html.
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
const root = resolve(import.meta.dir, "..");
const out = join(root, "dist-demo");
mkdirSync(out, { recursive: true });
const r = await Bun.build({
  entrypoints: [join(root, "web/src/demo.tsx")],
  minify: true, target: "browser", sourcemap: "none",
  define: { "process.env.NODE_ENV": '"production"' },
});
if (!r.success) { console.error(r.logs); process.exit(1); }
let js = "", css = "";
for (const o of r.outputs) { const t = await o.text(); if (o.path.endsWith(".css")) css += t; else js += t; }
js = js.replace(/<\/script/gi, "<\\/script");
// Firmenlogo einbetten (die Demo-Seite darf keine eigenen Dateien nachladen)
for (const f of ["logo-white.webp", "logo.webp", "mark.webp"]) js = js.split(`/brand/${f}`).join("data:image/webp;base64," + readFileSync(join(root, "web/public/brand", f)).toString("base64"));
const icon = "data:image/png;base64," + readFileSync(join(root, "web/public/icons/icon-192.png")).toString("base64");
const html = `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Löwe Service Demo</title>
<meta name="claude:search" content="Interaktive Demo der Wachdienst-App der Löwe Service GmbH: Dienst an- und abmelden, alle 15 Minuten „Ich bin in Ordnung“ bestätigen, Vorkommnisse mit Foto melden und Leitstelle mit Live-Übersicht. Startbildschirm mit Mitarbeiter und Leitstelle, dunkelblaues mobiles Design mit goldenem Löwen-Logo, mit großem Countdown-Ring und rotem Vollbild-Alarm. Zeit lässt sich vorspulen, Daten sind fiktiv und bleiben im Browser.">
<meta name="theme-color" content="#0f2a4a">
<link rel="icon" href="${icon}">
<style>${css}</style>
</head>
<body>
<div id="root"><div style="min-height:100vh;display:grid;place-items:center;font-family:system-ui;color:#5b6474">Löwe Service Demo wird geladen…</div></div>
<script type="module">${js}</script>
</body>
</html>`;
writeFileSync(join(out, "index.html"), html);
console.log("Demo ok:", (html.length / 1024).toFixed(0), "KB");
