import { env } from "cloudflare:test";
import { createApp } from "../../src/worker/app";

function stubEnv() {
  const requested: string[] = [];
  const ASSETS = {
    fetch: async (input: RequestInfo | URL) => {
      const req = input instanceof Request ? input : new Request(input);
      requested.push(new URL(req.url).pathname);
      return new Response("<html>page</html>", { headers: { "Content-Type": "text/html" } });
    },
  };
  return { requested, env: { ...env, ASSETS } };
}

const cases: [string, string][] = [
  ["/play/abc/def", "/play/"],
  ["/show/abc", "/show/"],
  ["/admin/anything", "/admin/"],
  ["/admin", "/admin/"],
];

it("GET / redirects to /admin", async () => {
  const s = stubEnv();
  const res = await createApp({ fetchFn: fetch }).request("/", {}, s.env);
  expect(res.status).toBe(302);
  expect(res.headers.get("Location")).toBe("/admin");
  expect(s.requested).toEqual([]);
});

for (const [path, asset] of cases) {
  it(`GET ${path} serves the ${asset} asset`, async () => {
    const s = stubEnv();
    const res = await createApp({ fetchFn: fetch }).request(path, {}, s.env);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("<html>page</html>");
    expect(s.requested).toEqual([asset]);
  });
}
