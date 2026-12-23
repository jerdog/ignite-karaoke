export type Phase = "title" | "slides" | "end";
export interface PlayerState {
  phase: Phase;
  index: number;
  elapsedMs: number;
  paused: boolean;
  slideCount: number;
  delayMs: number;
}
export type Action =
  | { type: "start" }
  | { type: "next" }
  | { type: "prev" }
  | { type: "tick"; ms: number }
  | { type: "togglePause" };

export function initPlayer(slideCount: number, delayMs: number): PlayerState {
  if (!(slideCount > 0)) throw new RangeError(`slideCount must be > 0, got ${slideCount}`);
  if (!(delayMs > 0)) throw new RangeError(`delayMs must be > 0, got ${delayMs}`);
  return { phase: "title", index: -1, elapsedMs: 0, paused: false, slideCount, delayMs };
}

function advance(s: PlayerState): PlayerState {
  if (s.phase === "title") return { ...s, phase: "slides", index: 0, elapsedMs: 0 };
  if (s.phase === "end") return s;
  if (s.index + 1 >= s.slideCount) return { ...s, phase: "end", elapsedMs: 0 };
  return { ...s, index: s.index + 1, elapsedMs: 0 };
}

export function reduce(s: PlayerState, a: Action): PlayerState {
  switch (a.type) {
    case "start":
      return s.phase === "title" ? advance(s) : s;
    case "next":
      return advance(s);
    case "prev":
      if (s.phase === "end") return { ...s, phase: "slides", index: s.slideCount - 1, elapsedMs: 0 };
      if (s.phase === "slides" && s.index > 0) return { ...s, index: s.index - 1, elapsedMs: 0 };
      if (s.phase === "slides") return s.elapsedMs === 0 ? s : { ...s, elapsedMs: 0 };
      return s;
    case "tick": {
      if (s.phase !== "slides" || s.paused || !(a.ms > 0)) return s;
      const elapsed = s.elapsedMs + a.ms;
      // At most one slide per tick; no remainder carried (tab-background safety).
      return elapsed >= s.delayMs ? advance(s) : { ...s, elapsedMs: elapsed };
    }
    case "togglePause":
      return s.phase === "slides" ? { ...s, paused: !s.paused } : s;
  }
}

export function progress(s: PlayerState): number {
  return s.phase === "slides" ? Math.min(1, s.elapsedMs / s.delayMs) : 0;
}
