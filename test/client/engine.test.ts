import { describe, expect, it } from "vitest";
import { initPlayer, progress, reduce, type Action, type PlayerState } from "../../src/client/play/engine";

const run = (s: PlayerState, ...as: Action[]) => as.reduce(reduce, s);
const ticks = (n: number, ms: number): Action[] => Array.from({ length: n }, () => ({ type: "tick", ms }) as Action);

describe("player engine", () => {
  it("starts on title with index -1", () => {
    expect(initPlayer(20, 15000)).toEqual({ phase: "title", index: -1, elapsedMs: 0, paused: false, slideCount: 20, delayMs: 15000 });
  });

  it("throws RangeError on bad inputs", () => {
    expect(() => initPlayer(0, 15000)).toThrow(RangeError);
    expect(() => initPlayer(-1, 15000)).toThrow(RangeError);
    expect(() => initPlayer(20, 0)).toThrow(RangeError);
    expect(() => initPlayer(20, -5)).toThrow(RangeError);
  });

  it("title ignores ticks", () => {
    const s = initPlayer(20, 15000);
    expect(run(s, { type: "tick", ms: 60000 }).phase).toBe("title");
    expect(reduce(s, { type: "tick", ms: 60000 })).toBe(s);
  });

  it("start and next leave title for slide 0", () => {
    const s = initPlayer(20, 15000);
    expect(reduce(s, { type: "start" })).toMatchObject({ phase: "slides", index: 0, elapsedMs: 0 });
    expect(reduce(s, { type: "next" })).toMatchObject({ phase: "slides", index: 0, elapsedMs: 0 });
  });

  it("20 ticks reach end; 19 ticks reach index 19", () => {
    const s = reduce(initPlayer(20, 15000), { type: "start" });
    expect(run(s, ...ticks(19, 15000))).toMatchObject({ phase: "slides", index: 19 });
    expect(run(s, ...ticks(20, 15000)).phase).toBe("end");
  });

  it("progress reflects elapsed", () => {
    const s = run(initPlayer(20, 15000), { type: "start" }, { type: "tick", ms: 7500 });
    expect(progress(s)).toBe(0.5);
    expect(progress(initPlayer(20, 15000))).toBe(0);
  });

  it("paused ticks do nothing", () => {
    const s = run(initPlayer(20, 15000), { type: "start" }, { type: "togglePause" });
    expect(s.paused).toBe(true);
    const t = reduce(s, { type: "tick", ms: 15000 });
    expect(t.index).toBe(0);
    expect(t.elapsedMs).toBe(0);
  });

  it("togglePause only works in slides", () => {
    const s = initPlayer(20, 15000);
    expect(reduce(s, { type: "togglePause" })).toBe(s);
  });

  it("prev at end goes to last slide", () => {
    const s = run(initPlayer(20, 15000), { type: "start" }, ...ticks(20, 15000));
    expect(reduce(s, { type: "prev" })).toMatchObject({ phase: "slides", index: 19, elapsedMs: 0 });
  });

  it("next at last slide goes to end", () => {
    let s = run(initPlayer(20, 15000), { type: "start" });
    for (let i = 0; i < 19; i++) s = reduce(s, { type: "next" });
    expect(s.index).toBe(19);
    expect(reduce(s, { type: "next" }).phase).toBe("end");
  });

  it("prev at index 0 stays put but resets nothing harmful", () => {
    const s = run(initPlayer(20, 15000), { type: "start" });
    expect(reduce(s, { type: "prev" })).toMatchObject({ phase: "slides", index: 0 });
  });

  it("prev goes back one and resets elapsed", () => {
    const s = run(initPlayer(20, 15000), { type: "start" }, { type: "next" }, { type: "tick", ms: 5000 });
    expect(reduce(s, { type: "prev" })).toMatchObject({ index: 0, elapsedMs: 0 });
  });

  it("a huge tick advances at most one slide", () => {
    const s = reduce(initPlayer(20, 15000), { type: "start" });
    expect(reduce(s, { type: "tick", ms: 45000 })).toMatchObject({ index: 1, elapsedMs: 0 });
  });

  it("next/prev work while paused and keep paused", () => {
    const s = run(initPlayer(20, 15000), { type: "start" }, { type: "togglePause" });
    const n = reduce(s, { type: "next" });
    expect(n).toMatchObject({ index: 1, paused: true });
    expect(reduce(n, { type: "prev" })).toMatchObject({ index: 0, paused: true });
  });

  it("end and title no-ops; does not mutate input", () => {
    const s = run(initPlayer(3, 1000), { type: "start" });
    const frozen = Object.freeze({ ...s });
    expect(() => reduce(frozen, { type: "tick", ms: 500 })).not.toThrow();
    expect(frozen.elapsedMs).toBe(0);
    const e = run(s, ...ticks(3, 1000));
    expect(e.phase).toBe("end");
    expect(reduce(e, { type: "next" })).toBe(e);
    expect(reduce(e, { type: "tick", ms: 1000 })).toBe(e);
    expect(reduce(e, { type: "start" })).toBe(e);
    expect(progress(e)).toBe(0);
    const t = initPlayer(3, 1000);
    expect(reduce(t, { type: "prev" })).toBe(t);
  });
});
