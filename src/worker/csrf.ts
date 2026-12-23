import type { MiddlewareHandler } from "hono";

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/** Rejects cross-site state-changing requests. Requests with neither header (curl, server-to-server) pass. */
export function sameOriginGuard(): MiddlewareHandler {
  return async (c, next) => {
    if (SAFE.has(c.req.method)) return next();
    const site = c.req.header("Sec-Fetch-Site");
    if (site !== undefined && site !== "same-origin") return c.json({ error: "forbidden" }, 403);
    const origin = c.req.header("Origin");
    if (origin !== undefined && origin !== new URL(c.req.url).origin) return c.json({ error: "forbidden" }, 403);
    return next();
  };
}
