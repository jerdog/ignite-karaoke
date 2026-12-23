import { maxTokensFor, type Prompt } from "./types";

export function buildPrompt(input: { topics: string[]; count: number; eventName: string }): Prompt {
  const topics = input.topics.length ? input.topics.join(", ") : "general office and tech life";
  const system =
    "You write funny, absurd conference-talk titles for a PowerPoint karaoke game. " +
    "Reply with ONLY a JSON array, no prose and no code fences.";
  const user =
    `Write ${input.count} funny conference-talk titles for the event "${input.eventName}" about: ${topics}.\n` +
    `Return a JSON array of objects: { "title": string, "searchTerms": string[] }.\n` +
    `"searchTerms" are 2-3 short, concrete, photographable phrases (e.g. "rubber duck", "traffic jam") ` +
    `that would find fitting stock photos. They must not be the title itself.`;
  return { system, user, maxTokens: maxTokensFor(input.count) };
}
