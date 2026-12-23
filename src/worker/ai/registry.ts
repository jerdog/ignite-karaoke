import type { ProviderId, TitleSuggestion } from "../../shared/types";
import type { Env } from "../env";
import { backupSuggestions } from "./backup";
import { callAnthropic } from "./anthropic";
import { callGemini } from "./gemini";
import { callOpenAI } from "./openai";
import { parseSuggestions } from "./parse";
import { buildPrompt } from "./prompt";
import type { ProviderCall } from "./types";
import { callWorkersAi } from "./workers-ai";

const CALLS: Record<ProviderId, ProviderCall> = {
  "workers-ai": callWorkersAi,
  anthropic: callAnthropic,
  openai: callOpenAI,
  gemini: callGemini,
};

export function availableProviders(env: Env): ProviderId[] {
  const out: ProviderId[] = [];
  if (env.AI) out.push("workers-ai");
  if (env.ANTHROPIC_API_KEY) out.push("anthropic");
  if (env.OPENAI_API_KEY) out.push("openai");
  if (env.GEMINI_API_KEY) out.push("gemini");
  return out;
}

export interface GenerateResult {
  suggestions: TitleSuggestion[];
  source: ProviderId | "backup";
  warning?: string;
}

export async function generateSuggestions(
  env: Env,
  fetchFn: typeof fetch,
  provider: ProviderId | null,
  input: { topics: string[]; count: number; eventName: string },
  exclude: Set<string>,
): Promise<GenerateResult> {
  const backup = (warning?: string): GenerateResult => ({
    suggestions: backupSuggestions(input.topics, input.count, exclude),
    source: "backup",
    ...(warning ? { warning } : {}),
  });
  if (!provider) return backup();
  if (!availableProviders(env).includes(provider)) return backup(`${provider} is not configured; used the backup title pool.`);
  try {
    const text = await CALLS[provider](env, buildPrompt(input), fetchFn);
    const suggestions = parseSuggestions(text)
      .filter((s) => !exclude.has(s.title))
      .slice(0, input.count);
    if (suggestions.length === 0) return backup(`${provider} returned no usable titles; used the backup title pool.`);
    return { suggestions, source: provider };
  } catch {
    return backup(`${provider} failed or timed out; used the backup title pool.`);
  }
}
