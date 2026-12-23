// Benachrichtigungszentrale (Posteingang je Benutzer) + Echtzeit-Signal.
import type { DB } from "./dbcore";
import { ROLES } from "./perms";
import { toAdmins, toUser } from "./realtime";

export interface Notice { category: string; priority?: "info" | "warning" | "critical"; title: string; body?: string; entity_type?: string; entity_id?: string; dedupe_key?: string }

export function notifyUser(db: DB, now: number, userId: number, n: Notice) {
  const r = db.query(`INSERT OR IGNORE INTO inbox (user_id, category, priority, title, body, entity_type, entity_id, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(userId, n.category, n.priority ?? "info", n.title, n.body ?? null, n.entity_type ?? null, n.entity_id ?? null, n.dedupe_key ?? null, now);
  if (r.changes) toUser(userId, { type: "notice", priority: n.priority ?? "info", title: n.title });
  return r.changes > 0;
}

/** an alle aktiven Admins, die das Recht haben (Super Admins immer) */
export function notifyAdmins(db: DB, now: number, perm: string, n: Notice) {
  const admins = db.query("SELECT id, admin_role FROM users WHERE role = 'admin' AND active = 1 AND status = 'active'").all() as any[];
  let any = false;
  for (const a of admins) {
    const role = a.admin_role ?? "custom";
    const ok = role === "custom"
      ? !!db.query("SELECT 1 FROM admin_permissions WHERE user_id = ? AND permission = ?").get(a.id, perm)
      : (ROLES[role]?.perms as string[] | undefined)?.includes(perm);
    if (ok && notifyUser(db, now, a.id, n)) any = true;
  }
  if (any) toAdmins({ type: "notice", priority: n.priority ?? "info", title: n.title });
}

export function listInbox(db: DB, userId: number, f: { unread?: boolean; category?: string; limit?: number }) {
  const w = ["user_id = ?"]; const p: any[] = [userId];
  if (f.unread) w.push("read_at IS NULL");
  if (f.category) { w.push("category = ?"); p.push(f.category); }
  const rows = db.query(`SELECT * FROM inbox WHERE ${w.join(" AND ")} ORDER BY (priority = 'critical' AND read_at IS NULL) DESC, id DESC LIMIT ?`).all(...p, Math.min(f.limit ?? 100, 500));
  const unread = (db.query("SELECT COUNT(*) n FROM inbox WHERE user_id = ? AND read_at IS NULL").get(userId) as any).n;
  return { rows, unread };
}

export function markRead(db: DB, now: number, userId: number, ids: number[] | "all") {
  if (ids === "all") db.query("UPDATE inbox SET read_at = ? WHERE user_id = ? AND read_at IS NULL").run(now, userId);
  else for (const id of ids) db.query("UPDATE inbox SET read_at = ? WHERE user_id = ? AND id = ? AND read_at IS NULL").run(now, userId, id);
}
