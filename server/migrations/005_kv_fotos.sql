-- Interne Werte (z. B. VAPID-Schlüssel für Push) und Fotos direkt in der Datenbank
-- (für Cloudflare: kein Dateisystem; Fotos werden im Browser auf ~0,3 MB verkleinert).
CREATE TABLE IF NOT EXISTS kv (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS photos (
  name  TEXT PRIMARY KEY,
  mime  TEXT NOT NULL,
  data  BLOB NOT NULL
);
