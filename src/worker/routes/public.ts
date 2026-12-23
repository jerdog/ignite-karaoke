import { Hono, type Context } from "hono";
import type { ShowResponse } from "../../shared/types";
import { getDeck, type DeckPoll, launchPresenter } from "../deck";
import { getEvent, getLogo } from "../db/events";
import { findPhoto, markDownloadTriggered } from "../db/photos";
import { listPresenters, setPlayed } from "../db/presenters";
import type { Env } from "../env";
import { triggerDownload } from "../unsplash";
import { readJson } from "./admin";

type C = Context<{ Bindings: Env }>;
const notFound = (c: C) => c.json({ error: "not_found" }, 404);

export function publicRoutes(fetchFn: typeof fetch, poll?: DeckPoll): Hono<{ Bindings: Env }> {
  const r = new Hono<{ Bindings: Env }>();

  r.onError((err, c) => {
    console.error("public api error", err);
    return c.json({ error: "internal" }, 500);
  });

  r.get("/events/:eventId/show", async (c) => {
    const event = await getEvent(c.env.DB, c.req.param("eventId"));
    if (!event) return notFound(c);
    const presenters = await listPresenters(c.env.DB, event.id);
    const body: ShowResponse = {
      event: { id: event.id, name: event.name, slideCount: event.slideCount, delaySeconds: event.delaySeconds, intro: event.intro, hasLogo: event.hasLogo },
      presenters: presenters.map((p) => ({ id: p.id, name: p.name, position: p.position, played: p.playedAt !== null })),
    };
    return c.json(body);
  });

  r.get("/events/:eventId/logo", async (c) => {
    const logo = await getLogo(c.env.DB, c.req.param("eventId"));
    if (!logo) return notFound(c);
    return new Response(logo.bytes, {
      headers: {
        "Content-Type": logo.type,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cache-Control": "public, max-age=300",
      },
    });
  });

  r.post("/events/:eventId/presenters/:presenterId/launch", async (c) => {
    const talk = await launchPresenter(c.env, c.req.param("eventId"), c.req.param("presenterId"));
    return talk ? c.json({ talkId: talk.id }) : notFound(c);
  });

  r.get("/events/:eventId/talks/:talkId/deck", async (c) => {
    const source = c.req.query("source") === "prefetched" ? "prefetched" : "auto";
    const deck = await getDeck(c.env, fetchFn, c.req.param("eventId"), c.req.param("talkId"), source, poll, c.executionCtx.waitUntil.bind(c.executionCtx));
    if (!deck) return notFound(c);
    return "error" in deck ? c.json(deck, 502) : c.json(deck);
  });

  r.post("/events/:eventId/talks/:talkId/photos/:unsplashId/download", async (c) => {
    const { eventId, talkId, unsplashId } = c.req.param();
    const talk = await c.env.DB.prepare("SELECT id FROM talks WHERE id = ?1 AND event_id = ?2").bind(talkId, eventId).first();
    if (!talk) return notFound(c);
    const photo = await findPhoto(c.env.DB, talkId, unsplashId);
    if (!photo) return notFound(c);
    if (await markDownloadTriggered(c.env.DB, talkId, unsplashId)) {
      c.executionCtx.waitUntil(triggerDownload(fetchFn, c.env.ACCESS_KEY, photo.downloadLocation));
    }
    return c.body(null, 204);
  });

  r.post("/events/:eventId/presenters/:presenterId/played", async (c) => {
    const raw = (await readJson(c)) as { played?: unknown } | null | undefined;
    if (!raw || typeof raw !== "object" || typeof raw.played !== "boolean") {
      return c.json({ error: "JSON body { played: boolean } required" }, 400);
    }
    const ok = await setPlayed(c.env.DB, c.req.param("eventId"), c.req.param("presenterId"), raw.played);
    return ok ? c.body(null, 204) : notFound(c);
  });

  return r;
}
