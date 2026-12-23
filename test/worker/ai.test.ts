import { describe, expect, it } from "vitest";
import type { Env } from "../../src/worker/env";
import { parseSuggestions } from "../../src/worker/ai/parse";
import { backupSuggestions } from "../../src/worker/ai/backup";
import { availableProviders, generateSuggestions } from "../../src/worker/ai/registry";

const input = { topics: ["devops"], count: 3, eventName: "Ignite" };
const env = (o: object) => o as unknown as Env;
const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
const arr = '[{"title":"A","searchTerms":["x"]},{"title":"B","searchTerms":["y","z"]}]';

describe("parseSuggestions", () => {
  it("handles fences and leading prose", () => {
    expect(parseSuggestions('Here:\n```json\n[ {"title":"A","searchTerms":["x"]} ]\n```')).toEqual([
      { title: "A", searchTerms: ["x"] },
    ]);
  });
  it("drops invalid items and non-json", () => {
    const text = JSON.stringify([
      { title: "", searchTerms: ["x"] },
      { title: "NoTerms" },
      { title: "x".repeat(200), searchTerms: ["x"] },
      { title: " Ok ", searchTerms: ["a", "b", "c", "d", "e"] },
    ]);
    expect(parseSuggestions(text)).toEqual([{ title: "Ok", searchTerms: ["a", "b", "c", "d"] }]);
    expect(parseSuggestions("not json")).toEqual([]);
  });
});

describe("availableProviders", () => {
  it("filters by key and binding in order", () => {
    expect(availableProviders(env({ ANTHROPIC_API_KEY: "k" }))).toEqual(["anthropic"]);
    expect(availableProviders(env({ ANTHROPIC_API_KEY: "k", AI: {} }))).toEqual(["workers-ai", "anthropic"]);
  });
});

describe("backupSuggestions", () => {
  it("avoids excluded titles and uses topics", () => {
    const first = backupSuggestions(["devops"], 3, new Set());
    const exclude = new Set(first.map((s) => s.title));
    const next = backupSuggestions(["devops"], 3, exclude);
    expect(next).toHaveLength(3);
    for (const s of next) {
      expect(exclude.has(s.title)).toBe(false);
      expect(s.searchTerms).toContain("devops");
    }
  });
  it("uses default terms without topics and reuses titles when exhausted", () => {
    const s = backupSuggestions([], 200, new Set());
    expect(s).toHaveLength(200);
    expect(s[0].searchTerms).toEqual(["funny", "office"]);
  });
});

describe("generateSuggestions", () => {
  it("anthropic request and parse", async () => {
    let req: Request | undefined;
    const fetchFn = (async (url: string, init: RequestInit) => {
      req = new Request(url, init);
      return json({ content: [{ text: arr }] });
    }) as unknown as typeof fetch;
    const r = await generateSuggestions(env({ ANTHROPIC_API_KEY: "k" }), fetchFn, "anthropic", input, new Set());
    expect(r.source).toBe("anthropic");
    expect(r.suggestions).toHaveLength(2);
    expect(req!.headers.get("x-api-key")).toBe("k");
    expect((await req!.json<{ model: string }>()).model).toBe("claude-haiku-5-5");
  });
  it("falls back with warning when the call throws", async () => {
    const fetchFn = (async () => {
      throw new DOMException("timeout", "TimeoutError");
    }) as unknown as typeof fetch;
    const r = await generateSuggestions(env({ ANTHROPIC_API_KEY: "k" }), fetchFn, "anthropic", input, new Set());
    expect(r.source).toBe("backup");
    expect(r.warning).toBeDefined();
    expect(r.suggestions).toHaveLength(3);
  });
  it("falls back when output is unparseable", async () => {
    const fetchFn = (async () => json({ content: [{ text: "sorry" }] })) as unknown as typeof fetch;
    const r = await generateSuggestions(env({ ANTHROPIC_API_KEY: "k" }), fetchFn, "anthropic", input, new Set());
    expect(r.source).toBe("backup");
    expect(r.warning).toBeDefined();
  });
  it("falls back on non-ok responses", async () => {
    const fetchFn = (async () => new Response("no", { status: 500 })) as unknown as typeof fetch;
    const r = await generateSuggestions(env({ ANTHROPIC_API_KEY: "k" }), fetchFn, "anthropic", input, new Set());
    expect(r.source).toBe("backup");
  });
  it("null provider gives backup without warning; unavailable warns", async () => {
    const fetchFn = (async () => json({})) as unknown as typeof fetch;
    const a = await generateSuggestions(env({}), fetchFn, null, input, new Set());
    expect(a.source).toBe("backup");
    expect(a.warning).toBeUndefined();
    const b = await generateSuggestions(env({}), fetchFn, "openai", input, new Set());
    expect(b.source).toBe("backup");
    expect(b.warning).toBeDefined();
  });
  it("openai wire format", async () => {
    const fetchFn = (async () => json({ choices: [{ message: { content: arr } }] })) as unknown as typeof fetch;
    const r = await generateSuggestions(env({ OPENAI_API_KEY: "k" }), fetchFn, "openai", input, new Set());
    expect(r.source).toBe("openai");
    expect(r.suggestions[0].title).toBe("A");
  });
  it("gemini wire format", async () => {
    let url = "";
    const fetchFn = (async (u: string) => {
      url = u;
      return json({ candidates: [{ content: { parts: [{ text: arr }] } }] });
    }) as unknown as typeof fetch;
    const r = await generateSuggestions(env({ GEMINI_API_KEY: "k", GEMINI_MODEL: "m1" }), fetchFn, "gemini", input, new Set());
    expect(r.source).toBe("gemini");
    expect(url).toContain("/models/m1:generateContent");
  });
  it("workers-ai wire format", async () => {
    const AI = { run: async () => ({ response: arr }) };
    const r = await generateSuggestions(env({ AI }), fetch, "workers-ai", input, new Set());
    expect(r.source).toBe("workers-ai");
    expect(r.suggestions).toHaveLength(2);
  });
});
