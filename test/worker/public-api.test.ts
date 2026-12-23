import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { getDeck } from "../../src/worker/deck";
import { createApp } from "../../src/worker/app";
import { createEvent, updateEvent } from "../../src/worker/db/events";
import { savePhotoSet, getPhotoSet } from "../../src/worker/db/photos";
import { replacePresenters } from "../../src/worker/db/presenters";
import { createTalk, listTalks } from "../../src/worker/db/talks";
import seedTitles from "../../seed/titles.json";

let counter = 0;
const seen: string[] = [];
let failStatus: number | null = null;
let emptyResults = false;
let delayMs = 0;

const stub: typeof fetch = async (input) => {
  const url = String(input);
  seen.push(url);
  if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
  if (failStatus) return new Response("{}", { status: failStatus });
  if (emptyResults) return new Response("[]", { status: 200 });
  if (url.includes("/dl/")) return new Response("{}", { status: 200 });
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

const app = createApp({ fetchFn: stub, deckPoll: { intervalMs: 10, timeoutMs: 2000 } });
const call = (path: string, init?: RequestInit) => app.request(`http://localhost/api/public${path}`, init, env, createExecutionContext());
const post = (body?: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const liveCalls = () => seen.filter((u) => u.includes("/photos/random")).length;

async function setup(names = ["A", "B", "C"]) {
  const ev = await createEvent(env.DB, "Ev");
  const ps = await replacePresenters(env.DB, ev.id, names.map((name) => ({ name })));
  return { ev, ps };
}

beforeEach(() => { failStatus = null; emptyResults = false; delayMs = 0; seen.length = 0; vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("public show/logo", () => {
  it("lists presenters without admin fields", async () => {
    const { ev, ps } = await setup();
    const res = await call(`/events/${ev.id}/show`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { presenters: { id: string; played: boolean }[]; event: Record<string, unknown> } & Record<string, unknown>;
    expect(body.presenters.map((p) => p.id)).toEqual(ps.map((p) => p.id));
    expect(body.presenters.every((p) => p.played === false)).toBe(true);
    const text = JSON.stringify(body);
    for (const k of ["talks", "topics", "aiProvider"]) expect(text).not.toContain(`"${k}"`);
    expect((await call("/events/nope/show")).status).toBe(404);
    expect((await call(`/events/${ev.id}/logo`)).status).toBe(404);
  });
});

describe("launch", () => {
  it("returns a pre-assigned talk", async () => {
    const { ev, ps } = await setup();
    const t = await createTalk(env.DB, ev.id, { title: "T", searchTerms: ["x"], source: "manual", presenterId: ps[0].id });
    const res = await call(`/events/${ev.id}/presenters/${ps[0].id}/launch`, post());
    expect(((await res.json()) as { talkId: string }).talkId).toBe(t.id);
  });

  it("assigns an unassigned talk", async () => {
    const { ev, ps } = await setup();
    const a = await createTalk(env.DB, ev.id, { title: "A", searchTerms: [], source: "manual" });
    const b = await createTalk(env.DB, ev.id, { title: "B", searchTerms: [], source: "manual" });
    const res = await call(`/events/${ev.id}/presenters/${ps[0].id}/launch`, post());
    const { talkId } = (await res.json()) as { talkId: string };
    expect([a.id, b.id]).toContain(talkId);
    expect((await listTalks(env.DB, ev.id)).find((t) => t.id === talkId)?.presenterId).toBe(ps[0].id);
  });

  it("concurrent launches give one talk", async () => {
    const { ev, ps } = await setup();
    await createTalk(env.DB, ev.id, { title: "A", searchTerms: [], source: "manual" });
    await createTalk(env.DB, ev.id, { title: "B", searchTerms: [], source: "manual" });
    const rs = await Promise.all([1, 2].map(() => call(`/events/${ev.id}/presenters/${ps[0].id}/launch`, post())));
    const ids = await Promise.all(rs.map(async (r) => ((await r.json()) as { talkId: string }).talkId));
    expect(ids[0]).toBe(ids[1]);
    expect((await listTalks(env.DB, ev.id)).filter((t) => t.presenterId === ps[0].id)).toHaveLength(1);
  });

  it("concurrent backup launches give one talk", async () => {
    const { ev, ps } = await setup();
    const rs = await Promise.all([1, 2].map(() => call(`/events/${ev.id}/presenters/${ps[0].id}/launch`, post())));
    const ids = await Promise.all(rs.map(async (r) => ((await r.json()) as { talkId: string }).talkId));
    expect(ids[0]).toBe(ids[1]);
    expect((await listTalks(env.DB, ev.id)).filter((t) => t.presenterId === ps[0].id)).toHaveLength(1);
  });

  it("creates distinct backup talks", async () => {
    const { ev, ps } = await setup();
    for (const p of ps) await call(`/events/${ev.id}/presenters/${p.id}/launch`, post());
    const talks = await listTalks(env.DB, ev.id);
    expect(talks).toHaveLength(3);
    expect(talks.every((t) => t.source === "backup" && (seedTitles as string[]).includes(t.title))).toBe(true);
    expect(new Set(talks.map((t) => t.title)).size).toBe(3);
  });

  it("404s a presenter from another event", async () => {
    const a = await setup(["X"]);
    const b = await setup(["Y"]);
    expect((await call(`/events/${b.ev.id}/presenters/${a.ps[0].id}/launch`, post())).status).toBe(404);
    expect((await call(`/events/${b.ev.id}/presenters/${a.ps[0].id}/played`, post({ played: true }))).status).toBe(404);
  });
});

describe("deck", () => {
  it("returns titles byte-identical", async () => {
    const { ev } = await setup();
    const title = `<b>&"x"</b>`;
    const t = await createTalk(env.DB, ev.id, { title, searchTerms: ["a"], source: "manual" });
    const d = (await (await call(`/events/${ev.id}/talks/${t.id}/deck`)).json()) as { title: string };
    expect(d.title).toBe(title);
  });

  it("includes the Unsplash home link with UNSPLASH_APP_NAME", async () => {
    const { ev } = await setup();
    const t = await createTalk(env.DB, ev.id, { title: "T", searchTerms: ["a"], source: "manual" });
    const res = await app.request(`http://localhost/api/public/events/${ev.id}/talks/${t.id}/deck`, undefined, { ...env, UNSPLASH_APP_NAME: "my app" }, createExecutionContext());
    const d = (await res.json()) as { unsplashUrl: string; photos: { photographerUrl: string }[] };
    expect(d.unsplashUrl).toBe("https://unsplash.com/?utm_source=my%20app&utm_medium=referral");
    expect(d.photos[0].photographerUrl).toContain("utm_source=my%20app");
  });

  it("fetches live photos once", async () => {
    const { ev } = await setup();
    const t = await createTalk(env.DB, ev.id, { title: "T", searchTerms: ["a"], source: "manual" });
    const d1 = (await (await call(`/events/${ev.id}/talks/${t.id}/deck`)).json()) as { photos: unknown[]; source: string };
    const n = liveCalls();
    const d2 = (await (await call(`/events/${ev.id}/talks/${t.id}/deck`)).json()) as { photos: unknown[] };
    expect(liveCalls()).toBe(n);
    expect(n).toBe(1);
    expect(d2.photos).toEqual(d1.photos);
    expect(d1.source).toBe("live");
  });

  it("never reuses a photo another talk in the event already has", async () => {
    const { ev } = await setup();
    const a = await createTalk(env.DB, ev.id, { title: "A", searchTerms: ["a"], source: "manual" });
    const b = await createTalk(env.DB, ev.id, { title: "B", searchTerms: ["a"], source: "manual" });
    // Talk A already holds the next ids the stub will hand out.
    const taken = Array.from({ length: 5 }, (_, i) => counter + 1 + i);
    await savePhotoSet(env.DB, a.id, "live", taken.map((i) => ({
      unsplashId: `p${i}`, url: `https://img/${i}`, photographerName: "U", photographerUrl: "https://unsplash.com/@u",
      downloadLocation: `https://api.unsplash.com/dl/${i}`, alt: null,
    })));
    const d = (await (await call(`/events/${ev.id}/talks/${b.id}/deck`)).json()) as { photos: { unsplashId: string }[] };
    expect(d.photos).toHaveLength(25);
    const ids = new Set(taken.map((i) => `p${i}`));
    expect(d.photos.some((p) => ids.has(p.unsplashId))).toBe(false);
  });

  it("502s on unsplash failure and falls back to prefetched", async () => {
    const { ev } = await setup();
    const t = await createTalk(env.DB, ev.id, { title: "T", searchTerms: ["a"], source: "manual" });
    const pre = Array.from({ length: 25 }, (_, i) => ({ unsplashId: `s${i}`, url: `https://i/${i}`, photographerName: "n", photographerUrl: "u", downloadLocation: `https://api.unsplash.com/dl/s${i}`, alt: null }));
    await savePhotoSet(env.DB, t.id, "prefetched", pre);
    failStatus = 403;
    const res = await call(`/events/${ev.id}/talks/${t.id}/deck`);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "unsplash_unavailable", backupAvailable: true });
    const res2 = await call(`/events/${ev.id}/talks/${t.id}/deck?source=prefetched`);
    expect(res2.status).toBe(200);
    expect(((await res2.json()) as { source: string }).source).toBe("prefetched");
  });

  it("maps raw thrown errors and empty results to errors", async () => {
    const { ev } = await setup();
    const t = await createTalk(env.DB, ev.id, { title: "T", searchTerms: ["a"], source: "manual" });
    const boom = createApp({ fetchFn: async () => { throw new TypeError("network"); } });
    const res = await boom.request(`http://localhost/api/public/events/${ev.id}/talks/${t.id}/deck`, undefined, env, createExecutionContext());
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toBe("unsplash_unavailable");
    const bad = createApp({ fetchFn: async () => new Response("<html>", { status: 200 }) });
    expect((await bad.request(`http://localhost/api/public/events/${ev.id}/talks/${t.id}/deck`, undefined, env, createExecutionContext())).status).toBe(502);
    emptyResults = true;
    const e = await call(`/events/${ev.id}/talks/${t.id}/deck`);
    expect(e.status).toBe(502);
    expect(await getPhotoSet(env.DB, t.id, "live")).toBeNull();
  });

  it("prefetched mode with no set falls back to live", async () => {
    const { ev } = await setup();
    await updateEvent(env.DB, ev.id, { mode: "prefetched" });
    const t = await createTalk(env.DB, ev.id, { title: "T", searchTerms: ["a"], source: "manual" });
    const d = (await (await call(`/events/${ev.id}/talks/${t.id}/deck`)).json()) as { source: string };
    expect(d.source).toBe("live");
  });

  it("404s a talk under the wrong event", async () => {
    const a = await setup();
    const b = await setup();
    const t = await createTalk(env.DB, a.ev.id, { title: "T", searchTerms: [], source: "manual" });
    expect((await call(`/events/${b.ev.id}/talks/${t.id}/deck`)).status).toBe(404);
  });
});

describe("download and played", () => {
  it("triggers download only for stored photos", async () => {
    const { ev } = await setup();
    const t = await createTalk(env.DB, ev.id, { title: "T", searchTerms: ["a"], source: "manual" });
    await call(`/events/${ev.id}/talks/${t.id}/deck`);
    const stored = (await getPhotoSet(env.DB, t.id, "live"))![0];
    expect((await call(`/events/${ev.id}/talks/${t.id}/photos/nope/download`, post())).status).toBe(404);
    const ctx = createExecutionContext();
    const res = await app.request(`http://localhost/api/public/events/${ev.id}/talks/${t.id}/photos/${stored.unsplashId}/download`, post(), env, ctx);
    expect(res.status).toBe(204);
    await waitOnExecutionContext(ctx);
    expect(seen).toContain(stored.downloadLocation);
  });

  it("marks played and unplayed", async () => {
    const { ev, ps } = await setup();
    const played = async () => ((await (await call(`/events/${ev.id}/show`)).json()) as { presenters: { played: boolean }[] }).presenters[0].played;
    expect((await call(`/events/${ev.id}/presenters/${ps[0].id}/played`, post({ played: true }))).status).toBe(204);
    expect(await played()).toBe(true);
    expect((await call(`/events/${ev.id}/presenters/${ps[0].id}/played`, post({ played: false }))).status).toBe(204);
    expect(await played()).toBe(false);
    expect((await call(`/events/${ev.id}/presenters/${ps[0].id}/played`, post({ played: "yes" }))).status).toBe(400);
  });

  it("rejects cross-site writes", async () => {
    const { ev, ps } = await setup();
    const res = await call(`/events/${ev.id}/presenters/${ps[0].id}/played`, { ...post({ played: true }), headers: { "content-type": "application/json", "Sec-Fetch-Site": "cross-site" } });
    expect(res.status).toBe(403);
  });
});

describe("fix round 1", () => {
  it("concurrent first deck calls return the stored set", async () => {
    const { ev } = await setup();
    const t = await createTalk(env.DB, ev.id, { title: "T", searchTerms: ["a"], source: "manual" });
    const rs = await Promise.all([1, 2].map(() => call(`/events/${ev.id}/talks/${t.id}/deck`)));
    const [a, b] = (await Promise.all(rs.map((r) => r.json()))) as { photos: unknown[] }[];
    const stored = await getPhotoSet(env.DB, t.id, "live");
    expect(a.photos).toEqual(b.photos);
    expect(a.photos).toEqual(stored);
  });

  it("rate-limits retries after a failed live fetch", async () => {
    const { ev } = await setup();
    const t = await createTalk(env.DB, ev.id, { title: "T", searchTerms: ["a"], source: "manual" });
    failStatus = 403;
    expect((await call(`/events/${ev.id}/talks/${t.id}/deck`)).status).toBe(502);
    const n = liveCalls();
    expect(n).toBe(1);
    expect((await call(`/events/${ev.id}/talks/${t.id}/deck`)).status).toBe(502);
    expect(liveCalls()).toBe(n);
    await env.DB.prepare("UPDATE talks SET live_fetch_failed_at = ?2 WHERE id = ?1").bind(t.id, new Date(Date.now() - 16_000).toISOString()).run();
    await call(`/events/${ev.id}/talks/${t.id}/deck`);
    expect(liveCalls()).toBe(n + 1);
    // admin clear resets
    await env.DB.prepare("UPDATE talks SET live_fetch_failed_at = ?2 WHERE id = ?1").bind(t.id, new Date().toISOString()).run();
    const del = await app.request(`http://localhost/api/admin/events/${ev.id}/talks/${t.id}/decks/live`, { method: "DELETE" }, env, createExecutionContext());
    expect(del.status).toBe(204);
    const row = await env.DB.prepare("SELECT live_fetch_failed_at AS t FROM talks WHERE id = ?1").bind(t.id).first<{ t: string | null }>();
    expect(row?.t).toBeNull();
  });

  it("fires the download once per photo", async () => {
    const { ev } = await setup();
    const t = await createTalk(env.DB, ev.id, { title: "T", searchTerms: ["a"], source: "manual" });
    await call(`/events/${ev.id}/talks/${t.id}/deck`);
    const stored = (await getPhotoSet(env.DB, t.id, "live"))![0];
    for (let i = 0; i < 2; i++) {
      const ctx = createExecutionContext();
      const res = await app.request(`http://localhost/api/public/events/${ev.id}/talks/${t.id}/photos/${stored.unsplashId}/download`, post(), env, ctx);
      expect(res.status).toBe(204);
      await waitOnExecutionContext(ctx);
    }
    expect(seen.filter((u) => u === stored.downloadLocation)).toHaveLength(1);
  });
});

describe("fix round 2", () => {
  it("5 concurrent first deck calls hit Unsplash once", async () => {
    const { ev } = await setup();
    const t = await createTalk(env.DB, ev.id, { title: "T", searchTerms: ["a"], source: "manual" });
    delayMs = 60;
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => call(`/events/${ev.id}/talks/${t.id}/deck`)));
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    const bodies = (await Promise.all(rs.map((r) => r.json()))) as { photos: unknown[] }[];
    for (const b of bodies) expect(b.photos).toEqual(bodies[0].photos);
    expect(liveCalls()).toBe(1);
  });

  it("reclaims a stale claim", async () => {
    const { ev } = await setup();
    const t = await createTalk(env.DB, ev.id, { title: "T", searchTerms: ["a"], source: "manual" });
    await env.DB.prepare("UPDATE talks SET live_fetch_started_at = ?2 WHERE id = ?1").bind(t.id, new Date(Date.now() - 21_000).toISOString()).run();
    expect((await call(`/events/${ev.id}/talks/${t.id}/deck`)).status).toBe(200);
    expect(liveCalls()).toBe(1);
    const row = await env.DB.prepare("SELECT live_fetch_started_at AS s FROM talks WHERE id = ?1").bind(t.id).first<{ s: string | null }>();
    expect(row?.s).toBeNull();
  });

  it("admin clear releases the claim", async () => {
    const { ev } = await setup();
    const t = await createTalk(env.DB, ev.id, { title: "T", searchTerms: ["a"], source: "manual" });
    await env.DB.prepare("UPDATE talks SET live_fetch_started_at = ?2 WHERE id = ?1").bind(t.id, new Date().toISOString()).run();
    await app.request(`http://localhost/api/admin/events/${ev.id}/talks/${t.id}/decks/live`, { method: "DELETE" }, env, createExecutionContext());
    const row = await env.DB.prepare("SELECT live_fetch_started_at AS s FROM talks WHERE id = ?1").bind(t.id).first<{ s: string | null }>();
    expect(row?.s).toBeNull();
  });
});

describe("fix round 3", () => {
  it("registers the claimed work with waitUntil", async () => {
    const { ev } = await setup();
    const t = await createTalk(env.DB, ev.id, { title: "T", searchTerms: ["a"], source: "manual" });
    const spy = vi.fn();
    const deck = await getDeck(env, stub, ev.id, t.id, "auto", { intervalMs: 10, timeoutMs: 100 }, spy);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toBeInstanceOf(Promise);
    expect("photos" in deck!).toBe(true);
  });

  it("aborts a hung Unsplash request and releases the claim", async () => {
    const { ev } = await setup();
    const t = await createTalk(env.DB, ev.id, { title: "T", searchTerms: ["a"], source: "manual" });
    const hang: typeof fetch = (_in, init) =>
      new Promise((_res, rej) => init?.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError"))));
    const a = createApp({ fetchFn: hang, deckPoll: { intervalMs: 10, timeoutMs: 100, fetchTimeoutMs: 50 } });
    const res = await a.request(`http://localhost/api/public/events/${ev.id}/talks/${t.id}/deck`, undefined, env, createExecutionContext());
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toBe("unsplash_unavailable");
    const row = await env.DB.prepare("SELECT live_fetch_started_at AS s FROM talks WHERE id = ?1").bind(t.id).first<{ s: string | null }>();
    expect(row?.s).toBeNull();
  });
});
