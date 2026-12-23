-- Lion Security: Rollen & Rechte, Mitarbeiter-Profile, Objekte, Zuweisungen, Verstöße,
-- unveränderliches Admin-Journal, Admin-Sitzungen, Benachrichtigungszentrale, Schicht-Korrekturen.
-- Bestehende Daten bleiben erhalten (nur Spalten/Tabellen ergänzt).

-- ── Benutzer: Mitarbeiter und Administratoren in einer Tabelle, Rolle entscheidet ──
ALTER TABLE users ADD COLUMN uid TEXT;
ALTER TABLE users ADD COLUMN first_name TEXT;
ALTER TABLE users ADD COLUMN last_name TEXT;
ALTER TABLE users ADD COLUMN phone TEXT;
ALTER TABLE users ADD COLUMN phone_verified INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active';          -- pending | active | suspended | archived
ALTER TABLE users ADD COLUMN admin_role TEXT;                                   -- super_admin | operations_manager | dispatcher | hr_manager | auditor | custom
ALTER TABLE users ADD COLUMN totp_secret TEXT;
ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN last_activity_at INTEGER;
ALTER TABLE users ADD COLUMN updated_at INTEGER;
ALTER TABLE users ADD COLUMN source TEXT NOT NULL DEFAULT 'admin';            -- admin | self
UPDATE users SET uid = lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-a' || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6))) WHERE uid IS NULL;
UPDATE users SET status = CASE WHEN active = 1 THEN 'active' ELSE 'suspended' END;
UPDATE users SET admin_role = 'super_admin' WHERE role = 'admin';
UPDATE users SET first_name = display_name WHERE first_name IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS users_uid ON users(uid);
CREATE UNIQUE INDEX IF NOT EXISTS users_phone ON users(phone) WHERE phone IS NOT NULL;

-- Rechte einzelner Administratoren (bei Rolle „custom“ maßgeblich; sonst Rollenvorlage)
CREATE TABLE IF NOT EXISTS admin_permissions (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  PRIMARY KEY (user_id, permission)
);

-- ── Objekte ──
ALTER TABLE sites ADD COLUMN uid TEXT;
ALTER TABLE sites ADD COLUMN name TEXT;
ALTER TABLE sites ADD COLUMN address TEXT;
ALTER TABLE sites ADD COLUMN city TEXT;
ALTER TABLE sites ADD COLUMN description TEXT;
ALTER TABLE sites ADD COLUMN contact_name TEXT;
ALTER TABLE sites ADD COLUMN contact_phone TEXT;
ALTER TABLE sites ADD COLUMN status TEXT NOT NULL DEFAULT 'active';          -- active | inactive | maintenance
ALTER TABLE sites ADD COLUMN updated_at INTEGER;
UPDATE sites SET uid = lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-a' || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6))) WHERE uid IS NULL;
UPDATE sites SET status = CASE WHEN active = 1 THEN 'active' ELSE 'inactive' END;
CREATE UNIQUE INDEX IF NOT EXISTS sites_uid ON sites(uid);

CREATE TABLE IF NOT EXISTS employee_object_assignments (
  id            INTEGER PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id),
  site_id       INTEGER NOT NULL REFERENCES sites(id),
  assigned_at   INTEGER NOT NULL,
  assigned_by   INTEGER REFERENCES users(id),
  unassigned_at INTEGER,
  unassigned_by INTEGER REFERENCES users(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS assign_active ON employee_object_assignments(user_id, site_id) WHERE unassigned_at IS NULL;
CREATE INDEX IF NOT EXISTS assign_site ON employee_object_assignments(site_id);

-- ── Schichten: Status, Sitzung, Einstellungs-Stand zum Zeitpunkt des Beginns ──
ALTER TABLE shifts ADD COLUMN uid TEXT;
ALTER TABLE shifts ADD COLUMN status TEXT;                -- scheduled | active | completed | interrupted | invalid
ALTER TABLE shifts ADD COLUMN session_id TEXT;
ALTER TABLE shifts ADD COLUMN warn_min INTEGER NOT NULL DEFAULT 3;
ALTER TABLE shifts ADD COLUMN critical_min INTEGER NOT NULL DEFAULT 10;
ALTER TABLE shifts ADD COLUMN settings_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE shifts ADD COLUMN source TEXT NOT NULL DEFAULT 'employee';    -- employee | admin
ALTER TABLE shifts ADD COLUMN created_by INTEGER REFERENCES users(id);
ALTER TABLE shifts ADD COLUMN invalid_reason TEXT;
UPDATE shifts SET uid = lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-a' || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6))) WHERE uid IS NULL;
UPDATE shifts SET status = CASE WHEN ended_at IS NULL THEN 'active' WHEN end_reason = 'admin' THEN 'interrupted' ELSE 'completed' END WHERE status IS NULL;
CREATE INDEX IF NOT EXISTS shifts_status ON shifts(status);

-- Korrekturen an Schichten: Originalwerte bleiben nachvollziehbar
CREATE TABLE IF NOT EXISTS shift_adjustments (
  id         INTEGER PRIMARY KEY,
  shift_id   INTEGER NOT NULL,
  admin_id   INTEGER NOT NULL REFERENCES users(id),
  field      TEXT NOT NULL,
  old_value  TEXT,
  new_value  TEXT,
  reason     TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS adj_shift ON shift_adjustments(shift_id);

-- ── Verstöße ──
CREATE TABLE IF NOT EXISTS violations (
  id          INTEGER PRIMARY KEY,
  uid         TEXT NOT NULL UNIQUE,
  shift_id    INTEGER,                    -- bleibt als Nummer erhalten, auch wenn die Schicht gelöscht wird
  user_id     INTEGER NOT NULL REFERENCES users(id),
  site_id     INTEGER REFERENCES sites(id),
  type        TEXT NOT NULL CHECK (type IN ('missed_checkin','late_checkin','unauthorized_end','invalid_shift','manual')),
  due_at      INTEGER,                    -- betroffenes Kontrollfenster
  occurred_at INTEGER NOT NULL,
  overdue_ms  INTEGER NOT NULL DEFAULT 0,
  resolved_at INTEGER,                    -- Zeitpunkt der späten Meldung (falls erfolgt)
  source      TEXT NOT NULL CHECK (source IN ('system','admin')),
  created_by  INTEGER REFERENCES users(id),
  comment     TEXT,
  status      TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','under_review','confirmed','disputed','resolved')),
  employee_name TEXT,                     -- Momentaufnahme, damit Historie bei Namensänderung erhalten bleibt
  object_label  TEXT,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
-- Ein Kontrollfenster erzeugt genau EINEN automatischen Verstoß
CREATE UNIQUE INDEX IF NOT EXISTS violations_window ON violations(shift_id, due_at) WHERE source = 'system' AND type IN ('missed_checkin','late_checkin');
CREATE INDEX IF NOT EXISTS violations_user ON violations(user_id, occurred_at);
CREATE INDEX IF NOT EXISTS violations_site ON violations(site_id, occurred_at);
CREATE INDEX IF NOT EXISTS violations_at ON violations(occurred_at);

-- Verlauf eines Verstoßes (Kommentare, interne Notizen, Statuswechsel) – nur anfügen, nie ändern
CREATE TABLE IF NOT EXISTS violation_events (
  id           INTEGER PRIMARY KEY,
  violation_id INTEGER NOT NULL REFERENCES violations(id),
  actor_id     INTEGER REFERENCES users(id),
  kind         TEXT NOT NULL,             -- created | comment | note | status | overdue_update
  from_status  TEXT,
  to_status    TEXT,
  body         TEXT,
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS vev_violation ON violation_events(violation_id);

-- Kommentare der Leitstelle zu Mitarbeitern/Schichten (Live-Monitoring)
CREATE TABLE IF NOT EXISTS dispatcher_comments (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id),   -- betroffener Mitarbeiter
  shift_id    INTEGER,
  author_id   INTEGER NOT NULL REFERENCES users(id),
  body        TEXT NOT NULL,
  handed_to   INTEGER REFERENCES users(id),             -- „an anderen Disponenten übergeben“
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS dc_user ON dispatcher_comments(user_id, created_at);

-- ── Unveränderliches Admin-Journal (es gibt keine Route zum Ändern/Löschen) ──
CREATE TABLE IF NOT EXISTS admin_activity_logs (
  id          INTEGER PRIMARY KEY,
  uid         TEXT NOT NULL UNIQUE,
  actor_id    INTEGER REFERENCES users(id),
  actor_name  TEXT,
  action      TEXT NOT NULL,
  entity_type TEXT,
  entity_id   TEXT,
  at          INTEGER NOT NULL,
  ip          TEXT,
  user_agent  TEXT,
  prev_value  TEXT,
  new_value   TEXT,
  description TEXT
);
CREATE INDEX IF NOT EXISTS aal_at ON admin_activity_logs(at);
CREATE INDEX IF NOT EXISTS aal_actor ON admin_activity_logs(actor_id, at);
CREATE TRIGGER IF NOT EXISTS aal_no_update BEFORE UPDATE ON admin_activity_logs BEGIN SELECT RAISE(ABORT, 'admin_activity_logs ist unveränderlich'); END;
CREATE TRIGGER IF NOT EXISTS aal_no_delete BEFORE DELETE ON admin_activity_logs BEGIN SELECT RAISE(ABORT, 'admin_activity_logs ist unveränderlich'); END;

-- ── Sitzungen: serverseitig erfasst ──
ALTER TABLE sessions ADD COLUMN uid TEXT;
ALTER TABLE sessions ADD COLUMN last_activity_at INTEGER;
ALTER TABLE sessions ADD COLUMN ended_at INTEGER;
ALTER TABLE sessions ADD COLUMN end_reason TEXT;          -- manual_logout | session_timeout | forced_logout | security_revocation
ALTER TABLE sessions ADD COLUMN ip TEXT;
ALTER TABLE sessions ADD COLUMN user_agent TEXT;
CREATE INDEX IF NOT EXISTS sessions_active ON sessions(user_id, ended_at);

-- ── Benachrichtigungszentrale (zusätzlich zur Push-Warteschlange „notifications“) ──
CREATE TABLE IF NOT EXISTS inbox (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  category    TEXT NOT NULL,             -- shift | confirmation | violation | critical | employee | admin | system
  priority    TEXT NOT NULL DEFAULT 'info' CHECK (priority IN ('info','warning','critical')),
  title       TEXT NOT NULL,
  body        TEXT,
  entity_type TEXT,
  entity_id   TEXT,
  dedupe_key  TEXT,
  created_at  INTEGER NOT NULL,
  read_at     INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS inbox_dedupe ON inbox(user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS inbox_user ON inbox(user_id, read_at, created_at);

-- ── Einstellungen versioniert ──
CREATE TABLE IF NOT EXISTS settings_history (
  id         INTEGER PRIMARY KEY,
  version    INTEGER NOT NULL,
  key        TEXT NOT NULL,
  old_value  TEXT,
  new_value  TEXT,
  admin_id   INTEGER REFERENCES users(id),
  created_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO kv (key, value) VALUES ('settings_version', '1');

-- Bestehende Mitarbeiter behalten Zugriff auf alle aktiven Objekte (danach steuert die Leitstelle die Zuweisungen)
INSERT OR IGNORE INTO employee_object_assignments (user_id, site_id, assigned_at)
  SELECT u.id, s.id, CAST(strftime('%s','now') AS INTEGER) * 1000 FROM users u, sites s WHERE u.role = 'guard' AND s.active = 1;
