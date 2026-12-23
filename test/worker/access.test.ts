import { Hono } from "hono";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { adminGuard } from "../../src/worker/access";
import type { Env } from "../../src/worker/env";

const TEAM = "https://myteam.cloudflareaccess.com";
const AUD = "aud-123";

let privateKey: CryptoKey;
let jwks: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  const jwk = await exportJWK(pair.publicKey);
  jwks = createLocalJWKSet({ keys: [{ ...jwk, alg: "RS256", kid: "k1" }] });
});

function makeApp() {
  const app = new Hono<{ Bindings: Env }>();
  app.use("/x", adminGuard({ jwks }));
  app.get("/x", (c) => c.text("ok"));
  return app;
}

function call(url: string, env: Partial<Env>, headers: Record<string, string> = {}) {
  return makeApp().request(url, { headers }, env as Env);
}

function sign(opts: { aud?: string; iss?: string; exp?: string | number } = {}) {
  return new SignJWT({})
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer(opts.iss ?? TEAM)
    .setAudience(opts.aud ?? AUD)
    .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
    .setExpirationTime(opts.exp ?? "1h")
    .sign(privateKey);
}

const access = { ACCESS_TEAM_DOMAIN: "myteam", ACCESS_AUD: AUD };

describe("adminGuard", () => {
  it("allows localhost when Access is unconfigured", async () => {
    expect((await call("http://localhost/x", {})).status).toBe(200);
    expect((await call("http://127.0.0.1/x", {})).status).toBe(200);
  });

  it("rejects non-local hosts when Access is unconfigured", async () => {
    const res = await call("https://karaoke.example.com/x", {});
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "forbidden" });
  });

  it("rejects lookalike hostnames", async () => {
    expect((await call("https://localhost.evil.com/x", {})).status).toBe(403);
  });

  it("fails closed on partial config, even on localhost", async () => {
    expect((await call("http://localhost/x", { ACCESS_TEAM_DOMAIN: "myteam" })).status).toBe(403);
    expect((await call("http://localhost/x", { ACCESS_AUD: AUD })).status).toBe(403);
  });

  it("rejects a missing header when configured", async () => {
    expect((await call("http://localhost/x", access)).status).toBe(403);
  });

  it("rejects garbage tokens", async () => {
    const res = await call("https://k.example.com/x", access, { "Cf-Access-Jwt-Assertion": "nope" });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "forbidden" });
  });

  it("accepts a valid token", async () => {
    const token = await sign();
    const res = await call("https://k.example.com/x", access, { "Cf-Access-Jwt-Assertion": token });
    expect(res.status).toBe(200);
  });

  it("accepts all team domain formats", async () => {
    const token = await sign();
    for (const team of ["myteam", "myteam.cloudflareaccess.com", `${TEAM}`, `${TEAM}/`]) {
      const res = await call(
        "https://k.example.com/x",
        { ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: AUD },
        { "Cf-Access-Jwt-Assertion": token },
      );
      expect(res.status, team).toBe(200);
    }
  });

  it("rejects the wrong audience", async () => {
    const token = await sign({ aud: "other" });
    const res = await call("https://k.example.com/x", access, { "Cf-Access-Jwt-Assertion": token });
    expect(res.status).toBe(403);
  });

  it("rejects the wrong issuer", async () => {
    const token = await sign({ iss: "https://evil.cloudflareaccess.com" });
    const res = await call("https://k.example.com/x", access, { "Cf-Access-Jwt-Assertion": token });
    expect(res.status).toBe(403);
  });

  it("rejects an expired token", async () => {
    const token = await sign({ exp: Math.floor(Date.now() / 1000) - 60 });
    const res = await call("https://k.example.com/x", access, { "Cf-Access-Jwt-Assertion": token });
    expect(res.status).toBe(403);
  });
});
