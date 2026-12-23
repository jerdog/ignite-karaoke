import type { TitleSuggestion } from "../../shared/types";

/**
 * Pulls title suggestions out of model output. Tolerates code fences, prose around the
 * array (including stray `[` before it), and truncated output: when the array as a whole
 * doesn't parse, every complete top-level `{...}` object inside it is recovered.
 */
export function parseSuggestions(text: string): TitleSuggestion[] {
  for (let start = text.indexOf("["); start >= 0; start = text.indexOf("[", start + 1)) {
    const items = parseArrayAt(text, start);
    const out = items ? validate(items) : [];
    if (out.length) return out;
  }
  return [];
}

/** Items of the array starting at `start`: whole-array parse first, then object-by-object recovery. */
function parseArrayAt(text: string, start: number): unknown[] | null {
  const end = text.lastIndexOf("]");
  if (end > start) {
    try {
      const data: unknown = JSON.parse(text.slice(start, end + 1));
      if (Array.isArray(data)) return data;
    } catch {
      // fall through to recovery
    }
  }
  return recoverObjects(text, start + 1);
}

/** Scans for balanced top-level objects from `from`, respecting strings and escapes. */
function recoverObjects(text: string, from: number): unknown[] {
  const out: unknown[] = [];
  let depth = 0;
  let objStart = -1;
  let inString = false;
  let escaped = false;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") {
      if (depth === 0) objStart = i;
      depth++;
    } else if (ch === "}" && depth > 0) {
      depth--;
      if (depth === 0) {
        try {
          out.push(JSON.parse(text.slice(objStart, i + 1)));
        } catch {
          // skip a malformed object
        }
      }
    } else if (ch === "]" && depth === 0) break; // end of this array
  }
  return out;
}

function validate(data: unknown[]): TitleSuggestion[] {
  const out: TitleSuggestion[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const { title, searchTerms } = item as { title?: unknown; searchTerms?: unknown };
    if (typeof title !== "string" || !Array.isArray(searchTerms)) continue;
    const t = title.trim();
    if (!t || t.length > 120) continue;
    const terms = searchTerms
      .filter((s): s is string => typeof s === "string")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 4);
    if (terms.length === 0) continue;
    out.push({ title: t, searchTerms: terms });
  }
  return out;
}
