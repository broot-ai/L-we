-- Sprache des Kontos (für Push-Texte): de | ru | en
ALTER TABLE users ADD COLUMN lang TEXT NOT NULL DEFAULT 'de';
