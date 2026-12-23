import type { TitleSuggestion } from "../../shared/types";

export function parseSuggestions(text: string): TitleSuggestion[] {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end <= start) return [];
  let data: unknown;
  try {
    data = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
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
