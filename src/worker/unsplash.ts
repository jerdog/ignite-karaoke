import { LIMITS, type ContentFilter, type Photo } from "../shared/types";

const API = "https://api.unsplash.com";

export class UnsplashError extends Error {
  constructor(
    public status: number,
    public code: "unsplash_unavailable" | "not_enough_photos",
    message?: string,
  ) {
    super(message ?? code);
    this.name = "UnsplashError";
  }
}

function utm(appName: string): string {
  return `utm_source=${encodeURIComponent(appName)}&utm_medium=referral`;
}

export function unsplashHomeUrl(appName: string): string {
  return `https://unsplash.com/?${utm(appName)}`;
}

interface RawPhoto {
  id: string;
  urls: { regular: string };
  user: { name: string; links: { html: string } };
  links: { download_location: string };
  alt_description?: string | null;
}

const authHeaders = (accessKey: string) => ({
  Authorization: `Client-ID ${accessKey}`,
  "Accept-Version": "v1",
});

export async function fetchDeckPhotos(opts: {
  fetchFn: typeof fetch;
  accessKey: string;
  appName: string;
  terms: string[];
  count: number;
  contentFilter: ContentFilter;
  signal?: AbortSignal;
  /** Unsplash ids already used elsewhere (e.g. other talks in the event); never returned. */
  exclude?: ReadonlySet<string>;
}): Promise<Photo[]> {
  const { fetchFn, accessKey, appName, count, contentFilter, signal } = opts;
  const exclude = opts.exclude ?? new Set<string>();
  const queries = [...new Set([...opts.terms, "funny"].map((t) => t.trim()).filter(Boolean))];
  const photos: Photo[] = [];
  const seen = new Set<string>(exclude);

  for (const query of queries) {
    if (photos.length >= count) break;
    // The rate limit is per request, not per photo, so over-ask by the excluded count to
    // make up for hits we'll skip.
    const n = Math.min(LIMITS.unsplashMaxCount, count - photos.length + exclude.size);
    const url =
      `${API}/photos/random?query=${encodeURIComponent(query)}&count=${n}` +
      `&orientation=landscape&content_filter=${contentFilter}`;
    const res = await fetchFn(url, { headers: authHeaders(accessKey), signal });
    if (res.status === 404) continue;
    if (!res.ok) throw new UnsplashError(res.status, "unsplash_unavailable");
    const raw = (await res.json()) as RawPhoto[];
    for (const p of Array.isArray(raw) ? raw : []) {
      if (photos.length >= count) break;
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      photos.push({
        unsplashId: p.id,
        url: p.urls.regular,
        photographerName: p.user.name,
        photographerUrl: `${p.user.links.html}?${utm(appName)}`,
        downloadLocation: p.links.download_location,
        alt: p.alt_description ?? null,
      });
    }
  }

  if (photos.length < count - LIMITS.spares) throw new UnsplashError(200, "not_enough_photos");
  return photos;
}

export async function triggerDownload(
  fetchFn: typeof fetch,
  accessKey: string,
  downloadLocation: string,
): Promise<void> {
  // Only ever send the access key to the Unsplash API.
  let origin = "";
  try {
    origin = new URL(downloadLocation).origin;
  } catch {
    // invalid URL: origin stays empty
  }
  if (origin !== API) {
    console.warn("unsplash download trigger skipped: download_location is not on api.unsplash.com");
    return;
  }
  try {
    const res = await fetchFn(downloadLocation, { headers: authHeaders(accessKey) });
    if (!res.ok) console.warn(`unsplash download trigger failed: ${res.status}`);
  } catch (err) {
    console.warn("unsplash download trigger failed", err);
  }
}
