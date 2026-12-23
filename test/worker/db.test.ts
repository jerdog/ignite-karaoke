import { env } from "cloudflare:test";
import { newId } from "../../src/worker/ids";
import { createEvent, getEvent, deleteEvent, updateEvent, listEvents, setLogo, getLogo } from "../../src/worker/db/events";
import { replacePresenters, listPresenters, setPlayed } from "../../src/worker/db/presenters";
import { createTalk, getTalk, listTalks, assignRandomUnassigned } from "../../src/worker/db/talks";
import { savePhotoSet, getPhotoSet, listEventPhotoIds } from "../../src/worker/db/photos";
import type { Photo } from "../../src/shared/types";

const db = env.DB;
const photo = (n: number): Photo => ({
  unsplashId: `u${n}`, url: `https://img/${n}`, photographerName: `P${n}`,
  photographerUrl: `https://unsplash.com/@p${n}`, downloadLocation: `https://api/dl/${n}`, alt: null,
});

describe("newId", () => {
  it("produces 21 url-safe chars, unique", () => {
    const ids = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      const id = newId();
      expect(id).toMatch(/^[A-Za-z0-9_-]{21}$/);
      ids.add(id);
    }
    expect(ids.size).toBe(1000);
  });
});

describe("events", () => {
  it("creates with defaults", async () => {
    const e = await createEvent(db, "Connect.Tech");
    expect(e).toMatchObject({ name: "Connect.Tech", slideCount: 20, delaySeconds: 15, mode: "live", contentFilter: "high", aiProvider: null, topics: [], hasLogo: false });
    expect(e.intro.subtitle).toBe("Connect.Tech style!");
    expect(await getEvent(db, e.id)).toEqual(e);
  });

  it("updates, lists newest first, logo round-trips, missing returns null", async () => {
    const a = await createEvent(db, "A");
    const b = await createEvent(db, "B");
    const upd = await updateEvent(db, a.id, { slideCount: 10, topics: ["x"], aiProvider: "anthropic" });
    expect(upd).toMatchObject({ slideCount: 10, topics: ["x"], aiProvider: "anthropic", name: "A" });
    const ids = (await listEvents(db)).map((e) => e.id);
    expect(ids.indexOf(b.id)).toBeLessThan(ids.indexOf(a.id));
    expect(await updateEvent(db, "nope", { name: "z" })).toBeNull();
    expect(await getLogo(db, a.id)).toBeNull();
    await setLogo(db, a.id, new Uint8Array([1, 2, 3]).buffer, "image/png");
    expect((await getEvent(db, a.id))!.hasLogo).toBe(true);
    const logo = await getLogo(db, a.id);
    expect(logo!.type).toBe("image/png");
    expect(logo!.bytes).toBeInstanceOf(ArrayBuffer);
    expect([...new Uint8Array(await new Response(logo!.bytes).arrayBuffer())]).toEqual([1, 2, 3]);
    await setLogo(db, a.id, null, null);
    expect((await getEvent(db, a.id))!.hasLogo).toBe(false);
  });
});

describe("presenters", () => {
  it("replacePresenters keeps ids and reorders", async () => {
    const e = await createEvent(db, "E");
    const first = await replacePresenters(db, e.id, [{ name: "A" }, { name: "B" }]);
    const bId = first[1].id;
    await setPlayed(db, e.id, bId, true);
    const second = await replacePresenters(db, e.id, [{ id: bId, name: "B" }, { name: "C" }]);
    expect(second.map((p) => p.name)).toEqual(["B", "C"]);
    expect(second[0].id).toBe(bId);
    expect(second[0].playedAt).not.toBeNull();
    expect(second.map((p) => p.position)).toEqual([0, 1]);
    expect((await listPresenters(db, e.id)).length).toBe(2);
  });

  it("setPlayed is scoped to the event", async () => {
    const e1 = await createEvent(db, "E1");
    const e2 = await createEvent(db, "E2");
    const [p] = await replacePresenters(db, e1.id, [{ name: "A" }]);
    expect(await setPlayed(db, e2.id, p.id, true)).toBe(false);
    expect(await setPlayed(db, e1.id, p.id, true)).toBe(true);
    expect(await setPlayed(db, e1.id, p.id, false)).toBe(true);
    expect((await listPresenters(db, e1.id))[0].playedAt).toBeNull();
  });
});

describe("talks", () => {
  it("deleting a presenter nulls the talk's presenterId", async () => {
    const e = await createEvent(db, "E");
    const [p] = await replacePresenters(db, e.id, [{ name: "A" }]);
    const t = await createTalk(db, e.id, { title: "T", searchTerms: ["a"], source: "manual", presenterId: p.id });
    await replacePresenters(db, e.id, []);
    expect((await getTalk(db, e.id, t.id))!.presenterId).toBeNull();
  });

  it("assignRandomUnassigned", async () => {
    const e = await createEvent(db, "E");
    const [p1, p2] = await replacePresenters(db, e.id, [{ name: "A" }, { name: "B" }]);
    await createTalk(db, e.id, { title: "T1", searchTerms: [], source: "ai", presenterId: p1.id });
    const free = await createTalk(db, e.id, { title: "T2", searchTerms: ["s"], source: "ai" });
    const got = await assignRandomUnassigned(db, e.id, p2.id);
    expect(got).toMatchObject({ id: free.id, presenterId: p2.id, searchTerms: ["s"] });
    expect(await assignRandomUnassigned(db, e.id, p1.id)).toBeNull();
    expect((await listTalks(db, e.id)).length).toBe(2);
  });

  it("rejects a second talk for the same presenter", async () => {
    const e = await createEvent(db, "E");
    const [p] = await replacePresenters(db, e.id, [{ name: "A" }]);
    await createTalk(db, e.id, { title: "T1", searchTerms: [], source: "ai", presenterId: p.id });
    await expect(createTalk(db, e.id, { title: "T2", searchTerms: [], source: "ai", presenterId: p.id })).rejects.toThrow();
  });
});

describe("photos", () => {
  it("saves in order; null for unsaved kind", async () => {
    const e = await createEvent(db, "E");
    const t = await createTalk(db, e.id, { title: "T", searchTerms: [], source: "ai" });
    await savePhotoSet(db, t.id, "live", [photo(1), photo(2), photo(3)]);
    expect(await getPhotoSet(db, t.id, "live")).toEqual([photo(1), photo(2), photo(3)]);
    expect(await getPhotoSet(db, t.id, "prefetched")).toBeNull();
  });

  it("lists photo ids used across an event, minus the set being replaced", async () => {
    const e = await createEvent(db, "E");
    const other = await createEvent(db, "Other");
    const a = await createTalk(db, e.id, { title: "A", searchTerms: [], source: "ai" });
    const b = await createTalk(db, e.id, { title: "B", searchTerms: [], source: "ai" });
    const x = await createTalk(db, other.id, { title: "X", searchTerms: [], source: "ai" });
    await savePhotoSet(db, a.id, "live", [photo(1), photo(2)]);
    await savePhotoSet(db, a.id, "prefetched", [photo(3)]);
    await savePhotoSet(db, b.id, "live", [photo(4), photo(1)]);
    await savePhotoSet(db, x.id, "live", [photo(9)]);
    expect([...(await listEventPhotoIds(db, e.id))].sort()).toEqual(["u1", "u2", "u3", "u4"]);
    expect([...(await listEventPhotoIds(db, e.id, { talkId: a.id, kind: "live" }))].sort()).toEqual(["u1", "u3", "u4"]);
  });

  it("deleteEvent cascades", async () => {
    const e = await createEvent(db, "E");
    const [p] = await replacePresenters(db, e.id, [{ name: "A" }]);
    const t = await createTalk(db, e.id, { title: "T", searchTerms: [], source: "ai", presenterId: p.id });
    await savePhotoSet(db, t.id, "live", [photo(1)]);
    expect(await deleteEvent(db, e.id)).toBe(true);
    expect(await deleteEvent(db, e.id)).toBe(false);
    expect(await getEvent(db, e.id)).toBeNull();
    expect(await getTalk(db, e.id, t.id)).toBeNull();
    expect(await getPhotoSet(db, t.id, "live")).toBeNull();
    expect(await listPresenters(db, e.id)).toEqual([]);
  });
});
