import { Hono } from "hono";
import type { Env } from "./env";

export interface AppDeps {
  fetchFn: typeof fetch;
}

export function createApp(_deps: AppDeps): Hono<{ Bindings: Env }> {
  const app = new Hono<{ Bindings: Env }>();
  app.get("/api/health", (c) => c.json({ ok: true }));
  return app;
}
