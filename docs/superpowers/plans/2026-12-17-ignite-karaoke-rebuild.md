# Ignite Karaoke Rebuild Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the vendored-Reveal.js/Netlify PowerPoint-karaoke app with a single Cloudflare Worker app: an admin page for event setup (with AI-generated titles), a show page (intro + lineup), and a custom karaoke player. It runs locally without a Cloudflare account and hosted behind Cloudflare Access.

**Architecture:**
- One TypeScript Worker (Hono) serves `/api/admin/*` (Access-guarded), `/api/public/*` and three Vite-built pages (admin, show, play) from Workers Static Assets.
- D1 stores events, presenters, talks and photo-set metadata.
- Unsplash and the AI providers are called from the Worker through an injectable `fetch`, so they can be tested.

**Tech Stack:** TypeScript, Hono, Cloudflare Workers + D1 + Static Assets, Wrangler 4, Vite (multi-page build), Preact (admin only), vanilla TS (show/play), jose (Access JWT), Vitest with `@cloudflare/vitest-pool-workers`.

**Spec:** `docs/superpowers/specs/2026-12-16-ignite-karaoke-design.md`

## Global Constraints

**Tooling and setup**
- **CLI: Wrangler**, using `wrangler.jsonc`. The spec's `cf` condition isn't met: Cloudflare's `cf` docs don't confirm sign-in-free local dev or Vitest pool support. Do not add `cloudflare.config.ts`.
- **Local mode needs no Cloudflare login.**
  - The top-level `wrangler.jsonc` has no `ai` binding and no remote bindings.
  - Workers AI is declared only under `env.production`, with all other bindings repeated there and `"name": "ignite-karaoke"`.
  - Deploy is `wrangler deploy --env production`.
- Node: current LTS (24.x).
- Remove the vendored Reveal.js, gulp, Netlify config/functions and `netlify-cli`.

**Unsplash API**
- Hotlink `urls.regular`; never store image bytes.
- Attribute every photo: "Photo by {name} on Unsplash", with both links carrying `?utm_source={UNSPLASH_APP_NAME}&utm_medium=referral` (default `ignite_karaoke`).
- Trigger `download_location` server-side when a photo is shown.
- Auth via header `Authorization: Client-ID {ACCESS_KEY}`.
- `content_filter` defaults to `high`.
- At most 30 photos per request.

**Limits and defaults**
- `slideCount` 3–25 (default 20).
- `delaySeconds` 5–60 (default 15). The Ignite preset is 20 × 15.
- `SPARES = 5`.
- `LOGO_MAX_BYTES = 1_000_000`.

**Security and safety**
- Event, presenter and talk ids are random, URL-safe and 21 characters long (unguessable). Never sequential, never derived from names.
- The player never calls `alert()` and never shows a broken image.
- All user- and API-provided strings are rendered with `textContent` or Preact JSX, never `innerHTML`.
- Live photos are fetched at most once per talk. Only admin endpoints clear or re-roll a stored photo set.
- **Public endpoints may write only:**
  - Draw a title at launch.
  - Mark played or unplayed.
  - Trigger an Unsplash download for a photo already stored on that talk. The URL is looked up in D1, never taken from the client.

  Every public route checks that the presenter or talk belongs to `:eventId`.
- **Admin auth fails closed.** If `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` are set, require a valid `Cf-Access-Jwt-Assertion`. If they're unset, allow only requests whose hostname is `localhost` or `127.0.0.1`.

**AI providers**
- Workers AI is available only when the `AI` binding exists.
- Anthropic, OpenAI and Gemini are available when `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `GEMINI_API_KEY` is set.
- Models come from `ANTHROPIC_MODEL`, `OPENAI_MODEL`, `GEMINI_MODEL` and `WORKERS_AI_MODEL`. The Anthropic default is `claude-haiku-5-5`. **Look up** the other defaults in each provider's current docs at implementation time; don't guess.
- No provider SDKs: call each with `fetch`, or `env.AI.run` for Workers AI.
- Every AI call has a 20 s timeout.

**Copy**
- End slide: `End.` / `Please clap.`
- Fixed "what is" slide: `A game where participants present slides they've never seen before` and `{slideCount} slides advancing every {delaySeconds}s`.
- Default intro text:
  - welcome `Welcome to PowerPoint Karaoke`
  - subtitle `{event name} style!`
  - howToPlay `Get a bunch of random slides`, `Incentivize friends into presenting`, `Get a group to watch`, `Get a bunch of laughs`, `Rinse. Repeat.`
  - housekeeping `Code of Conduct applies`, `Rated M for Mature`, `No sexual content`, `Laughter`

**Plan-level decisions that refine the spec**
- The backup title pool is the bundled `seed/titles.json`, not a D1 table. Per-event "used" tracking comes from the `talks` table.
- Drawing a title at launch is a scoped public write.
- Each talk can hold two photo sets, `live` and `prefetched`. Mode picks which one the player tries first.

## Review Focus

1. **Unsplash rate limit hit mid-show** (Unsplash returns 403 "Rate Limit Exceeded" or 429). The player shows the on-brand error screen with **Use pre-fetched deck** (when a backup exists) and **Retry**. Tested in Task 3 (`UnsplashError` with status) and Task 7 (`502` + `backupAvailable: true`).
2. **Launch double-clicked or opened in two tabs** for an unassigned presenter. Exactly one title is drawn and both calls return the same `talkId`. Tested in Task 7.
3. **Titles and names with `&`, `#`, quotes, `<b>` or emoji.** The Unsplash query is URL-encoded, the API returns raw strings, and the UI renders them as text. Tested in Tasks 3 and 7; the text-only rendering rule is in Global Constraints.
4. **Event with no talks, or every talk already drawn, and no AI configured.** Launch still succeeds by drawing from the backup pool, never repeating a title already used in that event. Tested in Task 7.
5. **The AI returns fenced, partial or malformed JSON, or times out.** Valid items are kept. Zero valid items means falling back to the backup pool with a `warning`; the admin never sees an error dead end. Tested in Task 4.

---

## File Structure

```
package.json, tsconfig.json, wrangler.jsonc, vite.config.ts, vitest.config.ts
.dev.vars.example, .gitignore, README.md
migrations/0001_init.sql
seed/titles.json                     backup title pool (strings)
src/shared/types.ts                  DTOs, limits, defaults shared by worker + client
src/worker/index.ts                  default export { fetch } = createApp({ fetchFn: fetch })
src/worker/app.ts                    createApp(deps) — Hono app, mounts routes + page serving
src/worker/env.ts                    Env type
src/worker/ids.ts                    newId()
src/worker/db/events.ts | presenters.ts | talks.ts | photos.ts
src/worker/unsplash.ts               fetchDeckPhotos, triggerDownload, UnsplashError
src/worker/ai/{types,prompt,parse,backup,registry,anthropic,openai,gemini,workers-ai}.ts
src/worker/access.ts                 adminGuard middleware
src/worker/deck.ts                   launchPresenter, getDeck (fetch-once logic)
src/worker/routes/admin.ts | public.ts
src/client/shared/{api.ts,styles.css}
src/client/play/{index.html,engine.ts,preload.ts,main.ts}
src/client/show/{index.html,main.ts}
src/client/admin/{index.html,main.tsx,App.tsx,EventList.tsx,EventEditor.tsx,TalksPanel.tsx,DeckPreview.tsx}
test/worker/*.test.ts                (workers pool)
test/client/*.test.ts                (node environment)
```

---

### Task 1: Legacy removal and toolchain scaffold

**Files:**
- Delete: everything tracked except `LICENSE`, `README.md`, `docs/`, `.remember/`
- Create: `package.json`, `tsconfig.json`, `wrangler.jsonc`, `vite.config.ts`, `vitest.config.ts`, `.gitignore`, `.dev.vars.example`, `seed/titles.json`, `src/worker/{index,app,env}.ts`, placeholder `src/client/{admin,show,play}/index.html`
- Test: `test/worker/health.test.ts`

**Interfaces:**
- Produces:
  - `createApp(deps: { fetchFn: typeof fetch }): Hono<{ Bindings: Env }>`
  - `Env`:
    - `DB: D1Database`
    - `ASSETS: Fetcher`
    - `AI?: Ai`
    - `ACCESS_KEY: string`
    - `UNSPLASH_APP_NAME?: string`
    - `ANTHROPIC_API_KEY?`, `OPENAI_API_KEY?`, `GEMINI_API_KEY?`
    - `ANTHROPIC_MODEL?`, `OPENAI_MODEL?`, `GEMINI_MODEL?`, `WORKERS_AI_MODEL?`
    - `ACCESS_TEAM_DOMAIN?`, `ACCESS_AUD?`
  - Scripts: `dev`, `build`, `test`, `db:migrate:local`, `deploy`.

- [ ] **Step 1: Tag and remove legacy**

```bash
git tag legacy-v1 main
git rm -r -q --ignore-unmatch css dist examples img js plugin test gulpfile.js index.html index-1.html demo.html index.js netlify netlify.toml package.json package-lock.json .env-example .gitignore
```

- [ ] **Step 2: Build `seed/titles.json`**

Build a JSON array of unique title strings, in the order of first appearance. The sources are the `title` fields from `git show legacy-v1:netlify/functions/talkTitles.json` and `git show connectTech-2024:netlify/functions/talkTitles.json`. Expected: at least 25 entries.

- [ ] **Step 3: Write the scaffold files**

`package.json`:
- `"type": "module"`, `"private": true`, `"engines": { "node": ">=24" }`.
- deps: `hono`, `preact`, `jose`.
- devDeps:
  - `wrangler`, `vite`, `@preact/preset-vite`, `typescript`, `@cloudflare/workers-types`, `concurrently`.
  - `vitest` and `@cloudflare/vitest-pool-workers`, at the vitest version the pool package's peer range allows.

Scripts:
- `"build": "vite build"`
- `"dev": "vite build && concurrently -k \"vite build --watch\" \"wrangler dev\""`
- `"db:migrate:local": "wrangler d1 migrations apply DB --local"`
- `"deploy": "vite build && wrangler d1 migrations apply DB --remote --env production && wrangler deploy --env production"`
- `"test": "vitest run"`

`wrangler.jsonc` (top level = local):
- `name: "ignite-karaoke"`, `main: "src/worker/index.ts"`, current `compatibility_date`.
- `d1_databases: [{ binding: "DB", database_name: "ignite-karaoke", database_id: "local-only", migrations_dir: "migrations" }]`.
- `assets: { directory: "./dist/client", binding: "ASSETS", run_worker_first: ["/api/*", "/admin*", "/show/*", "/play/*"] }`.
- `env.production`: the same `name`, `d1_databases` (with `database_id: "REPLACE_WITH_YOUR_D1_ID"`) and `assets`, plus `ai: { binding: "AI" }`.

`vite.config.ts`:
- `root: "src/client"`, `build.outDir: "../../dist/client"`, `emptyOutDir: true`.
- `rollupOptions.input`: `admin/index.html`, `show/index.html`, `play/index.html`.
- Plugin: `@preact/preset-vite`.

`vitest.config.ts`: two projects.
- **`worker`:**
  - `test/worker/**`, using the installed `@cloudflare/vitest-pool-workers` per its README.
  - Reads `wrangler.jsonc` (top-level env).
  - A setup file applies `migrations/` to the test D1, using the pool's `readD1Migrations` / `applyD1Migrations`.
- **`client`:** `test/client/**`, `environment: "node"`.

`.gitignore`: `node_modules/`, `dist/`, `.wrangler/`, `.dev.vars`, `.DS_Store`.

`.dev.vars.example`: `ACCESS_KEY=`, plus commented `ANTHROPIC_API_KEY=`, `OPENAI_API_KEY=`, `GEMINI_API_KEY=`, `UNSPLASH_APP_NAME=ignite_karaoke`.

- [ ] **Step 4: Write the failing test**

```ts
// test/worker/health.test.ts
import { env } from "cloudflare:test";
import { createApp } from "../../src/worker/app";
it("GET /api/health returns ok", async () => {
  const res = await createApp({ fetchFn: fetch }).request("/api/health", {}, env);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
});
```

- [ ] **Step 5: Run it — expect FAIL** (`createApp` missing). Run: `npm install && npm test`

- [ ] **Step 6: Implement `createApp` with `GET /api/health → { ok: true }`**, and have `src/worker/index.ts` export `default { fetch: createApp({ fetchFn: fetch }).fetch }`. Create a minimal `migrations/0001_init.sql` containing only `SELECT 1;` (Task 2 replaces it) so the setup file has something to apply.

- [ ] **Step 7: Verify tests and keyless local dev**

Run: `npm test` → PASS.

Then, with no Wrangler login (`wrangler logout` first if needed), copy `.dev.vars.example` to `.dev.vars` and run `npm run dev`. Then `curl -s localhost:8787/api/health` → `{"ok":true}`.

- [ ] **Step 8: Commit**

```bash
git add -A ':!.remember' && git commit -m "chore: replace legacy Reveal/Netlify app with Worker scaffold"
```

---

### Task 2: Shared types, schema and data layer

**Files:**
- Create: `src/shared/types.ts`, `src/worker/ids.ts`, `migrations/0001_init.sql` (replace), `src/worker/db/{events,presenters,talks,photos}.ts`
- Test: `test/worker/db.test.ts`

**Interfaces:**
- Produces `src/shared/types.ts`:

```ts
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
export interface EventDetail { event: EventRecord; presenters: Presenter[]; talks: TalkWithDecks[]; providers: ProviderId[] }
export interface ShowResponse { event: { id: string; name: string; slideCount: number; delaySeconds: number; intro: IntroText; hasLogo: boolean };
  presenters: { id: string; name: string; position: number; played: boolean }[] }
export interface DeckResponse { talkId: string; title: string; slideCount: number; delaySeconds: number; source: DeckKind; photos: Photo[]; backupAvailable: boolean }
export interface DeckError { error: "unsplash_unavailable" | "not_enough_photos"; backupAvailable: boolean }
export const LIMITS = { slideCount: { min: 3, max: 25 }, delaySeconds: { min: 5, max: 60 }, logoBytes: 1_000_000, spares: 5, unsplashMaxCount: 30 } as const;
export function defaultSettings(name: string): EventSettings; // values from Global Constraints; mode "live", contentFilter "high", aiProvider null, topics []
```

- Produces `newId(): string`: 21 characters from `[A-Za-z0-9_-]`, using `crypto.getRandomValues`.

- Produces the DB modules. Every function takes `db: D1Database` first:
  - **events:**
    - `createEvent(db, name): Promise<EventRecord>`
    - `getEvent(db, id): Promise<EventRecord | null>`
    - `listEvents(db): Promise<EventRecord[]>` (newest first)
    - `updateEvent(db, id, patch: Partial<EventSettings>): Promise<EventRecord | null>`
    - `deleteEvent(db, id): Promise<boolean>`
    - `setLogo(db, id, bytes: ArrayBuffer | null, type: string | null)`
    - `getLogo(db, id): Promise<{ bytes: ArrayBuffer; type: string } | null>`
  - **presenters:**
    - `listPresenters(db, eventId)`, ordered by position.
    - `replacePresenters(db, eventId, list: { id?: string; name: string }[]): Promise<Presenter[]>`. Keeps the ids it's given and their `playedAt`, deletes omitted rows, and sets position to the array index.
    - `setPlayed(db, eventId, presenterId, played: boolean): Promise<boolean>`. Returns false if the presenter isn't in the event.
  - **talks:**
    - `listTalks(db, eventId)`
    - `getTalk(db, eventId, talkId)`
    - `createTalk(db, eventId, t: { title; searchTerms; source; presenterId?: string | null }): Promise<Talk>`
    - `updateTalk(db, eventId, talkId, patch: { title?; searchTerms?; presenterId?: string | null })`
    - `deleteTalk(db, eventId, talkId)`
    - `findTalkByPresenter(db, eventId, presenterId)`
    - `assignRandomUnassigned(db, eventId, presenterId): Promise<Talk | null>`
  - **photos:**
    - `getPhotoSet(db, talkId, kind: DeckKind): Promise<Photo[] | null>`
    - `savePhotoSet(db, talkId, kind, photos: Photo[])` (replaces)
    - `clearPhotoSet(db, talkId, kind)`
    - `replacePhotoAt(db, talkId, kind, position, photo)`
    - `findPhoto(db, talkId, unsplashId): Promise<Photo | null>`

- [ ] **Step 1: Write the schema** in `migrations/0001_init.sql`:
  - `events(id TEXT PRIMARY KEY, name, slide_count INTEGER, delay_seconds INTEGER, mode, content_filter, ai_provider NULL, topics TEXT /*JSON*/, intro TEXT /*JSON*/, logo BLOB NULL, logo_type NULL, created_at, updated_at)`
  - `presenters(id PK, event_id REFERENCES events ON DELETE CASCADE, name, position INTEGER, played_at NULL)`
  - `talks(id PK, event_id REFERENCES events ON DELETE CASCADE, presenter_id REFERENCES presenters ON DELETE SET NULL, title, search_terms TEXT /*JSON*/, source, created_at, UNIQUE(presenter_id))`
  - `photos(talk_id REFERENCES talks ON DELETE CASCADE, kind, position INTEGER, unsplash_id, url, photographer_name, photographer_url, download_location, alt NULL, PRIMARY KEY(talk_id, kind, position))`

- [ ] **Step 2: Write failing tests** in `test/worker/db.test.ts`:
  - `newId()` matches `/^[A-Za-z0-9_-]{21}$/`, and 1000 calls are all unique.
  - `createEvent(db, "Connect.Tech")` returns `slideCount 20`, `delaySeconds 15`, `mode "live"`, `contentFilter "high"`, `intro.subtitle "Connect.Tech style!"` and `hasLogo false`.
  - `replacePresenters` with `[{name:"A"},{name:"B"}]` then `[{id:bId,name:"B"},{name:"C"}]` → names `["B","C"]`, B keeps its id, positions `[0,1]`.
  - Deleting a presenter who has an assigned talk leaves the talk with `presenterId === null`.
  - Two talks, one unassigned: `assignRandomUnassigned` returns it with `presenterId` set; a second call for another presenter returns `null`.
  - A second `createTalk` with the same `presenterId` rejects (the UNIQUE constraint).
  - `savePhotoSet` with 3 photos, then `getPhotoSet` returns them in order. `getPhotoSet(db, id, "prefetched")` returns `null` when only `live` is saved.
  - `deleteEvent` cascades: talks and photos are gone.

- [ ] **Step 3: Run — expect FAIL.** `npm test -- test/worker/db.test.ts`

- [ ] **Step 4: Implement** the modules.
  - `assignRandomUnassigned` uses a single statement:
    `UPDATE talks SET presenter_id = ?1 WHERE id = (SELECT id FROM talks WHERE event_id = ?2 AND presenter_id IS NULL ORDER BY random() LIMIT 1) RETURNING *`
  - JSON columns are parsed and serialized at the module boundary. Rows map to camelCase DTOs.

- [ ] **Step 5: Run — expect PASS.** Then run `npm run db:migrate:local`, which should succeed.

- [ ] **Step 6: Commit** — `feat: D1 schema and data layer`

---

### Task 3: Unsplash client

**Files:**
- Create: `src/worker/unsplash.ts`
- Test: `test/worker/unsplash.test.ts`

**Interfaces:**
- Consumes: `Photo`, `ContentFilter`, `LIMITS` (Task 2)
- Produces:
  - `class UnsplashError extends Error { status: number; code: "unsplash_unavailable" | "not_enough_photos" }`
  - `fetchDeckPhotos(opts: { fetchFn: typeof fetch; accessKey: string; appName: string; terms: string[]; count: number; contentFilter: ContentFilter }): Promise<Photo[]>`
  - `triggerDownload(fetchFn, accessKey, downloadLocation: string): Promise<void>`. Never throws; errors are logged.

**Algorithm (`fetchDeckPhotos`):**
1. The query order is `[...terms, "funny"]`. Skip empty terms and duplicates.
2. For each query, request `GET https://api.unsplash.com/photos/random?query={enc}&count={min(30, count - have)}&orientation=landscape&content_filter={cf}` with headers `Authorization: Client-ID {key}` and `Accept-Version: v1`.
3. A 404 means move on to the next term. Any other non-OK response throws `UnsplashError(status, "unsplash_unavailable")`.
4. Append the results, removing duplicates by `id`, and stop once `count` photos are collected.
5. Map `photographerUrl` to `user.links.html` and the Unsplash link, each with the UTM params from Global Constraints.
6. If, after all queries, there are still fewer than `count - LIMITS.spares` photos, throw `UnsplashError(200, "not_enough_photos")`.

- [ ] **Step 1: Write failing tests**, using a stub `fetchFn` that records URLs and returns canned JSON:
  - Terms `["C&C #1"]`, count 25: the first URL contains `query=C%26C%20%231` and `count=25`, the auth header is `Client-ID k`, and `content_filter=high` is passed through.
  - The first term returns 10 photos, so a second request goes out for the second term with `count=15`. The result has 25 photos, with no duplicates even when the stub repeats an id.
  - All terms 404, then `"funny"` returns 25 → 25 photos returned, and the last URL has `query=funny`.
  - The stub returns 403 with body `Rate Limit Exceeded` → rejects with an `UnsplashError` where `status === 403` and `code === "unsplash_unavailable"`.
  - All queries return 2 photos for count 25 → rejects with `code === "not_enough_photos"`.
  - `photographerUrl` ends with `?utm_source=ignite_karaoke&utm_medium=referral`.
  - `triggerDownload` calls the given URL with the auth header, and resolves even when the stub throws.

- [ ] **Step 2: Run — expect FAIL.** **Step 3: Implement.** **Step 4: Run — expect PASS.**

- [ ] **Step 5: Commit** — `feat: Unsplash client with term fallback`

---

### Task 4: AI title generation (providers, parsing, backup)

**Files:**
- Create: `src/worker/ai/{types,prompt,parse,backup,registry,anthropic,openai,gemini,workers-ai}.ts`
- Test: `test/worker/ai.test.ts`

**Interfaces:**
- Consumes: `Env`, `ProviderId`, `TitleSuggestion`, `seed/titles.json`
- Produces:
  - `type ProviderCall = (env: Env, prompt: { system: string; user: string }, fetchFn: typeof fetch) => Promise<string>`. One per provider file. Uses the `*_MODEL` env vars and `AbortSignal.timeout(20_000)`.
  - `buildPrompt(input: { topics: string[]; count: number; eventName: string }): { system: string; user: string }`
    - The prompt asks for a JSON array of `{ "title", "searchTerms" }`.
    - Titles are funny conference-talk titles about the topics.
    - `searchTerms` are 2–3 short, concrete, photographable phrases, not the title itself.
  - `parseSuggestions(text: string): TitleSuggestion[]`
    - Takes the first `[`…`]` span, tolerating code fences and leading prose.
    - Keeps items with a non-empty `title` (trimmed, ≤ 120 chars) and 1–4 non-empty `searchTerms`, truncating to 4.
    - Returns `[]` when nothing is valid.
  - `backupSuggestions(topics: string[], count: number, exclude: Set<string>): TitleSuggestion[]`
    - Picks random titles from `seed/titles.json` that aren't in `exclude`.
    - Each item's `searchTerms` = 2 random topics + `"funny"`, or `["funny", "office"]` when there are no topics.
    - If the pool runs out, it reuses titles.
  - `availableProviders(env: Env): ProviderId[]`, in the order `workers-ai`, `anthropic`, `openai`, `gemini`, filtered by binding or key presence.
  - `generateSuggestions(env, fetchFn, provider: ProviderId | null, input, exclude: Set<string>): Promise<{ suggestions: TitleSuggestion[]; source: ProviderId | "backup"; warning?: string }>`
    - Falls back to `backupSuggestions` when the provider is null or unavailable, when the call throws or times out, or when parsing finds zero valid items. In the fallback cases `warning` says why.

**Provider wire formats:**
- **anthropic:** `POST https://api.anthropic.com/v1/messages`
  - Headers `x-api-key`, `anthropic-version: 2023-06-01`.
  - Body `{ model, max_tokens: 1024, system, messages: [{ role: "user", content: user }] }`.
  - Text is `content[0].text`.
- **openai:** `POST https://api.openai.com/v1/chat/completions`
  - Bearer auth.
  - Body `{ model, messages: [system, user] }`.
  - Text is `choices[0].message.content`.
- **gemini:** `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`
  - Header `x-goog-api-key`.
  - Body `{ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: user }] }] }`.
  - Text is `candidates[0].content.parts[0].text`.
- **workers-ai:** `env.AI.run(model, { messages: [system, user] })`. Text is `.response`.

- [ ] **Step 1: Write failing tests:**
  - `parseSuggestions` on fenced `` ```json [ {"title":"A","searchTerms":["x"]} ] ``` `` with leading prose → `[{title:"A",searchTerms:["x"]}]`.
  - `parseSuggestions` drops items with an empty title, missing searchTerms, or a 200-char title. `"not json"` → `[]`.
  - `availableProviders({ ANTHROPIC_API_KEY: "k" })` → `["anthropic"]`. Adding `AI: {}` → `["workers-ai","anthropic"]`.
  - `generateSuggestions` with provider `anthropic` and a stub returning a valid body → `source "anthropic"`; the request carries the `x-api-key` header and model `claude-haiku-5-5`.
  - The stub throws (simulating a timeout) → `source "backup"`, `warning` defined, `suggestions.length === count`.
  - The stub returns `"sorry"` → `source "backup"`.
  - Provider `null` → `source "backup"`, with no warning.
  - `backupSuggestions(["devops"], 3, exclude)` never returns an excluded title while unexcluded ones remain, and each item's `searchTerms` contains `"devops"`.
  - One test per remaining provider (openai, gemini, workers-ai): a stub response in that provider's wire format is turned into suggestions.

- [ ] **Step 2: Run — expect FAIL.** **Step 3: Implement.** **Step 4: Run — expect PASS.**

- [ ] **Step 5: Commit** — `feat: AI title generation with provider registry and backup pool`

---

### Task 5: Admin access guard

**Files:**
- Create: `src/worker/access.ts`
- Test: `test/worker/access.test.ts`

**Interfaces:**
- Produces:
  - `adminGuard(opts?: { jwks?: JWTVerifyGetKey }): MiddlewareHandler<{ Bindings: Env }>`
  - Uses jose's `createRemoteJWKSet(new URL(\`${team}/cdn-cgi/access/certs\`))` by default, and `jwtVerify(token, jwks, { issuer: team, audience: aud })`.
  - `team` is `ACCESS_TEAM_DOMAIN` normalized to `https://<team>.cloudflareaccess.com` (no trailing slash).

- [ ] **Step 1: Write failing tests.** Mount the guard on a throwaway Hono route. Use a local key pair from jose's `generateKeyPair` and a `createLocalJWKSet` passed as `opts.jwks`:
  - No Access env + `http://localhost/x` → 200.
  - No Access env + `https://karaoke.example.com/x` → 403.
  - Access env set and no header → 403.
  - A valid token with the right aud and iss → 200.
  - A token with the wrong aud → 403.
  - An expired token → 403.

- [ ] **Step 2: Run — expect FAIL.** **Step 3: Implement.** **Step 4: Run — expect PASS.**

- [ ] **Step 5: Commit** — `feat: fail-closed Cloudflare Access guard for admin`

---

### Task 6: Admin API

**Files:**
- Create: `src/worker/routes/admin.ts`
- Modify: `src/worker/app.ts` (mount at `/api/admin` behind `adminGuard()`)
- Test: `test/worker/admin-api.test.ts`

**Interfaces:**
- Consumes: Tasks 2–5.
- Produces the routes below. JSON in and out; errors are `{ error: string }`. All validation uses the `LIMITS` values, and a validation failure returns 400.

| Method & path | Body → Response |
|---|---|
| `GET /events` | → `EventRecord[]` |
| `POST /events` | `{ name }` → `EventRecord` (201) |
| `GET /events/:id` | → `EventDetail` (404 if missing) |
| `PATCH /events/:id` | `Partial<EventSettings>` → `EventRecord` |
| `DELETE /events/:id` | → 204 |
| `PUT /events/:id/logo` | raw body, `Content-Type: image/*` → 204. A body over `LIMITS.logoBytes` returns 413; a non-image type returns 415 |
| `DELETE /events/:id/logo` | → 204 |
| `PUT /events/:id/presenters` | `{ id?, name }[]` → `Presenter[]` |
| `POST /events/:id/suggestions` | `{ count }` (1–30) → `{ suggestions, source, warning? }`. Uses the event's `aiProvider`; `exclude` = the event's existing talk titles. Nothing is saved |
| `POST /events/:id/talks` | `{ title, searchTerms, source? = "manual" }` → `Talk` (201) |
| `PATCH /events/:id/talks/:talkId` | `{ title?, searchTerms?, presenterId? }` → `Talk`. A presenter already holding a talk returns 409 |
| `DELETE /events/:id/talks/:talkId` | → 204 |
| `POST /events/:id/talks/:talkId/prefetch` | → `Photo[]`. Calls `fetchDeckPhotos` with `count = slideCount + spares` and saves the `prefetched` set, replacing any existing one. An `UnsplashError` returns 502 `{ error: code }` |
| `POST /events/:id/talks/:talkId/prefetch/:position/swap` | → `Photo`. Fetches with `count` 1 and replaces that position |
| `DELETE /events/:id/talks/:talkId/decks/:kind` | → 204 (re-roll: the next launch fetches again) |

- [ ] **Step 1: Write failing tests**, using `createApp({ fetchFn: stub })` and `app.request(..., env)` with a `localhost` URL:
  - The create → get → patch `slideCount: 8` → get round trip reflects the change.
  - Patching `slideCount: 30` → 400. Patching `delaySeconds: 4` → 400.
  - The same request from host `example.com` with no Access env → 403.
  - A 1_000_001-byte logo → 413. A 10-byte `image/png` → 204, then `hasLogo` is true.
  - `suggestions` with no provider → `source "backup"`, and `suggestions` excludes the titles of existing talks.
  - `prefetch` on an event with `slideCount 20` makes the stub see `count=25`, and the stored prefetched set has 25 photos.
  - `prefetch` when the stub returns 403 → 502 with `{ error: "unsplash_unavailable" }`.
  - `swap` at position 3 changes only position 3.
  - A `PATCH` that assigns presenter P to a second talk → 409.
  - A talk route with a `talkId` from another event → 404.

- [ ] **Step 2: Run — expect FAIL.** **Step 3: Implement.** **Step 4: Run — expect PASS.**

- [ ] **Step 5: Commit** — `feat: admin API`

---

### Task 7: Public API — show, launch/draw, deck, download, played

**Files:**
- Create: `src/worker/deck.ts`, `src/worker/routes/public.ts`
- Modify: `src/worker/app.ts` (mount at `/api/public`)
- Test: `test/worker/public-api.test.ts`

**Interfaces:**
- Consumes: Tasks 2–4.
- Produces:
  - `launchPresenter(env, eventId, presenterId): Promise<Talk | null>` (null means the presenter isn't in the event):
    1. Return the existing talk from `findTalkByPresenter`.
    2. Otherwise `assignRandomUnassigned`.
    3. Otherwise create a `backup`-source talk with `backupSuggestions(event.topics, 1, <all talk titles in event>)[0]`, assigned to the presenter.
    4. If step 2 or 3 hits the UNIQUE violation (a concurrent launch), return `findTalkByPresenter` again.
  - `getDeck(env, fetchFn, eventId, talkId, source: "auto" | "prefetched"): Promise<DeckResponse | DeckError>`:
    - `first` = `prefetched` when `source === "prefetched"` or `event.mode === "prefetched"`; otherwise `live`.
    - If the `first` set is stored, return it.
    - If `first` is `prefetched` and none is stored, fall through to live.
    - Live: return the stored live set; otherwise `fetchDeckPhotos` with `count = slideCount + spares`, save it as `live`, and return it.
    - On an `UnsplashError`, return `DeckError { error: code, backupAvailable: <prefetched set exists> }`.
    - `backupAvailable` in a `DeckResponse` is true when `source === "live"` and a prefetched set exists.

| Method & path | Response |
|---|---|
| `GET /events/:eventId/show` | `ShowResponse` (404 if no event) |
| `GET /events/:eventId/logo` | image bytes with the stored `Content-Type` (404 if none) |
| `POST /events/:eventId/presenters/:presenterId/launch` | `{ talkId }` (404 if the presenter isn't in the event) |
| `GET /events/:eventId/talks/:talkId/deck?source=auto\|prefetched` | `DeckResponse` 200, or `DeckError` 502 |
| `POST /events/:eventId/talks/:talkId/photos/:unsplashId/download` | 204. Looks up `download_location` with `findPhoto` (404 if not on this talk) and runs `triggerDownload` via `executionCtx.waitUntil` |
| `POST /events/:eventId/presenters/:presenterId/played` | `{ played: boolean }` → 204 (404 if the presenter isn't in the event) |

- [ ] **Step 1: Write failing tests.** Pass `createExecutionContext()` from `cloudflare:test` as the 4th argument to `app.request` so that `waitUntil` works, and `await waitOnExecutionContext(ctx)` before asserting on download calls.
  - `show` lists the presenters in order with `played: false`, and the response contains no `talks`, `topics` or `aiProvider` keys.
  - Launching a pre-assigned presenter returns their assigned talk.
  - Launching an unassigned presenter with 2 unassigned talks returns one of them, which is now assigned.
  - `Promise.all` of two launches for the same unassigned presenter → identical `talkId`, and exactly one talk is assigned to that presenter.
  - An event with zero talks and no AI: launch → a talk with `source "backup"` whose title is in `seed/titles.json`. Launching 3 presenters gives 3 distinct titles.
  - A title containing `<b>&"x"</b>` comes back byte-identical in `DeckResponse.title`.
  - Fetch once, live mode: the first `deck` call hits the stub; the second does not (stub call count stays at 1) and returns the same photos.
  - Live mode with the stub returning 403 and a stored prefetched set → 502 `{ error: "unsplash_unavailable", backupAvailable: true }`. Then `?source=prefetched` → 200 with `source: "prefetched"`.
  - Prefetched mode with no prefetched set → a live fetch happens and `source` is `"live"`.
  - `download` for an `unsplashId` that isn't on the talk → 404. A stored id → 204 and the stub sees the stored `download_location`.
  - A presenter id from event A used under event B's URL → 404 for both `launch` and `played`.
  - `played` true, then `show` reports `played: true`; `played` false reverts it.

- [ ] **Step 2: Run — expect FAIL.** **Step 3: Implement.** **Step 4: Run — expect PASS.**

- [ ] **Step 5: Commit** — `feat: public show/launch/deck API with fetch-once and backup`

---

### Task 8: Player engine and preloader (pure logic)

**Files:**
- Create: `src/client/play/engine.ts`, `src/client/play/preload.ts`
- Test: `test/client/engine.test.ts`, `test/client/preload.test.ts`

**Interfaces:**
- Produces:

```ts
// engine.ts
export type Phase = "title" | "slides" | "end";
export interface PlayerState { phase: Phase; index: number; elapsedMs: number; paused: boolean; slideCount: number; delayMs: number }
export type Action = { type: "start" } | { type: "next" } | { type: "prev" } | { type: "tick"; ms: number } | { type: "togglePause" };
export function initPlayer(slideCount: number, delayMs: number): PlayerState; // phase "title", index -1
export function reduce(s: PlayerState, a: Action): PlayerState;
export function progress(s: PlayerState): number; // elapsedMs / delayMs in slides phase, else 0
// preload.ts
export function selectDeckPhotos(photos: Photo[], slideCount: number,
  load: (url: string) => Promise<void>, timeoutMs?: number /* 8000 */): Promise<Photo[]>;
```

**Engine rules:**
- In `title`, `start`/`next` moves to `slides` index 0, elapsed 0. A tick does nothing, because the title slide doesn't auto-advance.
- In `slides`, a tick adds `ms` when not paused. Once `elapsedMs >= delayMs`, the index advances and elapsed resets to 0. Advancing past `slideCount - 1` moves to `end`.
- `next` advances immediately and resets elapsed.
- `prev` goes back one slide and resets elapsed. At index 0 it stays put. From `end` it goes to the last slide.
- `togglePause` only works in `slides`.

**Preload rules:**
- Load all photos in parallel. Each is OK if `load` resolves within `timeoutMs`.
- Return the successful photos, keeping their original order, truncated to `slideCount`. Failed or slow photos are dropped, so spares take their place.
- May return fewer than `slideCount`. Returning 0 is the caller's error state.

- [ ] **Step 1: Write failing tests:**
  - `initPlayer(20, 15000)`, then ticks of 60000 → still `title`.
  - `start`, then 20 ticks of 15000 → `end`. After 19 ticks → `slides` index 19.
  - A tick of 7500 at index 0 → `progress` 0.5.
  - Pausing, then a tick of 15000 → the index is unchanged.
  - `prev` at `end` → index 19, `slides`.
  - `next` at index 19 → `end`.
  - `selectDeckPhotos` with 25 photos, where photos 2 and 5 reject and photo 7 never resolves (fake timers, 8000 ms) → 20 photos, with 2, 5 and 7 excluded and the order kept.
  - With only 12 loadable photos → 12 returned.

- [ ] **Step 2: Run — expect FAIL.** **Step 3: Implement.** **Step 4: Run — expect PASS.**

- [ ] **Step 5: Commit** — `feat: player engine and spare-aware preloader`

---

### Task 9: Show and play pages (DOM)

**Files:**
- Create: `src/client/shared/{api.ts,styles.css}`, `src/client/show/{index.html,main.ts}`, `src/client/play/{index.html,main.ts}`
- Modify: `src/worker/app.ts`. Page routes return the matching asset:
  - `/admin`, `/admin/*` → `env.ASSETS.fetch(new Request(new URL("/admin/", req.url)))`
  - `/show/:eventId` → `/show/`
  - `/play/:eventId/:talkId` → `/play/`
- Test: `test/worker/pages.test.ts`. The routing test uses a stub `ASSETS` fetcher and checks the asset path requested.

**Interfaces:**
- Consumes: the Task 7 routes, Task 8 `engine` and `preload`.
- Produces `api.ts` typed helpers:
  - `getShow(eventId)`
  - `launch(eventId, presenterId)`
  - `getDeck(eventId, talkId, source)`
  - `markPlayed(eventId, presenterId, played)`
  - `triggerDownload(eventId, talkId, unsplashId)`

**Behavior (from spec §6.2–6.3):**
- **Show page:**
  - The intro slides, in order: welcome + subtitle → fixed "what is" slide → how to play → meet the presenters (names) → housekeeping → `Are you ready?` → lineup.
  - Space or → advances; ← goes back.
  - The event logo is overlaid in the bottom-right when `hasLogo` is true.
  - **Lineup:** one button per presenter, with played presenters dimmed and marked ✓. Clicking launches the presenter and navigates to `/play/:eventId/:talkId?presenter=:presenterId`. A small toggle beside each name marks played or unplayed.
  - `/show/:id#lineup` opens directly on the lineup.
- **Play page:**
  1. A loading screen with a preload progress counter.
  2. `getDeck(..., "auto")`. A `DeckError` shows the error screen: an on-brand message, a **Retry** button, and **Use pre-fetched deck** only when `backupAvailable`.
  3. `selectDeckPhotos`. Zero photos shows the same error screen.
  4. The title slide shows the talk title (no timer). Space or → starts.
  5. Photo slides: full-bleed photo, a countdown bar driven by `requestAnimationFrame` ticks to `reduce`, and attribution text and links built with `createElement`/`textContent`. Call `triggerDownload` once per photo when it's first shown.
  6. The event logo overlays the bottom-right corner of every play slide when `hasLogo` is true. Use `/api/public/events/:eventId/logo`; the play page reads `hasLogo` from `getShow`.
  7. The end slide shows the copy from Global Constraints. Reaching `end` calls `markPlayed(..., true)` (only when the `presenter` param is present).
- **Keys:**
  - Space / → : next.
  - ← : prev.
  - P : pause.
  - F : fullscreen.
  - Esc : back to `/show/:eventId#lineup`.
- **Styles:** dark, high-contrast, large type that's readable from the back of a room.

- [ ] **Step 1: Write the failing routing test.** `/play/abc/def` makes the ASSETS stub receive the path `/play/`; `/show/abc` → `/show/`; `/admin/anything` → `/admin/`.
- [ ] **Step 2: Run — expect FAIL.** **Step 3: Implement the page routes, then the two pages.** **Step 4: Run tests — expect PASS.**
- [ ] **Step 5: Manual browser verification** (`npm run dev`, with a real `ACCESS_KEY` in `.dev.vars`). Create an event and 3 presenters through `curl` to the admin API, then check:
  - The intro flows to the lineup.
  - A launch plays the title slide, then auto-advances with the countdown bar visible.
  - The end slide appears and the lineup then shows ✓.
  - With `ACCESS_KEY` set to an invalid value, a fresh talk shows the error screen with Retry and no `alert`.

  Record what you observed in the task report.
- [ ] **Step 6: Commit** — `feat: show and play pages`

---

### Task 10: Admin UI (Preact)

**Files:**
- Create: `src/client/admin/{index.html,main.tsx,App.tsx,EventList.tsx,EventEditor.tsx,TalksPanel.tsx,DeckPreview.tsx}`
- Modify: `src/client/shared/api.ts` (add admin helpers mirroring Task 6 routes)

**Interfaces:**
- Consumes: the Task 6 routes and the `EventDetail` / `TitleSuggestion` types.

**Behavior:**
- Hash routing: `#/` is the event list; `#/events/:id` is the editor.
- **Event list:** create (name), open, delete (with confirmation), and a link to `/show/:id`.
- **EventEditor sections:**
  - **Settings:**
    - Name, slide count, delay, an "Ignite 20×15" preset button.
    - Mode (live/pre-fetched), content filter.
    - AI provider: a select of `EventDetail.providers` plus "None (backup titles)".
    - Topics (chips).
    - Intro text fields.
    - Logo upload (client-side check against `LIMITS.logoBytes`).
  - **Presenters:** ordered list with add, remove and reorder; saved with `PUT /presenters`.
- **TalksPanel:**
  - "Generate N titles" shows the suggestions with editable title and ordered search terms, and a checkbox to keep each one. Accepted items are saved as talks with `source "ai"` (or `"backup"` when `source` was backup). Any `warning` appears inline.
  - "Add title manually".
  - Each talk: edit title and terms; reorder terms (the first term leads); assign it to a presenter or "Draw at launch"; delete.
- **DeckPreview** (per talk):
  - "Pre-fetch photos" shows a thumbnail grid. Main slides come first; the spares are labeled.
  - Click a thumbnail to swap it.
  - "Re-roll deck".
  - "Clear live deck" when a live set exists.
- All text is rendered through JSX (no `dangerouslySetInnerHTML`).

- [ ] **Step 1: Implement**, then check `npm run build` (exit 0, no type errors from `tsc --noEmit`).
- [ ] **Step 2: Manual browser verification** at `http://localhost:8787/admin`:
  - Create an event, apply the Ignite preset, and add 4 presenters.
  - Generate 5 titles with no provider: the backup warning text is absent and 5 rows appear. Accept 4.
  - Pre-assign 1 title. Pre-fetch one deck and swap one thumbnail.
  - Open the show and run one drawn and one pre-assigned talk end to end.

  Record observations.
- [ ] **Step 3: Commit** — `feat: admin UI`

---

### Task 11: README and production config

**Files:**
- Modify: `README.md` (full rewrite), `wrangler.jsonc` (comments only)

- [ ] **Step 1: Write the README.** Sections:
  - **What it is:** Ignite rules.
  - **Quick start (local, no Cloudflare account):**
    - Node 24, `npm install`.
    - Copy `.dev.vars.example` to `.dev.vars` and add the Unsplash Access Key (not the Secret key) and an optional AI key.
    - `npm run db:migrate:local`, `npm run dev`, then open `http://localhost:8787/admin`.
  - **Running an event:** admin → show → lineup, plus keyboard shortcuts.
  - **Live vs pre-fetched**, and the Unsplash 50 req/hr demo limit, with a pointer to applying for production access.
  - **Hosting on Cloudflare:**
    - `wrangler login`, `wrangler d1 create ignite-karaoke`, then put the id in `env.production`.
    - `wrangler secret put ACCESS_KEY --env production` (and the AI keys).
    - `npm run deploy`.
    - Create a Cloudflare Access self-hosted application covering `/admin` and `/api/admin`.
    - Set `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` as vars, and note that admin returns 403 until they're set.
  - **AI providers:** which env var enables each one; Workers AI is hosted-only.
  - **Legacy:** the `legacy-v1` tag and the `connectTech-2024` branch.
- [ ] **Step 2: Verify the quick start from a clean clone.**
  ```bash
  git clone . /tmp/ik-check && cd /tmp/ik-check
  ```
  Follow the README exactly, as written. `curl localhost:8787/api/health` → `{"ok":true}` and `/admin` loads.
- [ ] **Step 3: Run the full test suite** — `npm test`, all PASS.
- [ ] **Step 4: Commit** — `docs: README for local and hosted use`
