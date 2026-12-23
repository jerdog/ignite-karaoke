export type Mode = "live" | "prefetched";
export type ContentFilter = "low" | "high";
export type ProviderId = "workers-ai" | "anthropic" | "openai" | "gemini";
export type TalkSource = "ai" | "manual" | "backup";
export type DeckKind = "live" | "prefetched";
export interface IntroText { welcome: string; subtitle: string; howToPlay: string[]; housekeeping: string[] }
export interface EventSettings { name: string; slideCount: number; delaySeconds: number; mode: Mode;
  contentFilter: ContentFilter; aiProvider: ProviderId | null; topics: string[]; intro: IntroText }
export interface EventRecord extends EventSettings { id: string; hasLogo: boolean; createdAt: string; updatedAt: string }
export interface Presenter { id: string; eventId: string; name: string; position: number; playedAt: string | null }
export interface Talk { id: string; eventId: string; presenterId: string | null; title: string; searchTerms: string[]; source: TalkSource }
export interface Photo { unsplashId: string; url: string; photographerName: string; photographerUrl: string; downloadLocation: string; alt: string | null }
export interface TitleSuggestion { title: string; searchTerms: string[] }
export interface TalkWithDecks extends Talk { decks: Record<DeckKind, Photo[] | null> }
/** unsplashUrl: Unsplash home link for attribution, with the server's UNSPLASH_APP_NAME UTM. */
export interface EventDetail { event: EventRecord; presenters: Presenter[]; talks: TalkWithDecks[]; providers: ProviderId[]; unsplashUrl: string }
export interface ShowResponse { event: { id: string; name: string; slideCount: number; delaySeconds: number; intro: IntroText; hasLogo: boolean };
  presenters: { id: string; name: string; position: number; played: boolean }[] }
export interface DeckResponse { talkId: string; title: string; slideCount: number; delaySeconds: number; source: DeckKind; photos: Photo[]; backupAvailable: boolean;
  unsplashUrl: string }
export interface DeckError { error: "unsplash_unavailable" | "not_enough_photos"; backupAvailable: boolean }

export const LIMITS = {
  slideCount: { min: 3, max: 25 },
  delaySeconds: { min: 5, max: 60 },
  logoBytes: 1_000_000,
  spares: 5,
  unsplashMaxCount: 30,
} as const;

export function defaultSettings(name: string): EventSettings {
  return {
    name,
    slideCount: 20,
    delaySeconds: 15,
    mode: "live",
    contentFilter: "high",
    aiProvider: null,
    topics: [],
    intro: {
      welcome: "Welcome to PowerPoint Karaoke",
      subtitle: `${name} style!`,
      howToPlay: [
        "Get a bunch of random slides",
        "Incentivize friends into presenting",
        "Get a group to watch",
        "Get a bunch of laughs",
        "Rinse. Repeat.",
      ],
      housekeeping: ["Code of Conduct applies", "Rated M for Mature", "No sexual content", "Laughter"],
    },
  };
}
