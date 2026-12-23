import type { Env } from "../env";

/** maxTokens: output budget for providers that cap it (scaled to the requested title count). */
export type Prompt = { system: string; user: string; maxTokens: number };
export type ProviderCall = (env: Env, prompt: Prompt, fetchFn: typeof fetch) => Promise<string>;

export const AI_TIMEOUT_MS = 20_000;

/** ~80 output tokens per title plus overhead, floor 1024, cap 4096. 30 titles -> 2600. */
export const maxTokensFor = (count: number) => Math.min(4096, Math.max(1024, 200 + count * 80));
