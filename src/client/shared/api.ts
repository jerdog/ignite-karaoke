import type { DeckError, DeckResponse, ShowResponse } from "../../shared/types";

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
