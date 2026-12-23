import { AI_TIMEOUT_MS, type ProviderCall } from "./types";

// Source: https://aistudio.google.com/docs/models (stable, most cost-effective)
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

export const callGemini: ProviderCall = async (env, prompt, fetchFn) => {
  const model = env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
  const res = await fetchFn(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "x-goog-api-key": env.GEMINI_API_KEY ?? "", "content-type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: prompt.system }] },
        contents: [{ role: "user", parts: [{ text: prompt.user }] }],
      }),
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
    },
  );
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
  const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  return body.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
};
