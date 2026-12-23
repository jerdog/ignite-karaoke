import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { MiddlewareHandler } from "hono";
import type { Env } from "./env";

const TEAM_HOST = /^[a-z0-9-]+\.cloudflareaccess\.com$/;

/** Accepts `team`, `team.cloudflareaccess.com` or a full https URL; returns null if invalid. */
function normalizeTeam(raw: string): string | null {
  let host = raw.trim().toLowerCase().replace(/^https:\/\//, "").replace(/\/+$/, "");
  if (!host.includes(".")) host = `${host}.cloudflareaccess.com`;
  return TEAM_HOST.test(host) ? `https://${host}` : null;
}

const remoteSets = new Map<string, JWTVerifyGetKey>();

function remoteJwks(team: string): JWTVerifyGetKey {
  let set = remoteSets.get(team);
  if (!set) {
    set = createRemoteJWKSet(new URL(`${team}/cdn-cgi/access/certs`));
    remoteSets.set(team, set);
  }
  return set;
}

const forbidden = (c: Parameters<MiddlewareHandler>[0]) => c.json({ error: "forbidden" }, 403);

export function adminGuard(opts: { jwks?: JWTVerifyGetKey } = {}): MiddlewareHandler<{ Bindings: Env }> {
  return async (c, next) => {
    const rawTeam = c.env.ACCESS_TEAM_DOMAIN?.trim();
    const aud = c.env.ACCESS_AUD?.trim();

    if (!rawTeam && !aud) {
      const host = new URL(c.req.url).hostname;
      if (host === "localhost" || host === "127.0.0.1") return next();
      return forbidden(c);
    }
    if (!rawTeam || !aud) return forbidden(c);

    const team = normalizeTeam(rawTeam);
    const token = c.req.header("Cf-Access-Jwt-Assertion");
    if (!team || !token) return forbidden(c);

    try {
      await jwtVerify(token, opts.jwks ?? remoteJwks(team), { issuer: team, audience: aud });
    } catch {
      return forbidden(c);
    }
    return next();
  };
}
