import { app } from "./app.js";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { config } from "./config.js";
import { startBriefSchedule } from "./services/brief.js";
import { startWatch } from "./services/watch.js";
import { startKeyHealth } from "./services/keys.js";
import { startBudget } from "./services/budget.js";
import { localAnalystPreviewEnabled } from "./services/local-preview.js";
const here = dirname(fileURLToPath(import.meta.url));
const webDist = join(here, "..", "web", "dist");
// Production: serve the built React app with an SPA fallback. In development the
// Vite dev server proxies /api to this process instead.
if (existsSync(join(webDist, "index.html"))) {
  const indexHtml = readFileSync(join(webDist, "index.html"), "utf8");
  app.use("/*", serveStatic({ root: "web/dist" }));
  app.get("/*", (c) => c.html(indexHtml));
} else {
  app.get("/", (c) => c.text("Mopao Terminal API is running. Build the web app (cd web && pnpm build) or use the Vite dev server."));
}

serve({ fetch: app.fetch, port: config.port, ...(localAnalystPreviewEnabled()?{hostname:"127.0.0.1"}:{}) }, (info) => {
  console.log(`Mopao Terminal listening on http://localhost:${info.port} (model: ${config.model})`);
  if (process.env.MOPAO_BACKGROUND_AUTOMATION !== 'false') {
    startBriefSchedule();
    startWatch();
    startKeyHealth();
    startBudget();
  }
});
