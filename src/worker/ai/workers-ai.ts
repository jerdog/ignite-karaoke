import { AI_TIMEOUT_MS, type ProviderCall } from "./types";

// Source: https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/
export const DEFAULT_WORKERS_AI_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

export const callWorkersAi: ProviderCall = async (env, prompt) => {
  if (!env.AI) throw new Error("Workers AI binding missing");
  const model = env.WORKERS_AI_MODEL || DEFAULT_WORKERS_AI_MODEL;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Workers AI timed out")), AI_TIMEOUT_MS);
  });
  try {
    const run = env.AI.run as unknown as (m: string, i: unknown) => Promise<{ response?: string }>;
    const out = await Promise.race([
      run.call(env.AI, model, {
        messages: [
          { role: "system", content: prompt.system },
          { role: "user", content: prompt.user },
        ],
        // Text-generation models default to max_tokens 256, which truncates the JSON array.
        max_tokens: prompt.maxTokens,
      }),
      timeout,
    ]);
    return typeof out?.response === "string" ? out.response : "";
  } finally {
    clearTimeout(timer);
  }
};
