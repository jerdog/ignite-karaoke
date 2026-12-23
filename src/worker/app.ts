import { Hono } from "hono";
import { adminGuard } from "./access";
import { sameOriginGuard } from "./csrf";
import type { Env } from "./env";
import { adminRoutes } from "./routes/admin";

export interface AppDeps {
  fetchFn: typeof fetch;
}

export function createApp(deps: AppDeps): Hono<{ Bindings: Env }> {
  const app = new Hono<{ Bindings: Env }>();
  app.get("/api/health", (c) => c.json({ ok: true }));
  app.use("/api/admin/*", adminGuard());
  app.use("/api/admin/*", sameOriginGuard());
  app.route("/api/admin", adminRoutes(deps.fetchFn));
  return app;
}
