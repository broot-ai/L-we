// Baut den Client nach dist/ (Bun-Bundler: TypeScript + JSX, mit Hash im Dateinamen).
import { rmSync, mkdirSync, cpSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, basename } from "node:path";
const root = resolve(import.meta.dir, "..");
const dist = join(root, "dist");
rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, "assets"), { recursive: true });
const r = await Bun.build({
  entrypoints: [join(root, "web/src/main.tsx")],
  outdir: join(dist, "assets"),
  naming: "[name]-[hash].[ext]",
  minify: true, target: "browser", sourcemap: "none",
  define: { "process.env.NODE_ENV": '"production"' },
});
if (!r.success) { console.error(r.logs); process.exit(1); }
const files = r.outputs.map((o) => "/assets/" + basename(o.path));
const js = files.filter((f) => f.endsWith(".js")), css = files.filter((f) => f.endsWith(".css"));
cpSync(join(root, "web/public"), dist, { recursive: true });
const html = readFileSync(join(root, "web/index.html"), "utf8")
  .replace("<!--CSS-->", css.map((f) => `<link rel="stylesheet" href="${f}">`).join(""))
  .replace("<!--JS-->", js.map((f) => `<script type="module" src="${f}"></script>`).join(""));
writeFileSync(join(dist, "index.html"), html);
const buildId = Date.now().toString(36);
const sw = readFileSync(join(dist, "sw.js"), "utf8").replace("__BUILD_ID__", buildId).replace("__ASSETS__", files.map((f) => JSON.stringify(f)).join(", "));
writeFileSync(join(dist, "sw.js"), sw);
console.log("Build ok:", files.join(", "));
