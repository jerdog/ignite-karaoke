import type { Photo } from "../../shared/types";

function loadsWithin(load: (url: string) => Promise<void>, url: string, timeoutMs: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    const settle = (ok: boolean) => {
      clearTimeout(timer);
      resolve(ok);
    };
    try {
      load(url).then(() => settle(true), () => settle(false));
    } catch {
      settle(false);
    }
  });
}

export async function selectDeckPhotos(
  photos: Photo[],
  slideCount: number,
  load: (url: string) => Promise<void>,
  timeoutMs = 8000,
): Promise<Photo[]> {
  const ok = await Promise.all(photos.map((p) => loadsWithin(load, p.url, timeoutMs)));
  return photos.filter((_, i) => ok[i]).slice(0, slideCount);
}
