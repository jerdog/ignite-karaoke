import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { selectDeckPhotos } from "../../src/client/play/preload";
import type { Photo } from "../../src/shared/types";

const photos = (n: number): Photo[] =>
  Array.from({ length: n }, (_, i) => ({
    unsplashId: `p${i}`, url: `https://img/${i}`, photographerName: "x", photographerUrl: "u", downloadLocation: "d", alt: null,
  }));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("selectDeckPhotos", () => {
  it("drops rejected and hung photos, keeps order, truncates", async () => {
    const load = (url: string) => {
      if (url === "https://img/2" || url === "https://img/5") return Promise.reject(new Error("bad"));
      if (url === "https://img/7") return new Promise<void>(() => {});
      return Promise.resolve();
    };
    const p = selectDeckPhotos(photos(25), 20, load, 8000);
    await vi.advanceTimersByTimeAsync(8000);
    const out = await p;
    expect(out).toHaveLength(20);
    const ids = out.map((x) => x.unsplashId);
    for (const bad of ["p2", "p5", "p7"]) expect(ids).not.toContain(bad);
    expect(ids).toEqual(photos(25).map((x) => x.unsplashId).filter((id) => !["p2", "p5", "p7"].includes(id)).slice(0, 20));
  });

  it("returns fewer when not enough load", async () => {
    const load = (url: string) => (Number(url.split("/").pop()) < 12 ? Promise.resolve() : Promise.reject(new Error("x")));
    const out = await selectDeckPhotos(photos(25), 20, load);
    expect(out).toHaveLength(12);
  });

  it("leaves no dangling timers and tolerates synchronous throws", async () => {
    const load = (url: string): Promise<void> => {
      if (url.endsWith("/1")) throw new Error("sync");
      return Promise.resolve();
    };
    const out = await selectDeckPhotos(photos(3), 3, load);
    expect(out.map((p) => p.unsplashId)).toEqual(["p0", "p2"]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
