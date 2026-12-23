# Lion Security – Security Workforce Management & Monitoring

**Live:** https://lion-security.brootai.workers.dev  ·  Cloudflare Worker `lion-security`, Repo `broot-ai/L-we`

## Funktionen (Stand dieser Version)

**Leitstelle** (dunkles Design, Seitenleiste, DE/EN): Dashboard mit 8 Kennzahlen und kritischen Ereignissen · Live-Monitoring (SAFE / PENDING / OVERDUE / CRITICAL / OFFLINE, sekundengenau, Echtzeit per WebSocket, Fallback 15 s) mit Quittieren, Anrufen, Kommentar/Übergabe an Disponenten, Schicht beenden · Verstöße (automatisch je verpasstem Kontrollfenster, verspätet, unberechtigtes Ende, ungültige Schicht, manuell; Status-Workflow mit Verlauf und internen Notizen) · Objekte (Anlegen, Bearbeiten, Status, Statistik) · Mitarbeiter (Freigabe, Sperren, Archivieren, Passwort-Reset, Objekt-Zuweisung, Profil mit Statistik/Schichten/Meldungen/Verstößen/Kommentaren/Verlauf) · Schichten (Filter, manuell anlegen, Korrektur mit Grund, ungültig markieren, löschen mit Schnappschuss) · Vorkommnisse mit Foto · Analytics (Zeiträume, Diagramme, Ranglisten) · Administratoren mit Rollen (Super Admin, Operations Manager, Dispatcher, HR Manager, Auditor, Custom) und Einzelrechten · unveränderliches Admin-Journal (Datenbank-Trigger) · Sitzungen (erzwungenes Abmelden, Leerlauf-Zeitlimit) · Einstellungen (versioniert) · Benachrichtigungszentrale · globale Suche · Export CSV / Excel (.xlsx) / Drucken→PDF · 2FA (TOTP) für Administratoren · JSON-Sicherung (nur Super Admin).

**Mitarbeiter-App:** Selbstregistrierung (Freigabe durch Leitstelle) oder Konto durch Leitstelle · Anmeldung mit Telefonnummer · Dienst nur auf zugewiesenen Objekten · „Ich bin in Ordnung“ mit Alarm/Push · eigene Statistik und Verstöße · Benachrichtigungen.

**Ehrliche Grenzen:** keine SMS-Bestätigung der Telefonnummer (kein SMS-Anbieter angebunden) · Passwort-Hashing PBKDF2-SHA256 (WebCrypto) statt Argon2id/bcrypt, da in Cloudflare Workers ohne Zusatzbibliothek nicht verfügbar · 2FA ohne QR-Code (Schlüssel wird angezeigt) · PDF über die Druckfunktion des Browsers · Serverfehlermeldungen nur Deutsch · Zeitzone fest Europe/Berlin (Einstellung wird gespeichert, aber noch nicht angewendet) · Sicherung nur Export, keine Import-Oberfläche.

**Tests:** `bun test` (54 API-/Szenariotests, Bun-SQLite) · `bun run test:do` (dieselben über den Durable-Object-Adapter) · `bun run test:e2e` (Browser-Test: Registrierung → Freigabe → Dienst → CRITICAL → Verstoß → Rechte).

## Betrieb auf Cloudflare (aktuell)

- **Worker** liefert die App-Dateien aus `dist/` (Workers Assets) und leitet `/api/*` an ein **Durable Object** (`LionDB`) mit eigener SQLite-Datenbank.
- **Cron jede Minute:** Erinnerungen an Mitarbeiter, Eskalation an die Leitstelle; stündlich Aufbewahrung/Löschung.
- **Deploy:** Push auf `main` → Cloudflare Workers Builds → `npx wrangler deploy`. `dist/` ist fertig gebaut eingecheckt, daher kein Build-Schritt bei Cloudflare nötig.
- **Nach Code-Änderungen:** `bun run build` (bettet Migrationen ein, baut `dist/`), testen, committen, pushen.
- **Erstes Leitstellen-Konto:** Benutzer `leitstelle`; das Startpasswort wurde einmalig übergeben, im Repo steht nur der PBKDF2-Hash. Beim ersten Login muss es geändert werden. Wird nur angelegt, solange es noch keinen Admin gibt.
- **Push (VAPID):** Schlüssel werden beim ersten Start erzeugt und in der Datenbank gespeichert.
- **Tests:** `bun test tests/api.test.ts` (Bun-SQLite) und `bun run test:do` (gleiche Tests über den Durable-Object-Adapter).

---

# ProSafe (technische Basis)

Mobile-first PWA für den Wachdienst: Dienst an- und abmelden, Kontrollmeldung „Ich bin in Ordnung“ alle 15 Minuten, Vorkommnisse mit Foto, Schichtübergabe und Leitstelle mit Live-Übersicht. Oberfläche komplett auf Deutsch.

> ProSafe ersetzt **keinen Notruf** und **kein** Personen-Notsignal-System für Alleinarbeit (PNA). Web Push ist nur eine zusätzliche Erinnerung und kann ausfallen.

---

## Kurz auf Russisch: что это и как устроено

- **Сервер:** [Bun](https://bun.sh) (среда запуска JavaScript/TypeScript, как Node.js, но быстрее) + **SQLite** (база данных в одном файле на сервере). Это настоящий сервер: все сроки, отметки и права проверяются там, а не в телефоне.
- **Клиент:** React + TypeScript, устанавливается на телефон как приложение (PWA, «прогрессивное веб-приложение»).
- **Почему не Supabase/Vite:** в среде, где проект собирался, не было интернета для установки пакетов. ТЗ разрешает «эквивалент с настоящим сервером». Логика написана так, что её можно перенести на Supabase: каждая операция — одна транзакция (всё или ничего), права проверяются на каждом запросе.
- **Хостинг:** нужен обычный сервер (VPS, «арендованный виртуальный сервер») с HTTPS. **Cloudflare Workers не подойдёт без переделки**, потому что база тут — файл на диске.

---

## Objekte

18 Objekte in vier Blöcken (Code → Anzeige):

| Block | Objekte |
|---|---|
| Häuser | HAUS-1 … HAUS-8 → „Haus 1“ … „Haus 8“ |
| Eingang | EINGANG-1, EINGANG-2 |
| Ausgang | AUSGANG-1, AUSGANG-2 |
| Streife | STREIFE-1 … STREIFE-6 |

Jeder Mitarbeiter meldet sich einzeln auf seinem Objekt an. Neue Objekte legt die Leitstelle unter **Objekte** an (z. B. `HAUS-9`, `STREIFE-7`) – sie erscheinen automatisch im passenden Block. Die früheren 33 Codes werden per Migration `002` **deaktiviert, nicht gelöscht**, damit alte Schichten im Journal ihre Zuordnung behalten.

## Erinnerung nach 15 Minuten

| Wann | Was passiert |
|---|---|
| 1 min vorher | Ring wird orange und pulsiert, „Gleich fällig“, kurze Vibration; Push „Gleich fällig“ |
| Exakt nach 15 min | **Vollbild-Alarm** (rot, großer grüner Knopf, Ton + Vibration). Push mit Vibration – auch bei gesperrtem Display |
| Solange überfällig | Ton/Vibration alle 30 s (App offen), Push alle 3 min (max. 10×) |
| Nach 5 min | Push an die Leitstelle (außer „Zur Kenntnis genommen“) |
| Android | In der Benachrichtigung direkt **„✓ Ich bin in Ordnung“** tippen – ohne App zu öffnen |

Alle Zeiten stellt die Leitstelle unter **Einstellungen** ein. VAPID-Schlüssel für Push werden beim ersten Start automatisch erzeugt (`DATA_DIR/vapid.json`) – nichts von Hand einzurichten. Der Mitarbeiter muss Push einmal mit **„🔔 Erinnerung einschalten“** erlauben (die App zeigt diese Karte groß, solange es aus ist). iPhone: nur nach „Zum Home-Bildschirm“ (iOS 16.4+); die App zeigt die Anleitung.

Weitere Komfortfunktionen: Fortschrittsring, Knopf immer unten sichtbar, „Display bleibt an“, Ton an/aus, Nachtmodus (Automatisch/Hell/Dunkel), zuletzt genutzte Objekte oben, App-Symbol-Zähler bei Überfälligkeit, großes grünes Häkchen nach Bestätigung.

## Schnellstart (lokal, Demo)

```bash
bun install            # einmalig (react, react-dom; Dev: playwright, typescript, Typen)
bun run build          # Client nach dist/
bun run seed-demo      # 33 Objekte + fiktive Demo-Konten
DEMO_MODE=1 bun run start
# → http://localhost:8080
```

Demo-Konten (Passwort `Demo-Passwort-2026`): `demo.leitstelle` (Admin), `demo.wache1`, `demo.wache2`, `demo.wache3`.

## Produktion

1. Server mit Bun ≥ 1.2, HTTPS davor (z. B. Caddy oder nginx; PWA und Push funktionieren **nur über HTTPS**).
2. `.env.example` → `.env`, Werte anpassen (`DATA_DIR`, `COOKIE_SECURE=1`, `DEMO_MODE=0`).
3. `bun install --production && bun run build`
4. **Ersten Admin anlegen:** `bun run create-admin -- leitstelle.mueller "Leitstelle Müller"` (Passwort wird abgefragt; beim ersten Login muss es geändert werden).
5. Push funktioniert automatisch (Schlüssel in `DATA_DIR/vapid.json`). Optional eigene Schlüssel: `bun run vapid` → in `.env`; `VAPID_SUBJECT=mailto:…` mit echter Firmen-Adresse setzen.
6. Start: `bun run start` (als systemd-Dienst o. Ä.). Die Objekte (33 Codes) werden beim Start automatisch angelegt.
7. **Backup:** Ordner `DATA_DIR` (Datenbank + `uploads/`) täglich sichern. Beispiel: `sqlite3 prosafe.sqlite ".backup backup.sqlite"`.

Konten für Mitarbeiter legt die Leitstelle unter **Konten** an (Startpasswort persönlich übergeben). Es gibt keine öffentliche Registrierung.

## Mit zwei Telefonen testen

1. Server über HTTPS erreichbar machen (für einen schnellen Test reicht z. B. ein Tunnel wie `cloudflared tunnel --url http://localhost:8080`).
2. Telefon A: als `demo.wache1` anmelden → Tagschicht → MG110 → „Dienst anmelden“.
3. Telefon B: als `demo.wache2` anmelden → gleiches Objekt MG110.
4. Laptop: `demo.leitstelle` → Übersicht zeigt **zwei getrennte Zeilen** für MG110.
5. 15 Minuten warten (oder in **Einstellungen** das Intervall auf 1 Minute stellen – gilt für neu angemeldete Dienste).
6. Telefon A meldet sich, Telefon B nicht → B steht oben als **Überfällig**, auch wenn sein Display gesperrt ist.
7. Telefon B in den Flugmodus → Knopf drücken → „Offline · Bestätigung nicht übermittelt“; nichts wird gezählt.
8. „Zur Kenntnis genommen“ in der Leitstelle → Timer läuft trotzdem weiter.

## Tests

```bash
bun test tests/api.test.ts     # 30 Server-Tests (Uhr wird exakt gesteuert)
bun run test:e2e               # 19 Schritte im echten Browser: 2 Telefone + Leitstelle
```

Abgedeckt: 06:00 → 06:15 → 06:19 („Überfällig seit 00:04“, 4 min im Verlauf) → nächste Frist 06:34 · Neuladen/zweites Gerät · Doppeltipp und 4 gleichzeitige Anfragen über zwei Server-Prozesse · Offline ohne Rückdatierung · Nachtschicht über Mitternacht und Winter-/Sommerzeit · Ausloggen ohne Dienstende · zwei Mitarbeiter auf einem Objekt · Zugriffsschutz (fremde Schichten/Meldungen/Fotos/Admin-Routen) · Vorkommnis mit Foto · Schichtübergabe · Admin schließt vergessene Schicht · CSV · Push-Signatur · Aufbewahrung.

## Wie die Kernregeln umgesetzt sind

| Regel | Umsetzung |
|---|---|
| Server ist Zeitquelle | Alle Zeitstempel = Serverzeit (UTC-ms). Der Client rechnet mit Serverzeit + `performance.now()` → Verstellen der Handyuhr ändert nichts. Anzeige in Europe/Berlin. |
| Kein Doppel-Eintrag | Pro Meldung eine `request_id`; `UNIQUE(shift_id, request_id)` und `UNIQUE(shift_id, due_at)`; Transaktion `BEGIN IMMEDIATE`. |
| Nur ein offener Dienst | Teil-Unique-Index `shifts(user_id) WHERE ended_at IS NULL`. |
| Überfälligkeit | Ab Fristablauf gemessen, nicht ab Schichtbeginn; wird gespeichert (`overdue_ms`) und nie zurückgesetzt. |
| Quittung der Leitstelle | Eigene Tabelle `acknowledgements`; ändert `next_due_at` nicht. |
| Admin schließt Schicht | Pflicht-Grund, Name, Zeit; Zustand vorher im Journal (`events`), Meldungen bleiben unverändert. |
| Fotos | Privater Ordner außerhalb von `dist/`, zufälliger Dateiname, Abruf nur mit Sitzung und Berechtigung, Inhalt per Bytes geprüft. Im Browser vor dem Upload verkleinert → GPS-Metadaten entfernt. |
| Rollen | Jede Route prüft serverseitig. Fremde Datensätze → 404 (verrät nicht, dass sie existieren). |
| Push | VAPID **ohne Inhalt**: Der Push-Anbieter (Google/Apple) sieht keine Daten. Der Service Worker holt den Text danach mit der Sitzung. Status „Push nicht aktiv“ wird immer offen angezeigt. |
| Service Worker | Cacht nur die öffentliche App-Hülle, niemals `/api/`. |
| Datenschutz | Aufbewahrung einstellbar (Standard 180 Tage, Audit 730 Tage); kein GPS; Objekte nur als Codes. |
| Sicherheit | Passwörter Argon2id, Sitzungs-Token nur als SHA-256 gespeichert, HttpOnly-Cookie, CSRF-Header, CSP, Login-Sperre nach 5 Fehlversuchen, CSV gegen Formel-Injection geschützt. |

## Projektstruktur

```
server/   index.ts (Start), app.ts (HTTP-Routen), lib/ (db, services, auth, push, time), migrations/*.sql
web/      index.html, src/ (React), public/ (manifest, sw.js, offline.html, icons)
scripts/  build, create-admin, seed-demo, vapid, icons
tests/    api.test.ts, e2e/two-phones.mjs
```
