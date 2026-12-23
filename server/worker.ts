// Cloudflare-Einstieg: Worker (statische App über Workers Assets) + ein Durable Object als Server mit SQLite.
// /api/* → Durable Object „main“, alles andere → Dateien aus dist/. Cron jede Minute → Erinnerungen/Eskalationen.
import { DurableObject } from "cloudflare:workers";
import { DoDB } from "./lib/dosql";
import { migrateWith, seedSites, kvGet, kvSet } from "./lib/dbcore";
import { MIGRATIONS } from "./migrations.gen";
import { systemClock } from "./lib/time";
import { createApp } from "./app";
import { loadOrCreateVapid, notificationTick, type VapidKeys } from "./lib/push";
import { retentionCleanup } from "./lib/services";

interface Env {
  ASSETS: { fetch(req: Request): Promise<Response> };
  LION: DurableObjectNamespace<LionDB>;
  BOOTSTRAP_ADMIN_USER?: string;
  BOOTSTRAP_ADMIN_HASH?: string;
  VAPID_SUBJECT?: string;
  DEMO_MODE?: string;
}

/** Erstes Leitstellen-Konto: nur wenn noch KEIN Admin existiert. Passwort muss beim ersten Login geändert werden. */
function bootstrapAdmin(db: DoDB, env: Env, now: number) {
  if (!env.BOOTSTRAP_ADMIN_USER || !env.BOOTSTRAP_ADMIN_HASH) return;
  const hasAdmin = db.query("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").get();
  if (hasAdmin) return;
  db.query("INSERT OR IGNORE INTO users (username, display_name, password_hash, role, active, must_change_pw, created_at) VALUES (?, 'Leitstelle', ?, 'admin', 1, 1, ?)")
    .run(env.BOOTSTRAP_ADMIN_USER, env.BOOTSTRAP_ADMIN_HASH, now);
}

export class LionDB extends DurableObject<Env> {
  private db: DoDB;
  private app!: (req: Request) => Promise<Response>;
  private vapid: VapidKeys | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.db = new DoDB(ctx.storage as any);
    ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      migrateWith(this.db, MIGRATIONS, now);
      seedSites(this.db, now);
      bootstrapAdmin(this.db, env, now);
      this.vapid = await loadOrCreateVapid(env as any, this.db);
      this.app = createApp(this.db, systemClock, { secureCookies: true, demo: env.DEMO_MODE === "1", vapid: this.vapid });
    });
  }

  async fetch(req: Request) { return this.app(req); }

  /** Vom Cron jede Minute: Erinnerungen, Eskalationen; stündlich Aufbewahrung. */
  async tick() {
    await notificationTick(this.db, systemClock, this.vapid);
    const now = Date.now(), last = Number(kvGet(this.db, "retention_at") ?? 0);
    if (now - last > 3_600_000) {
      retentionCleanup(this.db, systemClock, (name) => { this.db.query("DELETE FROM photos WHERE name = ?").run(name); });
      kvSet(this.db, "retention_at", String(now));
    }
    return { ok: true };
  }
}

const main = (env: Env) => env.LION.get(env.LION.idFromName("main"));

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) return main(env).fetch(req);
    return env.ASSETS.fetch(req);
  },
  async scheduled(_e: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(main(env).tick());
  },
};
