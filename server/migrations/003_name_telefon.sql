-- Bei der Dienstanmeldung trägt der Mitarbeiter Vor- und Nachname sowie Telefonnummer ein.
-- Gespeichert am Dienst (die Leitstelle sieht, wer auf dem Posten steht und wie er erreichbar ist).
ALTER TABLE shifts ADD COLUMN worker_name TEXT;
ALTER TABLE shifts ADD COLUMN worker_phone TEXT;
