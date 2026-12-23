import { env } from "cloudflare:test";
import { createApp } from "../../src/worker/app";

it("GET /api/health returns ok", async () => {
  const res = await createApp({ fetchFn: fetch }).request("/api/health", {}, env);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
});
