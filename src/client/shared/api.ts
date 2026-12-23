import type {
  DeckError, DeckKind, DeckResponse, EventDetail, EventRecord, EventSettings, Photo, Presenter, ProviderId, ShowResponse, Talk,
  TalkSource, TitleSuggestion,
} from "../../shared/types";

/** Unsplash home link for attribution. The client doesn't know UNSPLASH_APP_NAME, so it uses the default. */
export const UNSPLASH_HOME_URL = "https://unsplash.com/?utm_source=ignite_karaoke&utm_medium=referral";

/** A live deck call can take ~8–15 s server-side; never give up before that. */
const DECK_TIMEOUT_MS = 30_000;
const DEFAULT_TIMEOUT_MS = 15_000;

const base = (eventId: string) => `/api/public/events/${encodeURIComponent(eventId)}`;

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function request(url: string, init: RequestInit = {}, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
}

function post(url: string, body: unknown = {}): Promise<Response> {
  return request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function expectOk(res: Response, what: string): Promise<Response> {
  if (!res.ok) throw new ApiError(res.status, `${what} failed (${res.status})`);
  return res;
}

export function logoUrl(eventId: string): string {
  return `${base(eventId)}/logo`;
}

export async function getShow(eventId: string): Promise<ShowResponse> {
  const res = await expectOk(await request(`${base(eventId)}/show`), "getShow");
  return (await res.json()) as ShowResponse;
}

export async function launch(eventId: string, presenterId: string): Promise<{ talkId: string }> {
  const res = await expectOk(await post(`${base(eventId)}/presenters/${encodeURIComponent(presenterId)}/launch`), "launch");
  return (await res.json()) as { talkId: string };
}

export type DeckResult = { ok: true; deck: DeckResponse } | { ok: false; error: DeckError };

/**
 * Never throws: any failure (network, timeout, 404, 5xx) becomes a DeckError so the
 * player can always show its error screen. A 502 carries the server's DeckError.
 */
export async function getDeck(eventId: string, talkId: string, source: "auto" | "prefetched"): Promise<DeckResult> {
  const unavailable: DeckError = { error: "unsplash_unavailable", backupAvailable: false };
  try {
    const url = `${base(eventId)}/talks/${encodeURIComponent(talkId)}/deck?source=${source}`;
    const res = await request(url, {}, DECK_TIMEOUT_MS);
    if (res.ok) return { ok: true, deck: (await res.json()) as DeckResponse };
    if (res.status === 502) {
      const body = (await res.json().catch(() => null)) as Partial<DeckError> | null;
      return {
        ok: false,
        error: {
          error: body?.error === "not_enough_photos" ? "not_enough_photos" : "unsplash_unavailable",
          backupAvailable: body?.backupAvailable === true,
        },
      };
    }
    return { ok: false, error: unavailable };
  } catch {
    return { ok: false, error: unavailable };
  }
}

export async function markPlayed(eventId: string, presenterId: string, played: boolean): Promise<void> {
  await expectOk(await post(`${base(eventId)}/presenters/${encodeURIComponent(presenterId)}/played`, { played }), "markPlayed");
}

/** Fire-and-forget friendly: resolves even on failure (attribution ping must never break the show). */
export async function triggerDownload(eventId: string, talkId: string, unsplashId: string): Promise<void> {
  try {
    await post(`${base(eventId)}/talks/${encodeURIComponent(talkId)}/photos/${encodeURIComponent(unsplashId)}/download`);
  } catch {
    // ignored: best effort
  }
}

// ---------------------------------------------------------------------------
// Admin API (same-origin; every non-GET sends a JSON body except the logo PUT).

const ADMIN = "/api/admin/events";
/** AI generation (20 s server timeout) and Unsplash fetches can be slow. */
const ADMIN_SLOW_TIMEOUT_MS = 45_000;

const eventUrl = (eventId: string) => `${ADMIN}/${encodeURIComponent(eventId)}`;
const talkUrl = (eventId: string, talkId: string) => `${eventUrl(eventId)}/talks/${encodeURIComponent(talkId)}`;

/** Readable messages for the server's error codes; unknown codes pass through. */
const ERROR_TEXT: Record<string, string> = {
  not_found: "Not found (it may have been deleted).",
  presenter_already_has_talk: "That presenter already has a talk.",
  unsplash_unavailable: "Unsplash is unavailable right now. Try again in a moment.",
  not_enough_photos: "Unsplash didn't return enough photos for these search terms. Try different terms.",
  logo_too_large: "Logo is too large (max 1 MB).",
  unsupported_media_type: "Logo must be a PNG, JPEG, WebP or GIF image.",
  forbidden: "Request blocked (admin access required).",
};

/** Sends an admin request and returns the parsed JSON (or undefined for 204). Throws ApiError with a readable message. */
async function admin<T>(method: string, url: string, body?: unknown, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
  const init: RequestInit = { method };
  if (method !== "GET") {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(body ?? {});
  }
  let res: Response;
  try {
    res = await request(url, init, timeoutMs);
  } catch {
    throw new ApiError(0, "Couldn't reach the server (network error or timeout).");
  }
  return parseAdmin<T>(res);
}

async function parseAdmin<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: unknown } | null;
    const code = typeof data?.error === "string" ? data.error : "";
    throw new ApiError(res.status, ERROR_TEXT[code] ?? (code || `Request failed (${res.status})`));
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export interface GenerateResult { suggestions: TitleSuggestion[]; source: ProviderId | "backup"; warning?: string }
export type LogoType = "image/png" | "image/jpeg" | "image/webp" | "image/gif";
export const LOGO_TYPES: readonly LogoType[] = ["image/png", "image/jpeg", "image/webp", "image/gif"];

export const adminApi = {
  listEvents: () => admin<EventRecord[]>("GET", ADMIN),
  createEvent: (name: string) => admin<EventRecord>("POST", ADMIN, { name }),
  getEvent: (id: string) => admin<EventDetail>("GET", eventUrl(id)),
  updateEvent: (id: string, patch: Partial<EventSettings>) => admin<EventRecord>("PATCH", eventUrl(id), patch),
  deleteEvent: (id: string) => admin<void>("DELETE", eventUrl(id)),

  async uploadLogo(id: string, file: File): Promise<void> {
    let res: Response;
    try {
      res = await request(`${eventUrl(id)}/logo`, { method: "PUT", headers: { "Content-Type": file.type }, body: file }, ADMIN_SLOW_TIMEOUT_MS);
    } catch {
      throw new ApiError(0, "Couldn't reach the server (network error or timeout).");
    }
    await parseAdmin<void>(res);
  },
  deleteLogo: (id: string) => admin<void>("DELETE", `${eventUrl(id)}/logo`),

  savePresenters: (id: string, list: { id?: string; name: string }[]) => admin<Presenter[]>("PUT", `${eventUrl(id)}/presenters`, list),

  suggest: (id: string, count: number) => admin<GenerateResult>("POST", `${eventUrl(id)}/suggestions`, { count }, ADMIN_SLOW_TIMEOUT_MS),
  createTalk: (id: string, talk: { title: string; searchTerms: string[]; source: TalkSource }) =>
    admin<Talk>("POST", `${eventUrl(id)}/talks`, talk),
  updateTalk: (id: string, talkId: string, patch: { title?: string; searchTerms?: string[]; presenterId?: string | null }) =>
    admin<Talk>("PATCH", talkUrl(id, talkId), patch),
  deleteTalk: (id: string, talkId: string) => admin<void>("DELETE", talkUrl(id, talkId)),

  prefetch: (id: string, talkId: string) => admin<Photo[]>("POST", `${talkUrl(id, talkId)}/prefetch`, {}, ADMIN_SLOW_TIMEOUT_MS),
  swapPhoto: (id: string, talkId: string, position: number) =>
    admin<Photo>("POST", `${talkUrl(id, talkId)}/prefetch/${position}/swap`, {}, ADMIN_SLOW_TIMEOUT_MS),
  clearDeck: (id: string, talkId: string, kind: DeckKind) => admin<void>("DELETE", `${talkUrl(id, talkId)}/decks/${kind}`),
};
