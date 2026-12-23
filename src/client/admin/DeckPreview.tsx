import { useEffect, useState } from "preact/hooks";
import type { EventRecord, Photo, TalkWithDecks } from "../../shared/types";
import { adminApi } from "../shared/api";
import { safeHref } from "../shared/dom";
import { Notice, useAction } from "./ui";

/** Smaller Unsplash rendition for the grid (imgix params). */
export function thumbUrl(url: string): string {
  try {
    const u = new URL(url);
    u.searchParams.set("w", "400");
    return u.toString();
  } catch {
    return url;
  }
}

/** Pre-fetched photos for one talk: first slideCount are slides, the rest are spares. Click a thumbnail to swap it. */
export function DeckPreview({ event, unsplashUrl, talk, reload }: {
  event: EventRecord; unsplashUrl: string; talk: TalkWithDecks; reload: () => Promise<void>;
}) {
  const [photos, setPhotos] = useState<Photo[] | null>(talk.decks.prefetched);
  const [open, setOpen] = useState(false);
  const [swapping, setSwapping] = useState<number | null>(null);
  const [broken, setBroken] = useState<Set<string>>(new Set());
  const act = useAction();
  const live = talk.decks.live;

  useEffect(() => setPhotos(talk.decks.prefetched), [talk.decks.prefetched]);

  function fetchDeck() {
    if (photos && !window.confirm(`Replace all ${photos.length} pre-fetched photos with a new set?`)) return;
    void act.run(async () => {
      const next = await adminApi.prefetch(event.id, talk.id);
      setPhotos(next);
      setOpen(true);
      return `Fetched ${next.length} photos.`;
    });
  }

  function swap(position: number) {
    if (act.busy) return;
    setSwapping(position);
    void act.run(async () => {
      try {
        const photo = await adminApi.swapPhoto(event.id, talk.id, position);
        setPhotos((ps) => (ps ? ps.map((p, i) => (i === position ? photo : p)) : ps));
      } finally {
        setSwapping(null);
      }
    });
  }

  function clearLive() {
    if (!window.confirm("Clear the live deck? The next launch of this talk fetches new photos.")) return;
    void act.run(async () => {
      await adminApi.clearDeck(event.id, talk.id, "live");
      await reload();
      return "Live deck cleared.";
    });
  }

  const short = photos && photos.length < event.slideCount;

  return (
    <div class="deck">
      <div class="row wrap">
        <strong class="small">Photos</strong>
        {photos ? (
          <>
            <span class="muted small">{Math.min(photos.length, event.slideCount)} slides + {Math.max(0, photos.length - event.slideCount)} spares pre-fetched</span>
            <button onClick={() => setOpen(!open)} aria-expanded={open}>{open ? "Hide photos" : "Show photos"}</button>
            <button disabled={act.busy} onClick={fetchDeck}>{act.busy && swapping === null ? "Fetching..." : "Re-roll deck"}</button>
          </>
        ) : (
          <>
            <span class="muted small">
              {live
                ? "None pre-fetched."
                : event.mode === "prefetched"
                  ? "Not pre-fetched yet - this talk will fetch live photos at launch."
                  : "None pre-fetched; photos load live at launch."}
            </span>
            <button disabled={act.busy} onClick={fetchDeck}>{act.busy ? "Fetching..." : "Pre-fetch photos"}</button>
          </>
        )}
        {live && (
          <>
            <span class="muted small">· live deck stored ({live.length} photos)</span>
            <button class="danger" disabled={act.busy} onClick={clearLive}>Clear live deck</button>
          </>
        )}
      </div>
      <Notice msg={act.msg} />
      {short && <p class="notice warn">This deck has fewer photos than the slide count ({event.slideCount}). Re-roll it.</p>}
      {photos && open && (
        <ol class="thumbs">
          {photos.map((p, i) => {
            const spare = i >= event.slideCount;
            const label = spare ? `Spare ${i - event.slideCount + 1}` : `Slide ${i + 1}`;
            return (
              <li key={`${i}-${p.unsplashId}`} class={spare ? "thumb spare" : "thumb"}>
                <button
                  type="button"
                  class="thumb-btn"
                  disabled={act.busy}
                  title={`Swap ${label.toLowerCase()}`}
                  aria-label={`Swap ${label.toLowerCase()}${p.alt ? `: ${p.alt}` : ""}`}
                  onClick={() => swap(i)}
                >
                  {broken.has(p.unsplashId) ? (
                    <span class="thumb-missing">Image failed - click to swap</span>
                  ) : (
                    <img src={thumbUrl(p.url)} alt={p.alt ?? ""} loading="lazy" onError={() => setBroken((b) => new Set(b).add(p.unsplashId))} />
                  )}
                  {swapping === i && <span class="thumb-busy">Swapping...</span>}
                </button>
                <span class={spare ? "thumb-label spare" : "thumb-label"}>{label}</span>
                <span class="credit">
                  Photo by <a href={safeHref(p.photographerUrl) ?? undefined} target="_blank" rel="noopener">{p.photographerName}</a> on{" "}
                  <a href={safeHref(unsplashUrl) ?? undefined} target="_blank" rel="noopener">Unsplash</a>
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
