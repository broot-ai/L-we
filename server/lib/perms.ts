// Rollen & Rechte. Jede geschützte Route prüft serverseitig mit requirePerm().
import type { DB } from "./dbcore";
import { forbidden } from "./errors";

export const PERMISSIONS = [
  "dashboard.view", "live.view",
  "employees.view", "employees.create", "employees.edit", "employees.suspend", "employees.archive", "employees.reset_password",
  "objects.view", "objects.create", "objects.edit", "objects.deactivate",
  "shifts.view", "shifts.create", "shifts.edit", "shifts.invalidate", "shifts.delete",
  "violations.view", "violations.manage",
  "incidents.view", "incidents.manage",
  "analytics.view", "reports.export",
  "admins.view", "admins.manage",
  "audit.view", "sessions.view", "sessions.manage",
  "settings.view", "settings.manage",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ALL = [...PERMISSIONS] as Permission[];
const VIEW = ALL.filter((p) => p.endsWith(".view"));

export const PERM_LABELS: Record<Permission, string> = {
  "dashboard.view": "Dashboard ansehen", "live.view": "Live-Monitoring & Quittieren",
  "employees.view": "Mitarbeiter ansehen", "employees.create": "Mitarbeiter anlegen", "employees.edit": "Mitarbeiter bearbeiten/freigeben",
  "employees.suspend": "Mitarbeiter sperren", "employees.archive": "Mitarbeiter archivieren", "employees.reset_password": "Passwörter zurücksetzen",
  "objects.view": "Objekte ansehen", "objects.create": "Objekte anlegen", "objects.edit": "Objekte bearbeiten", "objects.deactivate": "Objekte deaktivieren",
  "shifts.view": "Schichten ansehen", "shifts.create": "Schichten manuell anlegen", "shifts.edit": "Schichten korrigieren/beenden",
  "shifts.invalidate": "Schichten ungültig markieren", "shifts.delete": "Schichten löschen",
  "violations.view": "Verstöße ansehen", "violations.manage": "Verstöße bearbeiten/anlegen",
  "incidents.view": "Vorkommnisse ansehen", "incidents.manage": "Vorkommnisse bearbeiten",
  "analytics.view": "Analytics ansehen", "reports.export": "Berichte exportieren",
  "admins.view": "Administratoren ansehen", "admins.manage": "Administratoren verwalten",
  "audit.view": "Admin-Journal ansehen", "sessions.view": "Sitzungen ansehen", "sessions.manage": "Sitzungen beenden",
  "settings.view": "Einstellungen ansehen", "settings.manage": "Einstellungen ändern",
};

export const ROLES: Record<string, { label: string; perms: Permission[] }> = {
  super_admin: { label: "Super Admin", perms: ALL },
  operations_manager: {
    label: "Operations Manager",
    perms: ALL.filter((p) => !p.startsWith("admins.") && p !== "sessions.manage" && p !== "settings.manage"),
  },
  dispatcher: {
    label: "Dispatcher",
    perms: ["dashboard.view", "live.view", "employees.view", "objects.view", "shifts.view", "shifts.edit", "violations.view", "violations.manage", "incidents.view", "incidents.manage"],
  },
  hr_manager: {
    label: "HR Manager",
    perms: ["dashboard.view", "employees.view", "employees.create", "employees.edit", "employees.suspend", "employees.archive", "employees.reset_password",
      "objects.view", "shifts.view", "violations.view", "analytics.view", "reports.export"],
  },
  auditor: { label: "Auditor", perms: [...VIEW, "reports.export"] as Permission[] },
  custom: { label: "Custom Admin", perms: [] },
};

export interface AdminLike { id: number; role: string; admin_role?: string | null }

export function permsOf(db: DB, u: AdminLike): Set<Permission> {
  if (u.role !== "admin") return new Set();
  const role = u.admin_role ?? "custom";
  if (role === "custom") {
    const rows = db.query("SELECT permission FROM admin_permissions WHERE user_id = ?").all(u.id) as { permission: string }[];
    return new Set(rows.map((r) => r.permission).filter((p): p is Permission => (PERMISSIONS as readonly string[]).includes(p)));
  }
  return new Set(ROLES[role]?.perms ?? []);
}

export function hasPerm(db: DB, u: AdminLike, p: Permission) { return permsOf(db, u).has(p); }

export function requirePerm(db: DB, u: AdminLike, p: Permission) {
  if (u.role !== "admin" || !hasPerm(db, u, p)) throw forbidden(`Keine Berechtigung (${p}).`);
}

export const isSuper = (u: AdminLike) => u.role === "admin" && u.admin_role === "super_admin";
