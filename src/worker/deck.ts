import { LIMITS, type DeckError, type DeckKind, type DeckResponse, type Talk } from "../shared/types";
import { backupSuggestions } from "./ai/backup";
import { getEvent } from "./db/events";
import { getPhotoSet, listEventPhotoIds, savePhotoSetIfAbsent } from "./db/photos";
import { listPresenters } from "./db/presenters";
import { assignRandomUnassigned, claimLiveFetch, finishLiveFetch, getLiveFetchFailedAt, createTalk, findTalkByPresenter, getTalk, listTalks } from "./db/talks";
import type { Env } from "./env";
import { isUnique } from "./routes/admin";
import { UnsplashError, fetchDeckPhotos, unsplashHomeUrl } from "./unsplash";


/** Returns the presenter's talk, drawing one if needed. null means the presenter isn't in the event. */
export async function launchPresenter(env: Env, eventId: string, presenterId: string): Promise<Talk | null> {
  const event = await getEvent(env.DB, eventId);
  if (!event) return null;
  if (!(await listPresenters(env.DB, eventId)).some((p) => p.id === presenterId)) return null;

  const existing = await findTalkByPresenter(env.DB, eventId, presenterId);
  if (existing) return existing;
  try {
    const assigned = await assignRandomUnassigned(env.DB, eventId, presenterId);
    if (assigned) return assigned;
    const used = new Set((await listTalks(env.DB, eventId)).map((t) => t.title));
    const [s] = backupSuggestions(event.topics, 1, used);
    return await createTalk(env.DB, eventId, { title: s.title, searchTerms: s.searchTerms, source: "backup", presenterId });
  } catch (err) {
    if (!isUnique(err)) throw err;
    const raced = await findTalkByPresenter(env.DB, eventId, presenterId);
    if (raced) return raced;
    throw err;
  }
}

const FAIL_COOLDOWN_MS = 15_000;
const CLAIM_TTL_MS = 20_000;
const FETCH_TIMEOUT_MS = 15_000; // must stay below CLAIM_TTL_MS
export interface DeckPoll { intervalMs: number; timeoutMs: number; fetchTimeoutMs?: number }
export const DEFAULT_POLL: DeckPoll = { intervalMs: 500, timeoutMs: 8_000 };

export async function getDeck(
  env: Env,
  fetchFn: typeof fetch,
  eventId: string,
  talkId: string,
  source: "auto" | "prefetched",
  poll: DeckPoll = DEFAULT_POLL,
  waitUntil: (p: Promise<unknown>) => void = () => {},
): Promise<DeckResponse | DeckError | null> {
  const event = await getEvent(env.DB, eventId);
  const talk = event ? await getTalk(env.DB, eventId, talkId) : null;
  if (!event || !talk) return null;

  const prefetched = await getPhotoSet(env.DB, talk.id, "prefetched");
  const respond = (kind: DeckKind, photos: DeckResponse["photos"]): DeckResponse => ({
    talkId: talk.id,
    title: talk.title,
    slideCount: event.slideCount,
    delaySeconds: event.delaySeconds,
    source: kind,
    photos,
    backupAvailable: kind === "live" && prefetched !== null,
    unsplashUrl: unsplashHomeUrl(env.UNSPLASH_APP_NAME ?? "ignite_karaoke"),
  });

  if ((source === "prefetched" || event.mode === "prefetched") && prefetched) return respond("prefetched", prefetched);

  const stored = await getPhotoSet(env.DB, talk.id, "live");
  if (stored) return respond("live", stored);

  const fail = (error: DeckError["error"]): DeckError => ({ error, backupAvailable: prefetched !== null });
  const recentlyFailed = async () => {
    const at = await getLiveFetchFailedAt(env.DB, talk.id);
    return at !== null && Date.now() - Date.parse(at) < FAIL_COOLDOWN_MS;
  };
  const now = Date.now();
  const won = await claimLiveFetch(
    env.DB, talk.id, new Date(now).toISOString(),
    new Date(now - CLAIM_TTL_MS).toISOString(), new Date(now - FAIL_COOLDOWN_MS).toISOString(),
  );
  if (!won) {
    // Another request is fetching (or it failed moments ago): never call Unsplash ourselves.
    if (await recentlyFailed()) return fail("unsplash_unavailable");
    const deadline = Date.now() + poll.timeoutMs;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, poll.intervalMs));
      const set = await getPhotoSet(env.DB, talk.id, "live");
      if (set) return respond("live", set);
      if (await recentlyFailed()) break;
    }
    return fail("unsplash_unavailable");
  }
  // Run the claimed sequence as one promise registered with waitUntil, so a client disconnect
  // can't orphan the claim between claim and finish. Never rejects.
  const work = (async (): Promise<DeckResponse | DeckError> => {
    try {
      const photos = await fetchDeckPhotos({
        fetchFn,
        accessKey: env.ACCESS_KEY,
        appName: env.UNSPLASH_APP_NAME ?? "ignite_karaoke",
        terms: talk.searchTerms,
        count: event.slideCount + LIMITS.spares,
        contentFilter: event.contentFilter,
        exclude: await listEventPhotoIds(env.DB, event.id, { talkId: talk.id, kind: "live" }),
        signal: AbortSignal.timeout(poll.fetchTimeoutMs ?? FETCH_TIMEOUT_MS),
      });
      if (photos.length === 0) {
        await finishLiveFetch(env.DB, talk.id, new Date().toISOString());
        return fail("not_enough_photos");
      }
      // Atomic, never overwrites: a concurrent first call's set wins and both callers return the stored set.
      await savePhotoSetIfAbsent(env.DB, talk.id, "live", photos);
      await finishLiveFetch(env.DB, talk.id, null);
      return respond("live", (await getPhotoSet(env.DB, talk.id, "live")) ?? photos);
    } catch (err) {
      await finishLiveFetch(env.DB, talk.id, new Date().toISOString()).catch(() => {});
      return fail(err instanceof UnsplashError ? err.code : "unsplash_unavailable");
    }
  })();
  waitUntil(work);
  return work;
}
