export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  AI?: Ai;
  ACCESS_KEY: string;
  UNSPLASH_APP_NAME?: string;
  ANTHROPIC_API_KEY?: string;
  OPENAI_API_KEY?: string;
  GEMINI_API_KEY?: string;
  ANTHROPIC_MODEL?: string;
  OPENAI_MODEL?: string;
  GEMINI_MODEL?: string;
  WORKERS_AI_MODEL?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
}
