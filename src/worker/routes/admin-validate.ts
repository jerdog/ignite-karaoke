import { LIMITS, type EventSettings, type IntroText, type ProviderId } from "../../shared/types";

const PROVIDERS: ProviderId[] = ["workers-ai", "anthropic", "openai", "gemini"];

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const bad = (error: string): Parsed<never> => ({ ok: false, error });

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function str(v: unknown, field: string, max: number): Parsed<string> {
  if (typeof v !== "string" || !v.trim()) return bad(`${field} must be a non-empty string`);
  if (v.trim().length > max) return bad(`${field} must be at most ${max} characters`);
  return ok(v.trim());
}

function strList(v: unknown, field: string, maxItems: number, maxLen: number, minItems = 0): Parsed<string[]> {
  if (!Array.isArray(v) || v.length < minItems || v.length > maxItems) return bad(`${field} must be an array of ${minItems}-${maxItems} strings`);
  const out: string[] = [];
  for (const item of v) {
    const s = str(item, field, maxLen);
    if (!s.ok) return s;
    out.push(s.value);
  }
  return ok(out);
}

function int(v: unknown, field: string, min: number, max: number): Parsed<number> {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) return bad(`${field} must be an integer ${min}-${max}`);
  return ok(v);
}

export const parseName = (v: unknown) => str(v, "name", 100);
export const parseCount = (v: unknown) => int(v, "count", 1, 30);
export const parseSearchTerms = (v: unknown) => strList(v, "searchTerms", 4, 60, 1);

function parseIntro(v: unknown): Parsed<IntroText> {
  if (!isObj(v)) return bad("intro must be an object");
  const welcome = str(v.welcome, "intro.welcome", 200);
  const subtitle = str(v.subtitle, "intro.subtitle", 200);
  const howToPlay = strList(v.howToPlay, "intro.howToPlay", 20, 200);
  const housekeeping = strList(v.housekeeping, "intro.housekeeping", 20, 200);
  for (const r of [welcome, subtitle, howToPlay, housekeeping]) if (!r.ok) return r;
  return ok({
    welcome: (welcome as { value: string }).value, subtitle: (subtitle as { value: string }).value,
    howToPlay: (howToPlay as { value: string[] }).value, housekeeping: (housekeeping as { value: string[] }).value,
  });
}

/** Validates known keys only; unknown keys are ignored and absent keys are omitted (never `undefined`). */
export function parseEventPatch(body: unknown): Parsed<Partial<EventSettings>> {
  if (!isObj(body)) return bad("body must be an object");
  const out: Partial<EventSettings> = {};
  const take = <K extends keyof EventSettings>(key: K, r: Parsed<EventSettings[K]>): string | null => {
    if (!r.ok) return r.error;
    out[key] = r.value;
    return null;
  };
  let err: string | null = null;
  if ("name" in body) err ??= take("name", parseName(body.name));
  if ("slideCount" in body) err ??= take("slideCount", int(body.slideCount, "slideCount", LIMITS.slideCount.min, LIMITS.slideCount.max));
  if ("delaySeconds" in body) err ??= take("delaySeconds", int(body.delaySeconds, "delaySeconds", LIMITS.delaySeconds.min, LIMITS.delaySeconds.max));
  if ("mode" in body) err ??= take("mode", body.mode === "live" || body.mode === "prefetched" ? ok(body.mode) : bad("mode must be live or prefetched"));
  if ("contentFilter" in body) err ??= take("contentFilter", body.contentFilter === "low" || body.contentFilter === "high" ? ok(body.contentFilter) : bad("contentFilter must be low or high"));
  if ("aiProvider" in body) {
    const p = body.aiProvider;
    err ??= take("aiProvider", p === null || PROVIDERS.includes(p as ProviderId) ? ok(p as ProviderId | null) : bad("aiProvider is not a known provider"));
  }
  if ("topics" in body) err ??= take("topics", strList(body.topics, "topics", 20, 60));
  if ("intro" in body) err ??= take("intro", parseIntro(body.intro));
  return err ? bad(err) : ok(out);
}

export function parsePresenterList(body: unknown): Parsed<{ id?: string; name: string }[]> {
  if (!Array.isArray(body) || body.length > 500) return bad("body must be an array of presenters");
  const out: { id?: string; name: string }[] = [];
  for (const item of body) {
    if (!isObj(item)) return bad("each presenter must be an object");
    const name = str(item.name, "name", 80);
    if (!name.ok) return name;
    if (item.id !== undefined && typeof item.id !== "string") return bad("id must be a string");
    out.push(item.id ? { id: item.id, name: name.value } : { name: name.value });
  }
  return ok(out);
}

export function parseTalkTitle(v: unknown) {
  return str(v, "title", 120);
}
