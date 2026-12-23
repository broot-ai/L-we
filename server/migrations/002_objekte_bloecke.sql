-- Objektliste ersetzt: die 33 alten Codes werden DEAKTIVIERT (nicht gelöscht),
-- damit alte Schichten, Meldungen und das Journal ihre Zuordnung behalten.
-- Die neuen 18 Objekte (Haus 1–8, Eingang 1–2, Ausgang 1–2, Streife 1–6) legt der Server beim Start an.
UPDATE sites SET active = 0 WHERE code IN ('MG010', 'MG015', 'MG020', 'MG030', 'ZW030', 'ZW040-2', 'ZW040', 'ZW050', 'MG100', 'MG110', 'MG120', 'MG130', 'MG260', 'MG430', 'ZW440', 'MG440', 'MG450', 'ZW450', 'MG460', 'MG470', 'MG480', 'MG490', 'MG500', 'MG520', 'MG530', 'ZW530', 'MG540', 'MG550', 'ZW550', 'MG560', 'MG570', 'MG580', 'MG590');
