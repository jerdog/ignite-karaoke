import type { ShowResponse } from "../../shared/types";
import { getShow, launch, markPlayed } from "../shared/api";
import { el, isTypingTarget, logoOverlay } from "../shared/dom";

type Show = ShowResponse;
type Slide = (show: Show) => HTMLElement;

const root = document.getElementById("app")!;
const eventId = decodeURIComponent(location.pathname.split("/")[2] ?? "");

const stage = (children: (Node | null)[], cls = "") => el("section", { class: `stage ${cls}`.trim() }, children);
const kicker = (text: string) => el("p", { class: "kicker", text });
const headline = (text: string) => el("h1", { class: "headline", text });
const sub = (text: string) => el("p", { class: "sub", text });
const list = (items: string[]) => el("ul", { class: "list" }, items.map((t) => el("li", { text: t })));

const INTRO: Slide[] = [
  (s) => stage([headline(s.event.intro.welcome), s.event.intro.subtitle ? sub(s.event.intro.subtitle) : null]),
  (s) =>
    stage([
      kicker("What is PowerPoint Karaoke?"),
      headline("A game where participants present slides they've never seen before"),
      el("p", { class: "sub" }, [el("span", { class: "accent", text: `${s.event.slideCount} slides advancing every ${s.event.delaySeconds}s` })]),
    ]),
  (s) => stage([kicker("How to play"), list(s.event.intro.howToPlay)]),
  (s) =>
    stage([
      kicker("Meet the presenters"),
      el("div", { class: "names" }, s.presenters.map((p) => el("span", { text: p.name }))),
    ]),
  (s) => stage([kicker("Housekeeping"), list(s.event.intro.housekeeping)]),
  () => stage([headline("Are you ready?")]),
];
const LINEUP = INTRO.length;

let show: Show | null = null;
let index = location.hash === "#lineup" ? LINEUP : 0;
let busy = false;
let statusText = "";

function render(): void {
  if (!show) return;
  const view = index === LINEUP ? lineup(show) : INTRO[index]!(show);
  const hint = el("p", { class: "hint", text: index === LINEUP ? "← back" : "space / → next  ·  ← back" });
  const logo = show.event.hasLogo ? root.querySelector<HTMLImageElement>("img.logo") ?? logoOverlay(eventId) : null;
  root.replaceChildren(view, hint, ...(logo ? [logo] : []));
  history.replaceState(null, "", index === LINEUP ? "#lineup" : location.pathname + location.search);
  if (index === LINEUP) view.querySelector<HTMLButtonElement>("button.presenter:not(.played)")?.focus();
}

function lineup(s: Show): HTMLElement {
  const rows = s.presenters.map((p) => {
    const main = el("button", { class: `presenter${p.played ? " played" : ""}`, attrs: { type: "button" } }, [
      p.name,
      p.played ? el("span", { class: "check", text: "✓", attrs: { "aria-label": "played" } }) : null,
    ]);
    main.disabled = busy;
    main.addEventListener("click", () => void start(p.id));
    const toggle = el("button", {
      class: "toggle",
      text: p.played ? "Mark unplayed" : "Mark played",
      attrs: { type: "button", title: p.played ? "Mark as not played" : "Mark as played" },
    });
    toggle.disabled = busy;
    toggle.addEventListener("click", () => void setPlayed(p.id, !p.played));
    return el("div", { class: "row" }, [main, toggle]);
  });
  const body = rows.length ? el("div", { class: "lineup" }, rows) : sub("No presenters yet — add some in the admin.");
  return stage([kicker("Lineup"), headline("Who's up?"), body, el("p", { class: "status", text: statusText, attrs: { role: "status" } })]);
}

async function start(presenterId: string): Promise<void> {
  if (busy) return;
  busy = true;
  statusText = "Launching…";
  render();
  try {
    const { talkId } = await launch(eventId, presenterId);
    location.href = `/play/${encodeURIComponent(eventId)}/${encodeURIComponent(talkId)}?presenter=${encodeURIComponent(presenterId)}`;
  } catch {
    busy = false;
    statusText = "Couldn't launch that presenter. Try again.";
    render();
  }
}

async function setPlayed(presenterId: string, played: boolean): Promise<void> {
  if (busy || !show) return;
  busy = true;
  render();
  try {
    await markPlayed(eventId, presenterId, played);
    show = { ...show, presenters: show.presenters.map((p) => (p.id === presenterId ? { ...p, played } : p)) };
    statusText = "";
  } catch {
    statusText = "Couldn't update that presenter. Try again.";
  }
  busy = false;
  render();
}

function go(delta: number): void {
  const next = Math.max(0, Math.min(LINEUP, index + delta));
  if (next === index) return;
  index = next;
  statusText = "";
  render();
}

function toggleFullscreen(): void {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  else void document.documentElement.requestFullscreen().catch(() => {});
}

document.addEventListener("keydown", (e) => {
  if (!show || e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
  if (e.key === "f" || e.key === "F") return toggleFullscreen();
  // On the lineup, Space/Enter belong to the focused button. PageDown / PageUp: presenter clickers.
  if ((e.key === " " || e.key === "ArrowRight" || e.key === "PageDown") && index < LINEUP) {
    e.preventDefault();
    if (!e.repeat) go(1); // holding the key must not skip slides
  } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
    e.preventDefault();
    if (!e.repeat) go(-1);
  }
});

window.addEventListener("hashchange", () => {
  if (location.hash === "#lineup" && index !== LINEUP) {
    index = LINEUP;
    render();
  }
});

// Returning via the back button may restore a stale page (busy, old ✓ marks): refetch.
window.addEventListener("pageshow", (e) => {
  if (e.persisted) {
    busy = false;
    statusText = "";
    void load();
  }
});

async function load(): Promise<void> {
  root.replaceChildren(stage([kicker("Ignite Karaoke"), sub("Loading…")]));
  try {
    show = await getShow(eventId);
    document.title = `${show.event.name} — Ignite Karaoke`;
    render();
  } catch {
    const retry = el("button", { class: "btn", text: "Retry", attrs: { type: "button" } });
    retry.addEventListener("click", () => void load());
    root.replaceChildren(stage([kicker("Hmm"), headline("We couldn't load this event."), sub("Check the link, then try again."), el("div", { class: "actions" }, [retry])]));
    retry.focus();
  }
}

void load();
