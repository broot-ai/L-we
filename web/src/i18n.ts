// Zweisprachige Oberfläche (DE/EN). Quelltexte sind Deutsch; t() liefert die englische Fassung, wenn EN gewählt ist.
// Hinweis: Fehlermeldungen vom Server bleiben Deutsch.
import { useEffect, useState } from "react";

export type Lang = "de" | "en";
let lang: Lang = (() => { try { return (localStorage.getItem("ls_lang") as Lang) || "de"; } catch { return "de"; } })();
const subs = new Set<() => void>();
export const getLang = () => lang;
export function setLang(l: Lang) { lang = l; try { localStorage.setItem("ls_lang", l); } catch { /* egal */ } document.documentElement.lang = l; subs.forEach((f) => f()); }
export function useLang() {
  const [, set] = useState(0);
  useEffect(() => { const f = () => set((x) => x + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  return lang;
}

const EN: Record<string, string> = {
  // Navigation
  "Dashboard": "Dashboard", "Live-Monitoring": "Live monitoring", "Verstöße": "Violations", "Verstoß": "Violation", "Schicht": "Shift", "Objekte": "Sites", "Mitarbeiter": "Employees",
  "Schichten": "Shifts", "Analytics": "Analytics", "Administratoren": "Administrators", "Admin-Journal": "Admin activity log", "Sitzungen": "Sessions",
  "Einstellungen": "Settings", "Benachrichtigungen": "Notifications", "Vorkommnisse": "Incidents", "Profil & Sicherheit": "Profile & security",
  "Betrieb": "Operations", "Verwaltung": "Management", "System": "System", "Objekt-Raster": "Post grid",
  // Allgemein
  "Abmelden": "Log out", "Suchen…": "Search…", "Speichern": "Save", "Abbrechen": "Cancel", "Schließen": "Close", "Zurück": "Back", "Neu laden": "Reload",
  "Wird geladen…": "Loading…", "Keine Einträge.": "No entries.", "Alle": "All", "Filter zurücksetzen": "Reset filters", "Export CSV": "Export CSV",
  "Export Excel": "Export Excel", "Drucken / PDF": "Print / PDF", "Details": "Details", "Anlegen": "Create", "Bearbeiten": "Edit", "Löschen": "Delete",
  "Status": "Status", "Name": "Name", "Telefon": "Phone", "Objekt": "Site", "Beginn": "Start", "Ende": "End", "Dauer": "Duration", "Typ": "Type",
  "Grund": "Reason", "Kommentar": "Comment", "Zeit": "Time", "Aktion": "Action", "Quelle": "Source", "Von": "From", "Bis": "To", "Zeitraum": "Period",
  "Heute": "Today", "7 Tage": "7 days", "30 Tage": "30 days", "90 Tage": "90 days", "Gesamt": "Total", "Ja": "Yes", "Nein": "No",
  "Live verbunden": "Live connected", "Aktualisierung alle 15 s": "Refreshing every 15 s", "Mehr laden": "Load more", "Seite": "Page",
  "Personal-Nr.": "Employee no.", "Vorname": "First name", "Nachname": "Last name", "Passwort": "Password", "Benutzername": "Username",
  "Rolle": "Role", "Rechte": "Permissions", "Zuletzt aktiv": "Last active", "Registriert": "Registered", "Adresse": "Address", "Ort": "City",
  "Beschreibung": "Description", "Ansprechpartner": "Contact person", "Kontakt-Telefon": "Contact phone", "Code": "Code",
  // Status
  "SAFE": "SAFE", "PENDING": "PENDING", "OVERDUE": "OVERDUE", "CRITICAL": "CRITICAL", "OFFLINE": "OFFLINE",
  "Bestätigt": "Confirmed", "Bald fällig": "Due soon", "Überfällig": "Overdue", "Kritisch": "Critical", "Nicht im Dienst": "Off duty",
  "aktiv": "active", "wartet auf Freigabe": "pending approval", "gesperrt": "suspended", "archiviert": "archived", "inaktiv": "inactive", "Wartung": "maintenance",
  "Neu": "New", "In Prüfung": "Under review", "Angefochten": "Disputed", "Erledigt": "Resolved",
  "Kontrollmeldung verpasst": "Missed check-in", "Verspätete Meldung": "Late check-in", "Unberechtigtes Schichtende": "Unauthorized end", "Ungültige Schicht": "Invalid shift", "Manuell erfasst": "Manual",
  "abgeschlossen": "completed", "unterbrochen": "interrupted", "ungültig": "invalid", "läuft": "active",
  // Dashboard
  "Mitarbeiter gesamt": "Total employees", "Aktive Schichten": "Active shifts", "Aktive Objekte": "Active sites", "Bestätigt (SAFE)": "Confirmed (SAFE)",
  "Bald fällig (PENDING)": "Due soon (PENDING)", "Überfällig (OVERDUE)": "Overdue", "Kritisch (CRITICAL)": "Critical", "Verstöße heute": "Violations today",
  "Kritische Ereignisse": "Critical events", "Keine kritischen Ereignisse.": "No critical events.", "Letzte Verstöße": "Recent violations", "Im Dienst": "On duty",
  "Warten auf Freigabe": "Awaiting approval", "Beendet heute": "Completed today", "Nächste Frist": "Next due", "Letzte Meldung": "Last check-in", "seit": "for",
  "Quittieren": "Acknowledge", "Anrufen": "Call", "Kommentar / Übergabe": "Comment / hand over", "Schicht beenden": "End shift", "Profil": "Profile",
  "Im Dienst (alle)": "On duty (all)", "Bestätigt ": "Confirmed ", "Alle Mitarbeiter": "All employees", "Beendet": "Completed",
  "Cron-Prüfung": "Background check", "läuft nicht": "not running",
  // Mitarbeiter
  "Mitarbeiter anlegen": "Create employee", "Freigeben": "Approve", "Sperren": "Suspend", "Entsperren": "Restore", "Archivieren": "Archive",
  "Passwort zurücksetzen": "Reset password", "Zugewiesene Objekte": "Assigned sites", "Zugewiesene Mitarbeiter": "Assigned employees", "Die zuverlässigsten Mitarbeiter": "Most reliable employees", "Die meisten Verstöße": "Most violations", "Niemand im Dienst.": "Nobody on duty.", "Niemand zugewiesen.": "Nobody assigned.", "Objekt zuweisen": "Assign site", "Entfernen": "Remove",
  "Statistik": "Statistics", "Bestätigungen": "Confirmations", "Pünktlichkeit": "Punctuality", "Ø Verspätung": "Avg. delay", "Stunden": "Hours",
  "Disponenten-Kommentare": "Dispatcher comments", "Verlauf": "History", "Übergeben an": "Hand over to", "Hinzufügen": "Add",
  // Objekte / Schichten / Verstöße
  "Objekt anlegen": "Create site", "Aktuell im Dienst": "Currently on duty", "Schicht anlegen": "Create shift", "Korrigieren": "Adjust",
  "Ungültig markieren": "Mark invalid", "Korrekturen": "Adjustments", "Meldungen": "Check-ins", "Verstoß erfassen": "Record violation",
  "Interne Notiz": "Internal note", "Status ändern": "Change status", "Frist": "Due", "Verspätung": "Delay", "Erkannt": "Detected",
  // Admins / Journal / Sitzungen
  "Administrator anlegen": "Create administrator", "Gerät": "Device", "Browser": "Browser", "IP": "IP", "Beendet durch": "Ended by",
  "Sitzung beenden": "End session", "Nur aktive": "Active only", "Vorher": "Before", "Nachher": "After", "Administrator": "Administrator",
  "Abgemeldet": "Logged out", "Zeitüberschreitung": "Timed out", "Erzwungen": "Forced", "Sicherheitsgründe": "Security revocation",
  // Einstellungen
  "Kontrollintervall (min)": "Check-in interval (min)", "Vorwarnung PENDING (min vor Frist)": "PENDING warning (min before due)",
  "CRITICAL nach (min Überfälligkeit)": "CRITICAL after (min overdue)", "Auf laufende Schichten anwenden": "Apply to running shifts",
  "Sicherung herunterladen": "Download backup", "Systemzustand": "System health", "Änderungsverlauf": "Change history",
  // Profil
  "Zwei-Faktor-Anmeldung": "Two-factor sign-in", "Einrichten": "Set up", "Aktivieren": "Enable", "Deaktivieren": "Disable", "Passwort ändern": "Change password",
  "Sprache": "Language", "Alle als gelesen markieren": "Mark all as read", "Ungelesen": "Unread",
  // Mitarbeiter-App
  "Meine Statistik": "My statistics", "Meine Schichten": "My shifts", "Registrieren": "Register", "Anmelden": "Sign in", "Konto erstellen": "Create account",
  "Telefonnummer oder Benutzername": "Phone or username", "Passwort wiederholen": "Repeat password",
};

export function t(s: string): string { return lang === "en" ? EN[s] ?? s : s; }
