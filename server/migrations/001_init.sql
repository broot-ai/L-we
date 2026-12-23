-- ProSafe – Grundschema (SQLite)
-- Alle Zeitstempel: UTC, Millisekunden seit 1970 (INTEGER).
-- Anzeige erfolgt im Client in Europe/Berlin.

PRAGMA foreign_keys = ON;

CREATE TABLE users (
  id               INTEGER PRIMARY KEY,
  username         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name     TEXT NOT NULL,
  password_hash    TEXT NOT NULL,
  role             TEXT NOT NULL CHECK (role IN ('guard','admin')),
  active           INTEGER NOT NULL DEFAULT 1,
  must_change_pw   INTEGER NOT NULL DEFAULT 1,
  created_at       INTEGER NOT NULL
);

CREATE TABLE sessions (
  token_hash   TEXT PRIMARY KEY,           -- SHA-256 des Cookie-Tokens, Token selbst wird nie gespeichert
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

-- Objekte: nur Codes, keine Namen, keine Zuordnung zu Personen.
CREATE TABLE sites (
  id         INTEGER PRIMARY KEY,
  code       TEXT NOT NULL UNIQUE,
  active     INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE shifts (
  id              INTEGER PRIMARY KEY,
  user_id         INTEGER NOT NULL REFERENCES users(id),
  site_id         INTEGER NOT NULL REFERENCES sites(id),
  shift_type      TEXT NOT NULL CHECK (shift_type IN ('day','night')),
  started_at      INTEGER NOT NULL,      -- tatsächlicher Beginn (Serverzeit)
  planned_start   INTEGER NOT NULL,      -- Soll-Fenster laut Einstellungen
  planned_end     INTEGER NOT NULL,
  interval_min    INTEGER NOT NULL,      -- Meldeintervall, beim Start festgeschrieben
  next_due_at     INTEGER,               -- nächste fällige Meldung; NULL wenn beendet
  last_checkin_at INTEGER,
  ended_at        INTEGER,               -- tatsächliches Ende
  end_reason      TEXT CHECK (end_reason IN ('user','admin')),
  closed_by       INTEGER REFERENCES users(id),
  close_reason    TEXT
);
-- Ein Mitarbeiter kann nie zwei offene Schichten haben (auch bei parallelen Anfragen).
CREATE UNIQUE INDEX shifts_one_open_per_user ON shifts(user_id) WHERE ended_at IS NULL;
CREATE INDEX shifts_site ON shifts(site_id, started_at);
CREATE INDEX shifts_started ON shifts(started_at);

CREATE TABLE checkins (
  id              INTEGER PRIMARY KEY,
  shift_id        INTEGER NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users(id),
  request_id      TEXT NOT NULL,         -- Idempotenz-Schlüssel vom Client
  due_at          INTEGER NOT NULL,      -- Frist, die mit dieser Meldung erfüllt wurde
  checked_at      INTEGER NOT NULL,      -- Serverzeit des Eingangs
  overdue_ms      INTEGER NOT NULL,      -- Verspätung ab Fristablauf (0 = pünktlich)
  UNIQUE (shift_id, request_id),
  UNIQUE (shift_id, due_at)              -- pro Frist genau eine Meldung
);

-- "Zur Kenntnis genommen": Leitstelle quittiert eine Überfälligkeit. Setzt nichts zurück.
CREATE TABLE acknowledgements (
  id          INTEGER PRIMARY KEY,
  shift_id    INTEGER NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
  due_at      INTEGER NOT NULL,
  admin_id    INTEGER NOT NULL REFERENCES users(id),
  comment     TEXT,
  created_at  INTEGER NOT NULL
);

CREATE TABLE incidents (
  id           INTEGER PRIMARY KEY,
  shift_id     INTEGER REFERENCES shifts(id) ON DELETE SET NULL,
  site_id      INTEGER NOT NULL REFERENCES sites(id),
  user_id      INTEGER NOT NULL REFERENCES users(id),
  category     TEXT NOT NULL CHECK (category IN ('Sachschaden','Technische Störung','Unbefugter Zutritt','Sonstiges')),
  urgency      TEXT NOT NULL CHECK (urgency IN ('niedrig','mittel','hoch')),
  description  TEXT NOT NULL,
  photo_file   TEXT,                     -- Dateiname im privaten Speicher, nie öffentlich
  photo_mime   TEXT,
  status       TEXT NOT NULL DEFAULT 'Neu' CHECK (status IN ('Neu','In Bearbeitung','Erledigt')),
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
CREATE INDEX incidents_user ON incidents(user_id, created_at);
CREATE INDEX incidents_status ON incidents(status, created_at);

CREATE TABLE incident_comments (
  id           INTEGER PRIMARY KEY,
  incident_id  INTEGER NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  author_id    INTEGER NOT NULL REFERENCES users(id),
  body         TEXT NOT NULL,
  created_at   INTEGER NOT NULL
);

CREATE TABLE handover_notes (
  id          INTEGER PRIMARY KEY,
  site_id     INTEGER NOT NULL REFERENCES sites(id),
  shift_id    INTEGER REFERENCES shifts(id) ON DELETE SET NULL,
  author_id   INTEGER NOT NULL REFERENCES users(id),
  body        TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX handover_site ON handover_notes(site_id, created_at);

-- Ereignis- und Audit-Journal (Schichtereignisse + Admin-Aktionen).
CREATE TABLE events (
  id          INTEGER PRIMARY KEY,
  at          INTEGER NOT NULL,
  actor_id    INTEGER REFERENCES users(id),
  actor_role  TEXT,
  action      TEXT NOT NULL,
  entity      TEXT,
  entity_id   INTEGER,
  details     TEXT                       -- JSON
);
CREATE INDEX events_at ON events(at);

CREATE TABLE push_subscriptions (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint   TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

-- Ausgehende Benachrichtigungen (Erinnerung/Eskalation), verhindert Doppelversand
-- und wird vom Service Worker abgeholt (Push ohne Inhalt → keine Daten beim Push-Dienst).
CREATE TABLE notifications (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,             -- reminder | escalation
  shift_id    INTEGER REFERENCES shifts(id) ON DELETE CASCADE,
  due_at      INTEGER,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  delivered   INTEGER NOT NULL DEFAULT 0,
  UNIQUE (user_id, kind, shift_id, due_at)
);
