-- 1) Ereignis-/Audit-Journal wird auf Wunsch des Betreibers vollständig entfernt (inkl. aller bisherigen Einträge).
DROP TABLE IF EXISTS events;
-- 2) „Eingang allgemein“ / „Ausgang allgemein“ sind nur Überschriften, keine wählbaren Objekte.
UPDATE sites SET active = 0 WHERE code IN ('EINGANG', 'AUSGANG');
