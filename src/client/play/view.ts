import type { DeckError, Photo } from "../../shared/types";
import { el, safeHref } from "../shared/dom";

const stage = (children: (Node | null)[], cls = "") => el("section", { class: `stage ${cls}`.trim() }, children);

export function loadingView(): { node: HTMLElement; setProgress(done: number, total: number, label?: string): void } {
  const label = el("p", { class: "sub", text: "Fetching your deck…" });
  const fill = el("div");
  const node = stage([el("p", { class: "kicker", text: "Get ready" }), el("h1", { class: "headline", text: "Shuffling the slides" }), label, el("div", { class: "progress" }, [fill])]);
  return {
    node,
    setProgress(done, total, text) {
      label.textContent = text ?? `Loading photos ${done} / ${total}`;
      fill.style.width = total > 0 ? `${Math.round((done / total) * 100)}%` : "0%";
    },
  };
}

export interface ErrorActions {
  retry(): void;
  usePrefetched: (() => void) | null;
  lineupHref: string;
}

const ERROR_COPY: Record<DeckError["error"] | "no_photos", string> = {
  unsplash_unavailable: "Unsplash isn't answering right now. If you just retried, wait a few seconds and try again.",
  not_enough_photos: "Unsplash didn't return enough photos for this talk.",
  no_photos: "None of this deck's photos would load.",
};

export function errorView(kind: keyof typeof ERROR_COPY, actions: ErrorActions): HTMLElement {
  const retry = el("button", { class: "btn", text: "Retry", attrs: { type: "button" } });
  retry.addEventListener("click", actions.retry);
  const buttons: HTMLElement[] = [retry];
  if (actions.usePrefetched) {
    const pre = el("button", { class: "btn secondary", text: "Use pre-fetched deck", attrs: { type: "button" } });
    pre.addEventListener("click", actions.usePrefetched);
    buttons.push(pre);
  }
  buttons.push(el("a", { class: "btn secondary", text: "Back to lineup", attrs: { href: actions.lineupHref } }));
  return stage([
    el("p", { class: "kicker", text: "Stall for time!" }),
    el("h1", { class: "headline", text: "The slides are stuck backstage." }),
    el("p", { class: "sub", text: ERROR_COPY[kind] }),
    el("div", { class: "actions" }, buttons),
  ]);
}

export function titleView(title: string): HTMLElement {
  return stage([el("p", { class: "kicker", text: "Your talk" }), el("h1", { class: "headline", text: title }), el("p", { class: "hint", text: "space / → to start the clock" })]);
}

export function endView(): HTMLElement {
  return stage([el("h1", { class: "headline", text: "End." }), el("p", { class: "sub", text: "Please clap." }), el("p", { class: "hint", text: "space / → back to lineup" })], "end");
}

function link(text: string, url: string): Node {
  const href = safeHref(url);
  return href ? el("a", { text, attrs: { href, target: "_blank", rel: "noopener noreferrer" } }) : document.createTextNode(text);
}

/** "Photo by {name} on Unsplash", built from text nodes. */
export function attribution(photo: Photo, unsplashUrl: string): HTMLElement {
  return el("p", { class: "attribution" }, ["Photo by ", link(photo.photographerName, photo.photographerUrl), " on ", link("Unsplash", unsplashUrl)]);
}

export function photoView(img: HTMLImageElement, photo: Photo, unsplashUrl: string, n: number, total: number): HTMLElement {
  return el("section", { class: "stage photo-slide" }, [img, attribution(photo, unsplashUrl), el("p", { class: "counter", text: `${n} / ${total}` })]);
}

export function countdownBar(): { node: HTMLElement; set(remaining: number): void } {
  const fill = el("div");
  const node = el("div", { class: "countdown", attrs: { role: "progressbar", "aria-label": "time left on this slide" } }, [fill]);
  return { node, set: (remaining) => void (fill.style.transform = `scaleX(${remaining})`) };
}

export function pausedBadge(): HTMLElement {
  return el("div", { class: "paused", text: "PAUSED" });
}
