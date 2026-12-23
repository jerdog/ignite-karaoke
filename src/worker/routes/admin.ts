import { Hono, type Context } from "hono";
import { LIMITS, type DeckKind, type EventDetail, type Photo, type TalkSource } from "../../shared/types";
import { availableProviders, generateSuggestions } from "../ai/registry";
import { createEvent, deleteEvent, getEvent, listEvents, setLogo, updateEvent } from "../db/events";
import { clearPhotoSet, getPhotoSet, listEventPhotoIds, replacePhotoAt, savePhotoSet } from "../db/photos";
import { listPresenters, replacePresenters } from "../db/presenters";
import { finishLiveFetch, createTalk, deleteTalk, getTalk, listTalks, updateTalk } from "../db/talks";
import type { Env } from "../env";
import { UnsplashError, fetchDeckPhotos, unsplashHomeUrl } from "../unsplash";
import {
  parseCount, parseEventPatch, parseName, parsePresenterList, parseSearchTerms, parseTalkTitle, type Parsed,
} from "./admin-validate";

type C = Context<{ Bindings: Env }>;

const notFound = (c: C) => c.json({ error: "not_found" }, 404);
const badRequest = (c: C, error: string) => c.json({ error }, 400);

export async function readJson(c: C): Promise<unknown | undefined> {
  const ct = (c.req.header("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (ct !== "application/json") return undefined;
  try {
    return await c.req.json();
  } catch {
    return undefined;
  }
}

/** Reads and validates a JSON body; returns the value or a ready 400 response. */
async function body<T>(c: C, parse: (b: unknown) => Parsed<T>): Promise<{ value: T } | { res: Response }> {
  const raw = await readJson(c);
  if (raw === undefined) return { res: badRequest(c, "JSON body with Content-Type application/json required") };
  const r = parse(raw);
  return r.ok ? { value: r.value } : { res: badRequest(c, r.error) };
}

const LOGO_MAGIC: Record<string, (b: Uint8Array) => boolean> = {
  "image/png": (b) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v),
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/gif": (b) => ["GIF87a", "GIF89a"].some((h) => [...h].every((ch, i) => b[i] === ch.charCodeAt(0))),
  "image/webp": (b) => [..."RIFF"].every((ch, i) => b[i] === ch.charCodeAt(0)) && [..."WEBP"].every((ch, i) => b[8 + i] === ch.charCodeAt(0)),
};

export const isUnique = (err: unknown) => /UNIQUE/i.test(err instanceof Error ? `${err.message} ${String(err.cause ?? "")}` : String(err));

export function adminRoutes(fetchFn: typeof fetch): Hono<{ Bindings: Env }> {
  const r = new Hono<{ Bindings: Env }>();
  const appName = (c: C) => c.env.UNSPLASH_APP_NAME ?? "ignite_karaoke";

  async function fetchPhotos(
    c: C, terms: string[], count: number, contentFilter: "low" | "high", exclude: ReadonlySet<string>,
  ): Promise<Photo[] | Response> {
    try {
      return await fetchDeckPhotos({ fetchFn, accessKey: c.env.ACCESS_KEY, appName: appName(c), terms, count, contentFilter, exclude });
    } catch (err) {
      const code = err instanceof UnsplashError ? err.code : "unsplash_unavailable";
      return c.json({ error: code }, 502);
    }
  }

  r.get("/events", async (c) => c.json(await listEvents(c.env.DB)));

  r.post("/events", async (c) => {
    const b = await body(c, (v) => parseName((v as { name?: unknown } | null)?.name));
    if ("res" in b) return b.res;
    return c.json(await createEvent(c.env.DB, b.value), 201);
  });

  r.get("/events/:id", async (c) => {
    const event = await getEvent(c.env.DB, c.req.param("id"));
    if (!event) return notFound(c);
    const [presenters, talks] = await Promise.all([listPresenters(c.env.DB, event.id), listTalks(c.env.DB, event.id)]);
    const withDecks = await Promise.all(
      talks.map(async (t) => ({
        ...t,
        decks: { live: await getPhotoSet(c.env.DB, t.id, "live"), prefetched: await getPhotoSet(c.env.DB, t.id, "prefetched") },
      })),
    );
    const body: EventDetail = { event, presenters, talks: withDecks, providers: availableProviders(c.env), unsplashUrl: unsplashHomeUrl(appName(c)) };
    return c.json(body);
  });

  r.patch("/events/:id", async (c) => {
    const id = c.req.param("id");
    if (!(await getEvent(c.env.DB, id))) return notFound(c);
    const b = await body(c, parseEventPatch);
    if ("res" in b) return b.res;
    const updated = await updateEvent(c.env.DB, id, b.value);
    return updated ? c.json(updated) : notFound(c);
  });

  r.delete("/events/:id", async (c) => ((await deleteEvent(c.env.DB, c.req.param("id"))) ? c.body(null, 204) : notFound(c)));

  r.put("/events/:id/logo", async (c) => {
    const id = c.req.param("id");
    if (!(await getEvent(c.env.DB, id))) return notFound(c);
    const type = (c.req.header("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!Object.hasOwn(LOGO_MAGIC, type)) return c.json({ error: "unsupported_media_type" }, 415);
    const declared = Number(c.req.header("content-length") ?? 0);
    if (declared > LIMITS.logoBytes) return c.json({ error: "logo_too_large" }, 413);
    const bytes = await c.req.arrayBuffer();
    if (bytes.byteLength > LIMITS.logoBytes) return c.json({ error: "logo_too_large" }, 413);
    if (bytes.byteLength === 0) return badRequest(c, "empty body");
    if (!LOGO_MAGIC[type](new Uint8Array(bytes))) return c.json({ error: "unsupported_media_type" }, 415);
    await setLogo(c.env.DB, id, bytes, type);
    return c.body(null, 204);
  });

  r.delete("/events/:id/logo", async (c) => {
    const id = c.req.param("id");
    if (!(await getEvent(c.env.DB, id))) return notFound(c);
    await setLogo(c.env.DB, id, null, null);
    return c.body(null, 204);
  });

  r.put("/events/:id/presenters", async (c) => {
    const id = c.req.param("id");
    if (!(await getEvent(c.env.DB, id))) return notFound(c);
    const b = await body(c, parsePresenterList);
    if ("res" in b) return b.res;
    return c.json(await replacePresenters(c.env.DB, id, b.value));
  });

  r.post("/events/:id/suggestions", async (c) => {
    const event = await getEvent(c.env.DB, c.req.param("id"));
    if (!event) return notFound(c);
    const b = await body(c, (v) => parseCount((v as { count?: unknown } | null)?.count));
    if ("res" in b) return b.res;
    const exclude = new Set((await listTalks(c.env.DB, event.id)).map((t) => t.title));
    const result = await generateSuggestions(
      c.env, fetchFn, event.aiProvider, { topics: event.topics, count: b.value, eventName: event.name }, exclude,
    );
    return c.json(result);
  });

  r.post("/events/:id/talks", async (c) => {
    const id = c.req.param("id");
    if (!(await getEvent(c.env.DB, id))) return notFound(c);
    const b = await body(c, (v) => {
      const o = (v ?? {}) as { title?: unknown; searchTerms?: unknown; source?: unknown };
      const title = parseTalkTitle(o.title);
      if (!title.ok) return title;
      const terms = parseSearchTerms(o.searchTerms);
      if (!terms.ok) return terms;
      const source = o.source ?? "manual";
      if (source !== "ai" && source !== "manual" && source !== "backup") return { ok: false, error: "invalid source" } as const;
      return { ok: true, value: { title: title.value, searchTerms: terms.value, source: source as TalkSource } } as const;
    });
    if ("res" in b) return b.res;
    return c.json(await createTalk(c.env.DB, id, b.value), 201);
  });

  r.patch("/events/:id/talks/:talkId", async (c) => {
    const id = c.req.param("id");
    const talkId = c.req.param("talkId");
    if (!(await getTalk(c.env.DB, id, talkId))) return notFound(c);
    const b = await body(c, (v) => {
      if (typeof v !== "object" || v === null || Array.isArray(v)) return { ok: false, error: "body must be an object" } as const;
      const o = v as Record<string, unknown>;
      const patch: { title?: string; searchTerms?: string[]; presenterId?: string | null } = {};
      if ("title" in o) {
        const t = parseTalkTitle(o.title);
        if (!t.ok) return t;
        patch.title = t.value;
      }
      if ("searchTerms" in o) {
        const s = parseSearchTerms(o.searchTerms);
        if (!s.ok) return s;
        patch.searchTerms = s.value;
      }
      if ("presenterId" in o) {
        if (o.presenterId !== null && typeof o.presenterId !== "string") return { ok: false, error: "presenterId must be a string or null" } as const;
        patch.presenterId = o.presenterId as string | null;
      }
      return { ok: true, value: patch } as const;
    });
    if ("res" in b) return b.res;
    if (b.value.presenterId) {
      const presenters = await listPresenters(c.env.DB, id);
      if (!presenters.some((p) => p.id === b.value.presenterId)) return badRequest(c, "presenterId does not belong to this event");
    }
    try {
      const talk = await updateTalk(c.env.DB, id, talkId, b.value);
      return talk ? c.json(talk) : notFound(c);
    } catch (err) {
      if (isUnique(err)) return c.json({ error: "presenter_already_has_talk" }, 409);
      throw err;
    }
  });

  r.delete("/events/:id/talks/:talkId", async (c) =>
    (await deleteTalk(c.env.DB, c.req.param("id"), c.req.param("talkId"))) ? c.body(null, 204) : notFound(c),
  );

  r.post("/events/:id/talks/:talkId/prefetch", async (c) => {
    const event = await getEvent(c.env.DB, c.req.param("id"));
    const talk = event && (await getTalk(c.env.DB, event.id, c.req.param("talkId")));
    if (!event || !talk) return notFound(c);
    const exclude = await listEventPhotoIds(c.env.DB, event.id, { talkId: talk.id, kind: "prefetched" });
    const photos = await fetchPhotos(c, talk.searchTerms, event.slideCount + LIMITS.spares, event.contentFilter, exclude);
    if (photos instanceof Response) return photos;
    await savePhotoSet(c.env.DB, talk.id, "prefetched", photos);
    return c.json(photos);
  });

  r.post("/events/:id/talks/:talkId/prefetch/:position/swap", async (c) => {
    const event = await getEvent(c.env.DB, c.req.param("id"));
    const talk = event && (await getTalk(c.env.DB, event.id, c.req.param("talkId")));
    if (!event || !talk) return notFound(c);
    const set = await getPhotoSet(c.env.DB, talk.id, "prefetched");
    if (!set) return notFound(c);
    const raw = c.req.param("position");
    const position = /^\d+$/.test(raw) ? Number(raw) : -1;
    if (position < 0 || position >= set.length) return badRequest(c, "position out of range");
    // Exclude everything in the event, this deck included, so a swap never brings back a duplicate.
    const fetched = await fetchPhotos(c, talk.searchTerms, 1, event.contentFilter, await listEventPhotoIds(c.env.DB, event.id));
    if (fetched instanceof Response) return fetched;
    if (fetched.length === 0) return c.json({ error: "not_enough_photos" }, 502);
    await replacePhotoAt(c.env.DB, talk.id, "prefetched", position, fetched[0]);
    return c.json(fetched[0]);
  });

  r.delete("/events/:id/talks/:talkId/decks/:kind", async (c) => {
    const talk = await getTalk(c.env.DB, c.req.param("id"), c.req.param("talkId"));
    if (!talk) return notFound(c);
    const kind = c.req.param("kind");
    if (kind !== "live" && kind !== "prefetched") return badRequest(c, "kind must be live or prefetched");
    await clearPhotoSet(c.env.DB, talk.id, kind as DeckKind);
    if (kind === "live") await finishLiveFetch(c.env.DB, talk.id, null);
    return c.body(null, 204);
  });

  return r;
}
