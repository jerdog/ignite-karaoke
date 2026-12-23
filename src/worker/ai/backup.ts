import type { TitleSuggestion } from "../../shared/types";
import seedTitles from "../../../seed/titles.json";

function shuffle<T>(items: T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function backupSuggestions(topics: string[], count: number, exclude: Set<string>): TitleSuggestion[] {
  const all = seedTitles as string[];
  const fresh = shuffle(all.filter((t) => !exclude.has(t)));
  const titles: string[] = [];
  while (titles.length < count) {
    // Pool exhausted: reuse titles.
    const pool = fresh.length ? fresh : shuffle(all);
    for (const t of pool) {
      if (titles.length >= count) break;
      titles.push(t);
    }
    if (!all.length) break;
  }
  return titles.map((title) => ({
    title,
    searchTerms: topics.length ? [...shuffle(topics).slice(0, 2), "funny"] : ["funny", "office"],
  }));
}
