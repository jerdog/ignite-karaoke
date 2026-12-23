import { fetchDeckPhotos, triggerDownload, UnsplashError } from "../../src/worker/unsplash";

const raw = (id: string) => ({
  id,
  urls: { regular: `https://img/${id}` },
  user: { name: `N${id}`, links: { html: `https://unsplash.com/@${id}` } },
  links: { download_location: `https://api.unsplash.com/photos/${id}/download` },
  alt_description: id === "p0" ? null : `alt ${id}`,
});
const batch = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => raw(`${prefix}${i}`));
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function stub(handler: (url: string, n: number) => Response) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, calls.length);
  }) as typeof fetch;
  return { fetchFn, calls };
}
const base = { accessKey: "k", appName: "ignite_karaoke", contentFilter: "high" as const };

describe("fetchDeckPhotos", () => {
  it("builds the request with encoded query, count, filter and headers", async () => {
    const { fetchFn, calls } = stub(() => json(batch("a", 25)));
    await fetchDeckPhotos({ ...base, fetchFn, terms: ["C&C #1"], count: 25 });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain("https://api.unsplash.com/photos/random?");
    expect(calls[0].url).toContain("query=C%26C%20%231");
    expect(calls[0].url).toContain("count=25");
    expect(calls[0].url).toContain("orientation=landscape");
    expect(calls[0].url).toContain("content_filter=high");
    const h = new Headers(calls[0].init?.headers);
    expect(h.get("Authorization")).toBe("Client-ID k");
    expect(h.get("Accept-Version")).toBe("v1");
  });

  it("passes content_filter low through and caps count at 30", async () => {
    const { fetchFn, calls } = stub(() => json(batch("a", 30)));
    await fetchDeckPhotos({ ...base, fetchFn, contentFilter: "low", terms: ["x"], count: 30 });
    expect(calls[0].url).toContain("content_filter=low");
    expect(calls[0].url).toContain("count=30");
  });

  it("tops up from the next term and dedupes by id", async () => {
    const { fetchFn, calls } = stub((_u, n) =>
      n === 1 ? json(batch("a", 10)) : json([...batch("a", 2), ...batch("b", 15)]),
    );
    const photos = await fetchDeckPhotos({ ...base, fetchFn, terms: ["one", "two"], count: 25 });
    expect(calls[1].url).toContain("query=two");
    expect(calls[1].url).toContain("count=15");
    expect(photos).toHaveLength(25);
    expect(new Set(photos.map((p) => p.unsplashId)).size).toBe(25);
  });

  it("skips excluded ids and over-asks to make up for them", async () => {
    const { fetchFn, calls } = stub(() => json(batch("a", 30)));
    const exclude = new Set(["a0", "a1", "a2"]);
    const photos = await fetchDeckPhotos({ ...base, fetchFn, terms: ["x"], count: 25, exclude });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain("count=28");
    expect(photos).toHaveLength(25);
    expect(photos.some((p) => exclude.has(p.unsplashId))).toBe(false);
  });

  it("tops up from the next term when exclusions thin a batch", async () => {
    const { fetchFn, calls } = stub((_u, n) => (n === 1 ? json(batch("a", 25)) : json(batch("b", 25))));
    const exclude = new Set(Array.from({ length: 10 }, (_, i) => `a${i}`));
    const photos = await fetchDeckPhotos({ ...base, fetchFn, terms: ["one", "two"], count: 25, exclude });
    expect(calls).toHaveLength(2);
    expect(photos).toHaveLength(25);
    expect(photos.some((p) => exclude.has(p.unsplashId))).toBe(false);
  });

  it("skips empty and duplicate terms", async () => {
    const { fetchFn, calls } = stub(() => json(batch("a", 25)));
    await fetchDeckPhotos({ ...base, fetchFn, terms: ["", "dup", "dup"], count: 25 });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain("query=dup");
  });

  it("falls back to funny when terms 404", async () => {
    const { fetchFn, calls } = stub((url) =>
      url.includes("query=funny") ? json(batch("f", 25)) : new Response("nf", { status: 404 }),
    );
    const photos = await fetchDeckPhotos({ ...base, fetchFn, terms: ["a", "b"], count: 25 });
    expect(photos).toHaveLength(25);
    expect(calls.at(-1)!.url).toContain("query=funny");
  });

  it("throws unsplash_unavailable on non-404 errors", async () => {
    const { fetchFn } = stub(() => new Response("Rate Limit Exceeded", { status: 403 }));
    const err = await fetchDeckPhotos({ ...base, fetchFn, terms: ["a"], count: 25 }).catch((e) => e);
    expect(err).toBeInstanceOf(UnsplashError);
    expect(err.status).toBe(403);
    expect(err.code).toBe("unsplash_unavailable");
  });

  it("throws not_enough_photos when too few come back", async () => {
    const { fetchFn } = stub((url) => json([raw(`${url.length}x`), raw(`${url.length}y`)]));
    const err = await fetchDeckPhotos({ ...base, fetchFn, terms: ["a", "b"], count: 25 }).catch((e) => e);
    expect(err).toBeInstanceOf(UnsplashError);
    expect(err.code).toBe("not_enough_photos");
    expect(err.status).toBe(200);
  });

  it("accepts a result short of count by up to the spares", async () => {
    const { fetchFn } = stub((_u, n) => (n === 1 ? json(batch("a", 20)) : json([])));
    const photos = await fetchDeckPhotos({ ...base, fetchFn, terms: ["a"], count: 25 });
    expect(photos).toHaveLength(20);
  });

  it("maps fields and appends UTM params", async () => {
    const { fetchFn } = stub(() => json(batch("p", 25)));
    const photos = await fetchDeckPhotos({ ...base, fetchFn, terms: ["a"], count: 25 });
    expect(photos[0]).toEqual({
      unsplashId: "p0",
      url: "https://img/p0",
      photographerName: "Np0",
      photographerUrl: "https://unsplash.com/@p0?utm_source=ignite_karaoke&utm_medium=referral",
      downloadLocation: "https://api.unsplash.com/photos/p0/download",
      alt: null,
    });
    expect(photos[1].alt).toBe("alt p1");
  });
});

describe("triggerDownload", () => {
  it("calls the URL with the auth header", async () => {
    const { fetchFn, calls } = stub(() => json({ url: "x" }));
    await triggerDownload(fetchFn, "k", "https://api.unsplash.com/photos/1/download");
    expect(calls[0].url).toBe("https://api.unsplash.com/photos/1/download");
    expect(new Headers(calls[0].init?.headers).get("Authorization")).toBe("Client-ID k");
  });

  it("resolves even when fetch throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchFn = (async () => {
      throw new Error("boom");
    }) as typeof fetch;
    await expect(triggerDownload(fetchFn, "k", "https://api.unsplash.com/photos/1/download")).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("never sends the key to a non-Unsplash origin", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { fetchFn, calls } = stub(() => json({}));
    for (const url of ["https://evil.example/dl", "http://api.unsplash.com/photos/1/download", "https://api.unsplash.com.evil.example/x", "not a url"]) {
      await triggerDownload(fetchFn, "k", url);
    }
    expect(calls).toHaveLength(0);
    expect(warn).toHaveBeenCalledTimes(4);
    warn.mockRestore();
  });
});
