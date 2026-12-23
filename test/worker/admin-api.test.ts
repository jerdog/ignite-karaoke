import { env } from "cloudflare:test";
import { createApp } from "../../src/worker/app";
import { createEvent } from "../../src/worker/db/events";
import { createTalk } from "../../src/worker/db/talks";
import { getPhotoSet } from "../../src/worker/db/photos";
import { replacePresenters } from "../../src/worker/db/presenters";

let counter = 0;
const seen: string[] = [];
let failStatus: number | null = null;
let emptyResults = false;

const stub: typeof fetch = async (input) => {
  const url = String(input);
  seen.push(url);
  if (failStatus) return new Response("{}", { status: failStatus });
  if (emptyResults) return new Response("[]", { status: 200 });
  const n = Number(new URL(url).searchParams.get("count") ?? "1");
  const photos = Array.from({ length: n }, () => {
    const i = ++counter;
    return {
      id: `p${i}`, urls: { regular: `https://img/${i}` }, user: { name: `U${i}`, links: { html: `https://unsplash.com/@u${i}` } },
      links: { download_location: `https://api.unsplash.com/dl/${i}` }, alt_description: null,
    };
  });
  return new Response(JSON.stringify(photos), { status: 200 });
};

const app = createApp({ fetchFn: stub });
const call = (path: string, init?: RequestInit, host = "localhost") => app.request(`http://${host}/api/admin${path}`, init, env);
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => { emptyResults = false; failStatus = null; seen.length = 0; });

describe("admin events", () => {
  it("create -> get -> patch -> get round trip", async () => {
    const created = await call("/events", json("POST", { name: "Conf" }));
    expect(created.status).toBe(201);
    const ev = (await created.json()) as { id: string };
    const patched = await call(`/events/${ev.id}`, json("PATCH", { slideCount: 8 }));
    expect(patched.status).toBe(200);
    const got = (await (await call(`/events/${ev.id}`)).json()) as { event: { slideCount: number; name: string } };
    expect(got.event.slideCount).toBe(8);
    expect(got.event.name).toBe("Conf");
    const named = (await (await app.request(`http://localhost/api/admin/events/${ev.id}`, undefined, { ...env, UNSPLASH_APP_NAME: "my_app" })).json()) as { unsplashUrl: string };
    expect(named.unsplashUrl).toBe("https://unsplash.com/?utm_source=my_app&utm_medium=referral");
    expect((await call("/events")).status).toBe(200);
  });

  it("rejects out-of-range settings", async () => {
    const ev = await createEvent(env.DB, "V");
    expect((await call(`/events/${ev.id}`, json("PATCH", { slideCount: 30 }))).status).toBe(400);
    expect((await call(`/events/${ev.id}`, json("PATCH", { delaySeconds: 4 }))).status).toBe(400);
    expect((await call(`/events/${ev.id}`, { method: "PATCH", body: "{nope" })).status).toBe(400);
    expect((await call("/events", json("POST", { name: "  " }))).status).toBe(400);
  });

  it("404s a missing event and deletes", async () => {
    expect((await call("/events/nope")).status).toBe(404);
    const ev = await createEvent(env.DB, "D");
    expect((await call(`/events/${ev.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await call(`/events/${ev.id}`)).status).toBe(404);
  });

  it("forbids non-localhost without Access env", async () => {
    expect((await call("/events", undefined, "example.com")).status).toBe(403);
  });
});

describe("admin CSRF and content type", () => {
  const post = (headers: Record<string, string>) =>
    call("/events", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ name: "X" }) });
  it("rejects cross-site writes", async () => {
    expect((await post({ Origin: "https://evil.example" })).status).toBe(403);
    expect((await post({ "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
  });
  it("allows same-origin and header-less writes", async () => {
    expect((await post({ Origin: "http://localhost" })).status).toBe(201);
    expect((await post({})).status).toBe(201);
  });
  it("rejects non-JSON content type", async () => {
    const res = await call("/events", { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ name: "X" }) });
    expect(res.status).toBe(400);
  });
});

describe("admin logo", () => {
  it("413 on oversize, 415 on non-image, 204 on good", async () => {
    const ev = await createEvent(env.DB, "L");
    const put = (body: BodyInit, type: string) => call(`/events/${ev.id}/logo`, { method: "PUT", headers: { "content-type": type }, body });
    expect((await put(new Uint8Array(1_000_001), "image/png")).status).toBe(413);
    expect((await put(new Uint8Array(10), "text/plain")).status).toBe(415);
    expect((await put(new Uint8Array(0), "image/png")).status).toBe(400);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
    expect((await put(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "image/png")).status).toBe(415);
    expect((await put(new TextEncoder().encode("<svg onload=alert(1)/>"), "image/svg+xml")).status).toBe(415);
    expect((await put(png, "image/png")).status).toBe(204);
    const got = (await (await call(`/events/${ev.id}`)).json()) as { event: { hasLogo: boolean } };
    expect(got.event.hasLogo).toBe(true);
    expect((await call(`/events/${ev.id}/logo`, { method: "DELETE" })).status).toBe(204);
  });
});

describe("admin presenters, suggestions, talks", () => {
  it("replaces presenters", async () => {
    const ev = await createEvent(env.DB, "P");
    const res = await call(`/events/${ev.id}/presenters`, json("PUT", [{ name: "A" }, { name: "B" }]));
    expect(res.status).toBe(200);
    expect(((await res.json()) as unknown[]).length).toBe(2);
    expect((await call(`/events/${ev.id}/presenters`, json("PUT", [{ name: "" }]))).status).toBe(400);
  });

  it("suggestions fall back to backup and exclude existing titles", async () => {
    const ev = await createEvent(env.DB, "S");
    await createTalk(env.DB, ev.id, { title: "Existing", searchTerms: ["x"], source: "manual" });
    const res = await call(`/events/${ev.id}/suggestions`, json("POST", { count: 5 }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { suggestions: { title: string }[]; source: string };
    expect(body.source).toBe("backup");
    expect(body.suggestions.length).toBe(5);
    expect(body.suggestions.map((s) => s.title)).not.toContain("Existing");
    expect((await call(`/events/${ev.id}/suggestions`, json("POST", { count: 31 }))).status).toBe(400);
  });

  it("creates, patches, deletes talks; presenter conflict 409", async () => {
    const ev = await createEvent(env.DB, "T");
    const [p] = await replacePresenters(env.DB, ev.id, [{ name: "P" }]);
    const mk = async (title: string) => {
      const r = await call(`/events/${ev.id}/talks`, json("POST", { title, searchTerms: ["a"] }));
      expect(r.status).toBe(201);
      return (await r.json()) as { id: string; source: string };
    };
    const t1 = await mk("One");
    const t2 = await mk("Two");
    expect(t1.source).toBe("manual");
    expect((await call(`/events/${ev.id}/talks`, json("POST", { title: "", searchTerms: ["a"] }))).status).toBe(400);
    expect((await call(`/events/${ev.id}/talks/${t1.id}`, json("PATCH", { presenterId: p.id }))).status).toBe(200);
    expect((await call(`/events/${ev.id}/talks/${t2.id}`, json("PATCH", { presenterId: p.id }))).status).toBe(409);
    expect((await call(`/events/${ev.id}/talks/${t2.id}`, json("PATCH", { presenterId: "other" }))).status).toBe(400);
    expect((await call(`/events/${ev.id}/talks/${t1.id}`, json("PATCH", { presenterId: null }))).status).toBe(200);
    expect((await call(`/events/${ev.id}/talks/${t2.id}`, { method: "DELETE" })).status).toBe(204);
  });

  it("404s a talk from another event", async () => {
    const a = await createEvent(env.DB, "A");
    const b = await createEvent(env.DB, "B");
    const t = await createTalk(env.DB, a.id, { title: "T", searchTerms: ["x"], source: "manual" });
    expect((await call(`/events/${b.id}/talks/${t.id}`, json("PATCH", { title: "Z" }))).status).toBe(404);
    expect((await call(`/events/${b.id}/talks/${t.id}`, { method: "DELETE" })).status).toBe(404);
    expect((await call(`/events/${b.id}/talks/${t.id}/prefetch`, { method: "POST" })).status).toBe(404);
    expect((await call(`/events/${b.id}/talks/${t.id}/decks/live`, { method: "DELETE" })).status).toBe(404);
  });
});

describe("admin decks", () => {
  it("prefetch fetches slideCount + spares and stores them", async () => {
    const ev = await createEvent(env.DB, "F");
    const t = await createTalk(env.DB, ev.id, { title: "T", searchTerms: ["cats"], source: "manual" });
    const res = await call(`/events/${ev.id}/talks/${t.id}/prefetch`, { method: "POST" });
    expect(res.status).toBe(200);
    expect(new URL(seen[0]).searchParams.get("count")).toBe("25");
    expect(((await res.json()) as unknown[]).length).toBe(25);
    expect((await getPhotoSet(env.DB, t.id, "prefetched"))!.length).toBe(25);
  });

  it("prefetch maps unsplash failure to 502", async () => {
    const ev = await createEvent(env.DB, "F2");
    const t = await createTalk(env.DB, ev.id, { title: "T", searchTerms: ["cats"], source: "manual" });
    failStatus = 403;
    const res = await call(`/events/${ev.id}/talks/${t.id}/prefetch`, { method: "POST" });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "unsplash_unavailable" });
  });

  it("swap changes only that position; DELETE deck clears", async () => {
    const ev = await createEvent(env.DB, "W");
    const t = await createTalk(env.DB, ev.id, { title: "T", searchTerms: ["cats"], source: "manual" });
    const base = `/events/${ev.id}/talks/${t.id}`;
    expect((await call(`${base}/prefetch/3/swap`, { method: "POST" })).status).toBe(404);
    await call(`${base}/prefetch`, { method: "POST" });
    const before = (await getPhotoSet(env.DB, t.id, "prefetched"))!;
    const res = await call(`${base}/prefetch/3/swap`, { method: "POST" });
    expect(res.status).toBe(200);
    const photo = (await res.json()) as { unsplashId: string };
    const after = (await getPhotoSet(env.DB, t.id, "prefetched"))!;
    expect(after.length).toBe(before.length);
    after.forEach((p, i) => {
      if (i === 3) expect(p.unsplashId).toBe(photo.unsplashId);
      else expect(p).toEqual(before[i]);
    });
    expect(after[3].unsplashId).not.toBe(before[3].unsplashId);
    expect((await call(`${base}/prefetch/99/swap`, { method: "POST" })).status).toBe(400);
    expect((await call(`${base}/decks/bogus`, { method: "DELETE" })).status).toBe(400);
    expect((await call(`${base}/decks/prefetched`, { method: "DELETE" })).status).toBe(204);
    expect(await getPhotoSet(env.DB, t.id, "prefetched")).toBeNull();
  });

  it("swap with empty Unsplash results returns 502 and leaves the set unchanged", async () => {
    const ev = await createEvent(env.DB, "E");
    const t = await createTalk(env.DB, ev.id, { title: "T", searchTerms: ["cats"], source: "manual" });
    const base = `/events/${ev.id}/talks/${t.id}`;
    await call(`${base}/prefetch`, { method: "POST" });
    const before = await getPhotoSet(env.DB, t.id, "prefetched");
    emptyResults = true;
    const res = await call(`${base}/prefetch/2/swap`, { method: "POST" });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "not_enough_photos" });
    expect(await getPhotoSet(env.DB, t.id, "prefetched")).toEqual(before);
  });
});
