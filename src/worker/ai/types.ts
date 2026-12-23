import type { Env } from "../env";

export type Prompt = { system: string; user: string };
export type ProviderCall = (env: Env, prompt: Prompt, fetchFn: typeof fetch) => Promise<string>;

export const AI_TIMEOUT_MS = 20_000;
