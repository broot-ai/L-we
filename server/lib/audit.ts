// Unveränderliches Admin-Journal. Schreibt nur; Änderungen/Löschungen verhindert ein DB-Trigger.
import type { DB } from "./dbcore";

export interface ReqCtx { ip?: string | null; ua?: string | null }
export interface Actor { id: number; display_name?: string; first_name?: string | null; last_name?: string | null; username?: string }

export const fullName = (u: { first_name?: string | null; last_name?: string | null; display_name?: string; username?: string } | null | undefined) =>
  !u ? "System" : [u.first_name, u.last_name].filter(Boolean).join(" ").trim() || u.display_name || u.username || "?";

const stringify = (v: unknown) => (v === undefined || v === null ? null : typeof v === "string" ? v : JSON.stringify(v));

export function audit(db: DB, at: number, actor: Actor | null, action: string, entityType: string | null, entityId: string | number | null,
  opts: { prev?: unknown; next?: unknown; description?: string; ctx?: ReqCtx } = {}) {
  db.query(`INSERT INTO admin_activity_logs (uid, actor_id, actor_name, action, entity_type, entity_id, at, ip, user_agent, prev_value, new_value, description)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    crypto.randomUUID(), actor?.id ?? null, actor ? fullName(actor) : "System", action, entityType, entityId == null ? null : String(entityId), at,
    opts.ctx?.ip ?? null, opts.ctx?.ua ? String(opts.ctx.ua).slice(0, 300) : null, stringify(opts.prev), stringify(opts.next), opts.description ?? null);
}

export function listAudit(db: DB, f: { actor_id?: number; action?: string; entity_type?: string; q?: string; from?: number; to?: number; limit?: number; offset?: number }) {
  const w: string[] = []; const p: any[] = [];
  if (f.actor_id) { w.push("actor_id = ?"); p.push(f.actor_id); }
  if (f.action) { w.push("action = ?"); p.push(f.action); }
  if (f.entity_type) { w.push("entity_type = ?"); p.push(f.entity_type); }
  if (f.from) { w.push("at >= ?"); p.push(f.from); }
  if (f.to) { w.push("at < ?"); p.push(f.to); }
  if (f.q) { w.push("(actor_name LIKE ? OR action LIKE ? OR description LIKE ? OR entity_id LIKE ?)"); const q = `%${f.q}%`; p.push(q, q, q, q); }
  const where = w.length ? "WHERE " + w.join(" AND ") : "";
  const total = (db.query(`SELECT COUNT(*) n FROM admin_activity_logs ${where}`).get(...p) as any).n;
  const rows = db.query(`SELECT * FROM admin_activity_logs ${where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...p, Math.min(f.limit ?? 50, 500), f.offset ?? 0);
  return { total, rows };
}
