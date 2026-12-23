import type { DeckError, DeckResponse, Photo } from "../../shared/types";
import { getDeck, getShow, markPlayed, triggerDownload } from "../shared/api";
import { isTypingTarget, logoOverlay } from "../shared/dom";
import { initPlayer, progress, reduce, type Action, type PlayerState } from "./engine";
import { selectDeckPhotos } from "./preload";
import { countdownBar, endView, errorView, loadingView, pausedBadge, photoView, titleView } from "./view";

const root = document.getElementById("app")!;
const [, , rawEventId = "", rawTalkId = ""] = location.pathname.split("/");
const eventId = decodeURIComponent(rawEventId);
const talkId = decodeURIComponent(rawTalkId);
const presenterId = new URLSearchParams(location.search).get("presenter");
const lineupHref = `/show/${encodeURIComponent(eventId)}#lineup`;

// The logo is independent of the deck: show it as soon as we know the event has one.
void getShow(eventId)
  .then((s) => {
    if (s.event.hasLogo) document.body.appendChild(logoOverlay(eventId));
  })
  .catch(() => {
    /* no logo is fine */
  });

interface Playing {
  deck: DeckResponse;
  photos: Photo[];
  images: Map<string, HTMLImageElement>;
  state: PlayerState;
  bar: ReturnType<typeof countdownBar>;
  paused: HTMLElement;
  shown: Set<string>;
  markedPlayed: boolean;
}

let playing: Playing | null = null;
let raf = 0;
let runId = 0;

function backToLineup(): void {
  location.href = lineupHref;
}

function stopLoop(): void {
  cancelAnimationFrame(raf);
  raf = 0;
}

function showError(kind: DeckError["error"] | "no_photos", backupAvailable: boolean): void {
  playing = null;
  stopLoop();
  document.body.classList.remove("slides");
  const view = errorView(kind, {
    retry: () => void load("auto"),
    usePrefetched: backupAvailable ? () => void load("prefetched") : null,
    lineupHref,
  });
  root.replaceChildren(view);
  view.querySelector("button")?.focus();
}

function loadImage(images: Map<string, HTMLImageElement>, onSettle: () => void) {
  return (url: string) =>
    new Promise<void>((resolve, reject) => {
      const img = new Image();
      img.className = "photo";
      img.decoding = "async";
      img.onload = async () => {
        // Decode now so the first paint on advance isn't a black frame.
        await img.decode().catch(() => {});
        images.set(url, img);
        resolve();
      };
      img.onerror = () => reject(new Error("image failed"));
      img.src = url;
    }).finally(onSettle);
}

async function load(source: "auto" | "prefetched"): Promise<void> {
  const id = ++runId;
  playing = null;
  stopLoop();
  document.body.classList.remove("slides");
  const loading = loadingView();
  root.replaceChildren(loading.node);

  const res = await getDeck(eventId, talkId, source);
  if (id !== runId) return;
  if (!res.ok) return showError(res.error.error, res.error.backupAvailable);

  const deck = res.deck;
  const total = deck.photos.length;
  let done = 0;
  loading.setProgress(0, total);
  const images = new Map<string, HTMLImageElement>();
  const photos = await selectDeckPhotos(
    deck.photos,
    deck.slideCount,
    loadImage(images, () => loading.setProgress(++done, total)),
  );
  if (id !== runId) return;
  const usable = photos.filter((p) => images.has(p.url));
  if (usable.length === 0) return showError("no_photos", deck.backupAvailable);

  document.title = `${deck.title} — Ignite Karaoke`;
  playing = {
    deck,
    photos: usable,
    images,
    state: initPlayer(usable.length, deck.delaySeconds * 1000),
    bar: countdownBar(),
    paused: pausedBadge(),
    shown: new Set(),
    markedPlayed: false,
  };
  render(playing);
}

function render(p: Playing): void {
  const s = p.state;
  document.body.classList.toggle("slides", s.phase === "slides");
  if (s.phase === "title") {
    root.replaceChildren(titleView(p.deck.title));
    return;
  }
  if (s.phase === "end") {
    stopLoop();
    root.replaceChildren(endView());
    if (presenterId && !p.markedPlayed) {
      p.markedPlayed = true;
      markPlayed(eventId, presenterId, true).catch(() => {
        p.markedPlayed = false; // allow a retry if the end slide is reached again
      });
    }
    return;
  }
  const photo = p.photos[s.index]!;
  const img = p.images.get(photo.url)!;
  img.alt = photo.alt ?? "";
  p.bar.set(1 - progress(s));
  root.replaceChildren(photoView(img, photo, p.deck.unsplashUrl, s.index + 1, p.photos.length), p.bar.node, ...(s.paused ? [p.paused] : []));
  if (!p.shown.has(photo.unsplashId)) {
    p.shown.add(photo.unsplashId);
    void triggerDownload(eventId, talkId, photo.unsplashId);
  }
  if (!raf) startLoop(p);
}

function startLoop(p: Playing): void {
  let last = performance.now();
  const frame = (now: number) => {
    if (playing !== p) return;
    const ms = now - last;
    last = now;
    dispatch(p, { type: "tick", ms });
    if (p.state.phase === "slides") {
      p.bar.set(1 - progress(p.state));
      raf = requestAnimationFrame(frame);
    }
  };
  raf = requestAnimationFrame(frame);
}

function dispatch(p: Playing, action: Action): void {
  const prev = p.state;
  const next = reduce(prev, action);
  if (next === prev) return;
  p.state = next;
  if (next.phase !== prev.phase || next.index !== prev.index) {
    render(p);
  } else if (next.paused !== prev.paused) {
    if (next.paused) root.appendChild(p.paused);
    else p.paused.remove();
  }
}

function toggleFullscreen(): void {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  else void document.documentElement.requestFullscreen().catch(() => {});
}

document.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (key === "Escape") return backToLineup();
  if (key === "f") return toggleFullscreen();
  const p = playing;
  if (!p) return; // loading / error screens: leave Space/Enter to the focused button
  // PageDown / PageUp: what presenter clickers send.
  if (key === " " || key === "ArrowRight" || key === "PageDown") {
    e.preventDefault();
    if (e.repeat) return; // holding the key must not skip slides
    if (p.state.phase === "end") return backToLineup();
    dispatch(p, { type: p.state.phase === "title" ? "start" : "next" });
  } else if (key === "ArrowLeft" || key === "PageUp") {
    e.preventDefault();
    if (e.repeat) return;
    dispatch(p, { type: "prev" });
  } else if (key === "p") {
    dispatch(p, { type: "togglePause" });
  }
});

void load("auto");
