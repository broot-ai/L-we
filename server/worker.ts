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
import { ensureSharedAdminPassword, ensureViolations } from "./lib/lion";
import { setTransport } from "./lib/realtime";
import { sessionUser, readCookie } from "./lib/auth";

interface Env {
  ASSETS: { fetch(req: Request): Promise<Response> };
  LION: DurableObjectNamespace<LionDB>;
  BOOTSTRAP_ADMIN_USER?: string;
  BOOTSTRAP_ADMIN_HASH?: string;
  SHARED_ADMIN_USER?: string;
  SHARED_ADMIN_PASSWORD?: string; // Cloudflare-Secret, nie im Repository
  VAPID_SUBJECT?: string;
  DEMO_MODE?: string;
}

/** Erstes Leitstellen-Konto: nur wenn noch KEIN Admin existiert. Passwort muss beim ersten Login geändert werden. */
function bootstrapAdmin(db: DoDB, env: Env, now: number) {
  if (!env.BOOTSTRAP_ADMIN_USER || !env.BOOTSTRAP_ADMIN_HASH) return;
  const hasAdmin = db.query("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").get();
  if (hasAdmin) return;
  db.query(`INSERT OR IGNORE INTO users (username, display_name, password_hash, role, active, must_change_pw, created_at, uid, first_name, last_name, status, admin_role, source, updated_at)
            VALUES (?, 'Leitstelle', ?, 'admin', 1, 1, ?, ?, 'Leitstelle', 'Admin', 'active', 'super_admin', 'admin', ?)`)
    .run(env.BOOTSTRAP_ADMIN_USER, env.BOOTSTRAP_ADMIN_HASH, now, crypto.randomUUID(), now);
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
      if (env.SHARED_ADMIN_USER && env.SHARED_ADMIN_PASSWORD) await ensureSharedAdminPassword(this.db as any, env.SHARED_ADMIN_USER, env.SHARED_ADMIN_PASSWORD, now);
      this.vapid = await loadOrCreateVapid(env as any, this.db);
      this.app = createApp(this.db, systemClock, { secureCookies: true, demo: env.DEMO_MODE === "1", vapid: this.vapid });
      // Echtzeit: Ereignisse an offene WebSockets mit passendem Tag (admin / user:<id>)
      setTransport((tag, ev) => {
        const msg = JSON.stringify(ev);
        for (const ws of this.ctx.getWebSockets(tag)) { try { ws.send(msg); } catch { /* Verbindung weg */ } }
      });
    });
  }

  async fetch(req: Request) {
    const url = new URL(req.url);
    if (url.pathname === "/api/ws") return this.socket(req, url);
    return this.app(req);
  }

  /** WebSocket nur mit gültiger Sitzung und vom eigenen Ursprung (Schutz vor fremden Seiten). */
  private async socket(req: Request, url: URL) {
    if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("Upgrade erwartet", { status: 426 });
    const origin = req.headers.get("origin");
    if (origin && new URL(origin).host !== url.host) return new Response("Fremder Ursprung", { status: 403 });
    const user = await sessionUser(this.db, systemClock, readCookie(req));
    if (!user || user.must_change_pw) return new Response("Bitte anmelden", { status: 401 });
    const pair = new WebSocketPair();
    const tags = user.role === "admin" ? ["admin", "user:" + user.id] : ["user:" + user.id];
    this.ctx.acceptWebSocket(pair[1], tags);
    pair[1].send(JSON.stringify({ type: "hello", server_time: Date.now() }));
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer) {
    if (msg === "ping") ws.send(JSON.stringify({ type: "pong", server_time: Date.now() }));
  }
  async webSocketClose(ws: WebSocket, code: number) { try { ws.close(code, "bye"); } catch { /* schon zu */ } }

  /** Vom Cron jede Minute: Erinnerungen, Eskalationen; stündlich Aufbewahrung. */
  async tick() {
    kvSet(this.db, "last_tick_at", String(Date.now()));
    ensureViolations(this.db, Date.now());          // Verstöße/Kritisch-Meldungen auch ohne offene Leitstelle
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
