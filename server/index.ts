// Start als eigener Server (Bun). Für Cloudflare siehe server/worker.ts.
import { join, resolve, normalize } from "node:path";
import { openDb, seedSites } from "./lib/db";
import { systemClock, OffsetClock } from "./lib/time";
import { createApp } from "./app";
import { loadOrCreateVapid, notificationTick } from "./lib/push";
import { retentionCleanup } from "./lib/services";
import { ensureSharedAdminPassword, ensureViolations } from "./lib/lion";
import { setTransport } from "./lib/realtime";
import { sessionUser, readCookie } from "./lib/auth";
import { kvSet } from "./lib/dbcore";

const env = process.env;
const root = resolve(import.meta.dir, "..");
const dataDir = resolve(env.DATA_DIR ?? join(root, "data"));
const distDir = join(root, "dist");
const db = openDb(join(dataDir, "prosafe.sqlite"));
const isProd = env.NODE_ENV === "production";
const testTime = env.TEST_TIME_CONTROL === "1" && !isProd;
const clock = testTime ? new OffsetClock() : systemClock;
seedSites(db, clock.now());
if (process.env.SHARED_ADMIN_USER && process.env.SHARED_ADMIN_PASSWORD) await ensureSharedAdminPassword(db as any, process.env.SHARED_ADMIN_USER, process.env.SHARED_ADMIN_PASSWORD, clock.now());

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".json": "application/json",
};
async function serveStatic(req: Request): Promise<Response> {
  let rel = decodeURIComponent(new URL(req.url).pathname);
  if (rel === "/" || !/\.[a-z0-9]+$/i.test(rel)) rel = "/index.html";      // SPA-Routen
  const full = normalize(join(distDir, rel));
  if (!full.startsWith(normalize(distDir))) return new Response("Not found", { status: 404 });
  const f = Bun.file(full);
  if (!(await f.exists())) return new Response("Not found", { status: 404 });
  const ext = rel.slice(rel.lastIndexOf("."));
  return new Response(f, { headers: { "content-type": TYPES[ext] ?? "application/octet-stream", "cache-control": rel.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache" } });
}

const vapid = await loadOrCreateVapid(env, db);
const app = createApp(db, clock, {
  serveStatic,
  secureCookies: env.COOKIE_SECURE ? env.COOKIE_SECURE === "1" : isProd,
  demo: env.DEMO_MODE === "1", vapid, testTimeControl: testTime,
});

const port = Number(env.PORT ?? 8080);
const server = Bun.serve<{ tags: string[] }, {}>({
  port, hostname: env.HOST ?? "0.0.0.0", maxRequestBodySize: 4 * 1024 * 1024,
  async fetch(req, srv) {
    const url = new URL(req.url);
    if (url.pathname === "/api/ws") {
      const origin = req.headers.get("origin");
      if (origin && new URL(origin).host !== url.host) return new Response("Fremder Ursprung", { status: 403 });
      const user = await sessionUser(db, clock, readCookie(req));
      if (!user || user.must_change_pw) return new Response("Bitte anmelden", { status: 401 });
      const tags = user.role === "admin" ? ["admin", "user:" + user.id] : ["user:" + user.id];
      return srv.upgrade(req, { data: { tags } }) ? (undefined as any) : new Response("Upgrade fehlgeschlagen", { status: 400 });
    }
    return app(req, srv);
  },
  websocket: {
    open(ws) { for (const t of ws.data.tags) ws.subscribe(t); ws.send(JSON.stringify({ type: "hello", server_time: clock.now() })); },
    message(ws, m) { if (m === "ping") ws.send(JSON.stringify({ type: "pong", server_time: clock.now() })); },
  },
});
setTransport((tag, ev) => server.publish(tag, JSON.stringify(ev)));
const tick = () => { try { kvSet(db, "last_tick_at", String(clock.now())); ensureViolations(db, clock.now()); } catch (e) { console.error("tick", e); } };
tick(); setInterval(tick, 15_000);
const delPhoto = (name: string) => db.query("DELETE FROM photos WHERE name = ?").run(name);
setInterval(() => { notificationTick(db, clock, vapid).catch((e) => console.error("push", e)); }, 10_000);
const retention = () => { try { retentionCleanup(db, clock, delPhoto); } catch (e) { console.error("retention", e); } };
setInterval(retention, 3_600_000); retention();
console.log(`Lion Security läuft auf http://localhost:${server.port}  ${env.DEMO_MODE === "1" ? "[Demomodus]" : ""}${testTime ? " [Testzeit]" : ""}`);
