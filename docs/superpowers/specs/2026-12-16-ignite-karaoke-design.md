# Ignite Karaoke — Modernization Design

Date: 2026-12-16
Status: Ready for approval (builder check done)
Repo: `jerdog/ignite-karaoke` (private copy of `jerdog/pptkaraoke-unsplash`, full history, plus `openAI` and `connectTech-2024` branches)

## 1. Intent

PowerPoint karaoke: a presenter gets a talk title they've never seen and has to present a deck of random photos that advance automatically. The existing app (Reveal.js + Unsplash via Netlify Functions, last touched Nov 2024) works, but it's fragile on stage, has to be edited by hand for every event, and is buried inside a vendored copy of Reveal.js.

Jeremy's goals for the rebuild, in his words: **works reliably, makes sense, simple to use, and fun.**

Users: Jeremy, who runs events, and anyone who forks the repo and runs it themselves. Not a multi-tenant product.

## 2. Goals

1. **Reliable.** Nothing breaks in front of an audience. Each event chooses between:
   - **Live** decks: photos fetched when the presenter's deck is launched.
   - **Pre-fetched** decks: photos chosen during setup, previewed, and swappable by the admin.
2. **Runs hosted and local from one codebase.** Hosted on Cloudflare Workers; local via `wrangler dev` on a laptop, with no Cloudflare account required.
3. **Makes sense.** A small, readable app. The karaoke logic is easy to find. No vendored frameworks.
4. **Simple to use.** An **admin page** handles all event setup (name, logo, presenters, slide count, delay, mode, topics, titles). Nobody edits HTML per event.
5. **Fun.**
   - Talk titles are generated from **topics** entered in the admin, using an AI provider, with a hand-written title pool as a backup.
   - The admin suggests **separate photo search terms** for each title. The joke title goes on the title slide; the simpler search terms find the photos.
   - Ignite timing pressure: preset **20 slides × 15 s**, with a visible countdown and a clear end ("End. Please clap.").

## 3. Non-goals (for this build)

- Accounts or multiple tenants. Hosted admin is protected by Cloudflare Access only.
- Audience voting, a phone remote, or live audience interaction.
- Working with no internet at all. Unsplash's API terms require showing photos from Unsplash's servers (see §6.4), so photos need a network connection.
- Keeping Reveal.js or the Netlify deployment.
- CI/CD pipelines. Deployment is `wrangler deploy` (CI can come later).

## 4. Anti-goals (would count as failure even if it technically works)

- The player stalls, shows a blank or broken slide, or pops an `alert()` mid-talk.
- Someone forking the repo needs a Cloudflare account just to run it locally.
- Running a new event requires a code change.
- The admin is exposed to the public internet without Access when hosted.

## 5. Approaches considered

| | Approach | Trade-off | Outcome |
|---|---|---|---|
| **A** | Single Worker (Hono) serving API + static assets; D1 storage; Vite + Preact admin; custom lightweight slide player | We write and own a ~200-line player, but preloading, timer and failure handling are fully under our control | **Chosen by Jeremy** |
| B | Same backend, keep Reveal.js for the player | Familiar, with transitions and speaker view, but we'd keep fighting Reveal on preloading, dynamic slides and the timer (the awkward parts of today's `index.js`) | Rejected |
| C | Full-stack framework (React Router / Next via vinext on Workers) | Most capable admin, but far more moving parts than a one-person tool needs; works against "makes sense" | Rejected |
| — | Cloudflare Pages Functions | Cloudflare now steers new work to Workers + static assets | Ruled out |
| — | Node server locally + Worker hosted | Two runtimes to maintain | Ruled out |

## 6. Design

### 6.1 Runtime and layout

- One Cloudflare Worker, written in TypeScript:
  - **Hono** for routing.
  - **Workers Static Assets** to serve the built admin and player.
  - **D1** for storage.
- Locally, `wrangler dev` runs the same Worker with a local D1 (no account needed).
- Hosted, `wrangler deploy` runs it on Jeremy's Cloudflare account. Cloudflare Access protects `/admin*` and `/api/admin/*`.
- CLI: use Cloudflare's `cf` CLI (1.0, now Cloudflare's recommended default for new projects) for dev and deploy if it supports keyless local dev with local D1. Otherwise use Wrangler. The README must give one consistent set of commands either way.
- Node: current LTS. The old Node 18 pin, `netlify-cli: "*"`, gulp and the vendored Reveal source are removed.

Proposed layout (the builder may adjust):

```
src/worker/            Hono app, routes, D1 queries
src/worker/ai/         provider adapters (one file each) + registry
src/worker/unsplash.ts Unsplash client
src/admin/             Vite + Preact admin SPA
src/player/            vanilla TS slide player + show page
migrations/            D1 SQL migrations
seed/titles.json       backup title pool
```

### 6.2 Pages

- **`/admin`** (protected when hosted):
  - Lists events; create, edit or delete an event.
  - Per event:
    - Settings: name, logo, slide count, delay, Ignite preset, mode, content filter, AI provider.
    - Intro text.
    - Presenters (ordered).
    - Topics.
    - Generate titles + search terms.
    - Assign titles to presenters.
    - For pre-fetched mode: fetch, preview, and swap individual photos or re-roll a whole deck.
- **`/show/:eventId`** — the screen the host runs on the projector. It replaces today's `index.html`:
  - A short intro deck from the event's editable text (welcome, how to play, meet the presenters, housekeeping, "Are you ready?").
  - Then a **lineup** screen: one button per presenter that launches their deck. Already-played presenters are marked.
- **`/play/:eventId/:talkId`** — the karaoke player for one talk:
  1. Loading/"Ready?" gate.
  2. Title slide, which does not auto-advance. The presenter or host presses a key to start the clock.
  3. N photo slides that auto-advance every `delay` seconds.
  4. End slide ("End. Please clap.").
  5. Return to lineup.

The show and play pages are outside Access, but they are not openly guessable or abusable (Claude's call):
- Event and talk ids are random (unguessable), not sequential or name-based.
- Admin data is never exposed by these public routes.
- **Live photo fetch happens at most once per talk.** The first launch stores the result on the talk, so a relaunch or replay reuses those photos. Only the admin can re-roll, so a leaked URL can't burn through the Unsplash rate limit.
- The only public writes are "mark played" and the Unsplash download trigger. Both are limited to talks belonging to that event.

**Title assignment: both pre-assigned and drawn at launch** (Jeremy's decision):
- In the admin, Jeremy can pair any presenter with a specific approved title, or leave them unassigned.
- When an unassigned presenter is launched from the lineup, a random unused approved title is drawn and **locked** to that presenter. Relaunching or replaying uses the same title and photos.
- The lineup on the projector shows presenter names only, never titles, so the reveal happens on the title slide either way.
- If no unused titles are left, the draw falls back to the backup title pool. The lineup never blocks.
- A talk counts as **played** when the end slide is reached. Exiting with Esc mid-talk doesn't count.
- The host can toggle played and unplayed from the lineup, and the admin can un-assign a drawn title to put it back in the pool (Claude's call).

**Mode only decides what the player tries first** (Claude's call). Any event, live or pre-fetched, can have pre-fetched decks: the admin's fetch/preview/swap tools apply to every talk. In a live event, a talk with a pre-fetched deck has a backup. The player's failure screen offers it when it exists and Retry otherwise.

### 6.3 Player behavior (reliability core)

- **Preload before starting.** All N photos (plus spares) are loaded before the "Ready?" gate opens, with a visible progress indicator.
- **Bad photos get replaced, not shown.** If a photo fails or takes longer than ~8 s, a spare photo replaces it. The deck never shows a broken image.
- **If the whole fetch fails** (live mode: Unsplash error or rate limit), the player shows a clear, on-brand screen with **Retry** and **Use pre-fetched deck** (when one exists). Never an `alert()`.
- **Visible countdown bar** on every auto-advancing slide.
- **Keyboard:**
  - Space / → : advance.
  - ← : back.
  - P : pause/resume.
  - F : fullscreen.
  - Esc : back to lineup.
- **Unsplash attribution** on every photo slide: "Photo by X on Unsplash", with links and UTM params. Rendered with text nodes, not `innerHTML`.
- **Event branding:** the event logo is overlaid in a corner.

### 6.4 Unsplash

- Uses the existing `ACCESS_KEY` (Access Key, not Secret).
- One `/photos/random?count=N+spares&query=…&orientation=landscape&content_filter=<event setting>` call per deck. Max 30 per call, which covers 20 + spares.
- **Search terms → query** (Claude's call):
  - Query with the talk's first search term.
  - If Unsplash returns fewer photos than needed (or a 404), top up by querying the next term, and so on.
  - Normally that's 1 call; the worst case is one call per term.
  - Terms are never joined into one narrow query.
  - The admin can reorder terms to choose which one leads.
- Content filter defaults to `high` (stricter than the old `low`) because events have a Code of Conduct. Settable per event.
- **API guidelines:**
  - Hotlink `urls.regular`; never store copies of the images.
  - Trigger the photo's `download_location` when it's shown (proxied through the Worker so the key stays server-side).
  - Attribute each photo.
- Pre-fetched decks store photo **metadata** (id, URLs, photographer, links, `download_location`) in D1, not image bytes.
- Rate limits: demo apps get 50 req/hr. The README should explain applying for production access before hosted use at a big event. Pre-fetched mode exists partly to avoid this limit on stage.

### 6.5 AI title + search-term generation

- **Common interface:** `generate({ topics, count, eventName }) → [{ title, searchTerms[] }]`. Each provider is one adapter file, using `fetch` directly (no SDKs, to keep the Worker small).
- **Providers:**
  - **Workers AI**: hosted only, via the `AI` binding.
  - **Anthropic (Claude)**, **OpenAI**, **Google Gemini**: local or hosted, when the matching API key is set (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` in `.dev.vars` locally, Worker secrets when hosted).
- **Availability is detected at runtime.** The admin only offers providers that are configured, and each event chooses one.
- **Local runs need no Cloudflare login.** The Workers AI binding must not be in the default/local wrangler config; it goes in the production environment config. (The binding always reaches Cloudflare's servers, even under `wrangler dev`.)
- **Model per provider** is set with an env var, with sensible current defaults the builder picks at build time.
- **Output handling:**
  - Ask for JSON.
  - Validate the shape.
  - On failure or no provider, fall back to the **backup title pool** (seeded from `talkTitles.json` on `main` and the `connectTech-2024` branch, de-duplicated) with search terms derived from the event topics.
- The admin always lets Jeremy edit any generated title or search term before saving.

### 6.6 Data (D1)

The builder owns the exact schema. Entities:

- **event**:
  - id, name, slug.
  - Logo (small image stored as a BLOB, capped at about 1 MB, so no R2 is needed).
  - slide_count, delay_seconds, mode (`live` | `prefetched`), content_filter, ai_provider.
  - Intro text fields, topics (JSON), created/updated timestamps.
- **presenter**: id, event_id, name, position, played_at.
- **talk**: id, event_id, presenter_id (nullable), title, search_terms (JSON, ordered), status, plus the stored photo set once fetched (via deck_photo).
- **deck_photo**: talk_id, position, Unsplash metadata (for pre-fetched decks, plus the spares).
- **title_pool**: backup titles. Used-tracking happens per event in D1, replacing the old `/tmp` trick, which didn't work.

### 6.7 Auth

- **Hosted:**
  - Cloudflare Access policy on `/admin*` and `/api/admin/*`.
  - The Worker also validates the `Cf-Access-Jwt-Assertion` header against the team's certs when `ACCESS_TEAM_DOMAIN`/`ACCESS_AUD` are configured, so a misconfigured Access policy fails closed.
- **Local:** no auth; `wrangler dev` binds to localhost.

### 6.8 Migration from the old app

- Tag the current `main` as `legacy-v1` before the rewrite.
- Remove the vendored Reveal.js tree, gulp, Netlify config and functions, and the `.gitignore` merge-conflict markers.
- Carry over:
  - Both title lists into the seed pool.
  - The intro-deck content from `index.html` as default intro text.
  - The "End. Please clap." slide and attribution placement from `connectTech-2024`.
- Leave the `openAI` and `connectTech-2024` branches as-is for reference.

### 6.9 Quality

- Vitest:
  - `@cloudflare/vitest-pool-workers` for the Worker/API and D1.
  - Plain unit tests for provider adapters (mocked `fetch`) and player state logic (timer, spare substitution, failure states).
- A rewritten README covering:
  - Local quick-start for people forking it: Node, `npm i`, Unsplash key, optional AI key, `npm run dev`.
  - Hosted setup: D1, secrets, Workers AI, Access application.
  - Unsplash rate-limit guidance.

## 7. Constraints

- Unsplash API terms (hotlinking, download trigger, attribution); demo rate limit 50/hr.
- Workers AI is only reachable on Cloudflare's servers, so it's hosted-only by design.
- D1 row size limit (logo BLOB cap).
- Local mode must not require a Cloudflare account.

## 8. Left to the builder

- Exact schema, routes and component breakdown.
- Default models per provider.
- Visual design of the admin, show and player (dark, high-contrast, readable from the back of a room).
- Whether to share a small CSS/design-token layer between admin and player.

## 9. Calls made by Claude (for Jeremy to check)

- TypeScript throughout; Hono; Preact for the admin; vanilla TS for the player.
- Logo stored in D1 (no R2 dependency).
- Content filter defaults to `high`.
- Show/play pages are not behind Access; they're protected by random ids and fetch-once-per-talk instead (§6.2).
- Any event can hold pre-fetched decks; mode only sets what the player tries first (§6.2).
- Search terms are tried in order and top each other up, rather than joined into one query (§6.4).
- Title slide waits for a keypress before the clock starts.
- Tag `legacy-v1` and rewrite on `main`.
