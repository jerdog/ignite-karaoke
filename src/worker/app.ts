import { Hono, type Context } from "hono";
import { adminGuard } from "./access";
import { sameOriginGuard } from "./csrf";
import type { DeckPoll } from "./deck";
import type { Env } from "./env";
import { adminRoutes } from "./routes/admin";
import { publicRoutes } from "./routes/public";

export interface AppDeps {
  fetchFn: typeof fetch;
  /** Test hook: how losers of the live-fetch claim wait for the winner. */
  deckPoll?: DeckPoll;
}

export function createApp(deps: AppDeps): Hono<{ Bindings: Env }> {
  const app = new Hono<{ Bindings: Env }>();
  app.get("/", (c) => c.redirect("/admin", 302));
  app.get("/api/health", (c) => c.json({ ok: true }));
  app.use("/api/admin/*", adminGuard());
  app.use("/api/admin/*", sameOriginGuard());
  app.route("/api/admin", adminRoutes(deps.fetchFn));
  app.use("/api/public/*", sameOriginGuard());
  app.route("/api/public", publicRoutes(deps.fetchFn, deps.deckPoll));

  // SPA-style page routes: each maps to its built index.html in the assets bundle.
  const page = (asset: string) => (c: Context<{ Bindings: Env }>) =>
    c.env.ASSETS.fetch(new Request(new URL(asset, c.req.url)));
  app.get("/admin", page("/admin/"));
  app.get("/admin/*", page("/admin/"));
  app.get("/show/:eventId", page("/show/"));
  app.get("/play/:eventId/:talkId", page("/play/"));
  return app;
}
