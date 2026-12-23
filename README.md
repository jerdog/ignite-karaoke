# Ignite Karaoke

Presenters get a talk title they have never seen and have to present a deck of random [Unsplash](https://unsplash.com) photos that advance on their own. It is [PowerPoint karaoke](https://en.wikipedia.org/wiki/PowerPoint_karaoke) run Ignite style: 20 slides, 15 seconds each, then "End. Please clap."

It is one Cloudflare Worker (Hono, D1, static assets, a Preact admin). It runs on your laptop with no Cloudflare account, or hosted on Cloudflare.

- `/admin` sets up events: presenters, topics, AI-generated titles and photo search terms, decks.
- `/show/:eventId` is the host's projector screen: intro slides, then the lineup.
- `/play/:eventId/:talkId` is the player for one talk.

## Quick start (local, no Cloudflare account)

You need Node 24 or newer.

```bash
npm install
cp .dev.vars.example .dev.vars
```

Edit `.dev.vars`:

- `ACCESS_KEY`: your Unsplash **Access Key** (not the Secret key). Create an app at <https://unsplash.com/oauth/applications>.
- `UNSPLASH_APP_NAME`: set it to your Unsplash application's name. It is used in the attribution UTM (`utm_source`) on every Unsplash link. Defaults to `ignite_karaoke`. Hosted, add it as a plain var under `env.production.vars` in `wrangler.jsonc`.
- Optional: uncomment one AI key (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `GEMINI_API_KEY`) to generate titles. Without one, titles come from a built-in backup pool.

Then:

```bash
npm run db:migrate:local
npm run dev
```

Open <http://localhost:8787/admin>. Locally, admin works without login, but only on `localhost` / `127.0.0.1`. Check the server with `curl localhost:8787/api/health`, which returns `{"ok":true}`.

## Running an event

1. In `/admin`, create an event: name, logo, slide count, delay, mode, intro text.
2. Add presenters and topics. Generate titles and photo search terms, approve the ones you like, and optionally assign titles to presenters. Unassigned presenters get a random unused title when launched.
3. Optional: pre-fetch decks, preview them, and swap or re-roll photos.
4. Open `/show/:eventId` on the projector. Step through the intro, then pick a presenter on the lineup to launch their talk. The lineup shows names only; the title is revealed on the title slide.
5. On the title slide, press Space to start the clock. Photos advance every `delay` seconds. After the last one comes the end slide, and the talk counts as played.

Use browser fullscreen or kiosk mode on the projector, not the in-page F key. Show and play are separate pages, and in-page fullscreen exits on every page change. Browser fullscreen persists: Ctrl+Cmd+F on macOS, F11 on Windows and Linux. Kiosk mode (for example `chrome --kiosk <url>`) also keeps the URLs off the projector.

Keyboard shortcuts:

| Where | Key | Action |
| --- | --- | --- |
| Show | Space / Right arrow / Page Down | Next intro slide |
| Show | Left arrow / Page Up | Previous slide |
| Show | F | Toggle fullscreen |
| Play | Space / Right arrow / Page Down | Start (on the title slide), skip to next slide, leave (on the end slide) |
| Play | Left arrow / Page Up | Previous slide |
| Play | P | Pause / resume |
| Play | F | Toggle fullscreen |
| Play | Esc | Back to the lineup (does not count as played) |

Presenter clickers send Page Down and Page Up, so they work out of the box. Holding a key down does not skip slides. On the lineup, Space and Enter activate the focused button.

## Live vs pre-fetched

Each event has a mode that decides what the player tries first.

- **Live:** photos are fetched from Unsplash when the talk is launched. The result is stored on the talk, so a replay reuses the same photos and does not call Unsplash again.
- **Pre-fetched:** you choose the photos ahead of time in admin. The player uses them directly.

Any talk can have a pre-fetched deck, even in a live event. If a live fetch fails, the player offers the pre-fetched deck as a backup when one exists, and Retry otherwise. After a failed live fetch, Retry works again after a 15 second cooldown.

### Unsplash rate limits

Unsplash demo apps get **50 requests per hour**; production apps get 1000. Unsplash counts every request to `api.unsplash.com` ([API docs](https://unsplash.com/documentation), "Rate limiting"), and the download ping that the API guidelines require for each photo shown goes to that host, so it counts too. Budget for it:

- A 20-slide talk costs 1 request for the deck (sometimes a few more, if a search term finds nothing) plus up to 20 download pings, so about 21 requests. On a 50/hour demo key that is roughly 2 talks per hour.
- A live deck is fetched once and reused on replay; each photo is pinged at most once per talk.
- Pre-fetching moves the deck request to before the event, but the download pings still happen during the show.
- Before any real event, apply for production access at <https://unsplash.com/developers>.

## Hosting on Cloudflare

```bash
npx wrangler login
npx wrangler d1 create ignite-karaoke
npx wrangler d1 create ignite-karaoke-preview   # only if you use branch Previews
```

Forking? Put the returned database ids in `wrangler.jsonc`: the first under `env.production.d1_databases[0].database_id`, the preview one under `env.production.previews.d1_databases[0].database_id` **and** in `wrangler.preview-migrations.jsonc`. The ids committed here belong to the upstream account.

Set secrets (each command prompts for the value):

```bash
npx wrangler secret put ACCESS_KEY --env production
# Optional; likewise OPENAI_API_KEY, GEMINI_API_KEY:
npx wrangler secret put ANTHROPIC_API_KEY --env production
```

Deploy. This builds, applies the remote D1 migrations, then deploys:

```bash
npm run deploy
```

### Deploying from Git (Workers Builds)

The hosted config lives in the `production` environment, so Workers Builds' default commands target the wrong (local) config and skip migrations. In the Worker's **Settings → Builds**, set:

| Setting | Value |
| --- | --- |
| Build command | `npm run build` (or leave empty) |
| Deploy command | `npm run deploy` |
| Preview command | `npm run deploy:preview` |

`deploy:preview` applies migrations to the shared preview database (`ignite-karaoke-preview`), then runs `wrangler preview --env production`. Previews never touch production data. Admin on a Preview URL needs its own `ACCESS_*` vars in `env.production.previews.vars`, pointing at the Access app that protects your Previews (Workers → your Worker → Settings → Previews → Access). Its AUD is the `kid` query parameter in the Access login redirect: `curl -sI https://<any-preview-url>/admin`. Without those vars, preview `/admin` returns 403. Preview secrets are separate too: add them with `npx wrangler preview secret put <NAME> --env production`.

### Protect admin with Cloudflare Access

Admin is only safe when hosted behind Cloudflare Access.

1. In Cloudflare Zero Trust, create a **self-hosted application** covering the paths `/admin` and `/api/admin` on your Worker's hostname. Add a policy that allows only you.
2. Note your team name (`myteam` for `myteam.cloudflareaccess.com`) and the application's **AUD tag**.
3. Set `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`. They are not secrets, so add them as `vars` under `env.production` in `wrangler.jsonc` (there is a commented example there). Then redeploy. Do not set them in the dashboard: `wrangler deploy` overwrites dashboard-set plain vars with the config, which would bring the 403 back.

How the Worker treats them:

- `ACCESS_TEAM_DOMAIN` is `myteam` or `myteam.cloudflareaccess.com`. It must be a `*.cloudflareaccess.com` team.
- With **both** set, each admin request must carry a valid Access token for that team and AUD.
- With **neither** set, admin works only on `localhost` / `127.0.0.1` and returns 403 everywhere else. A freshly deployed Worker therefore has no admin until you do step 3.
- With only **one** set, admin returns 403.

The admin API and the public POST endpoints also reject cross-site requests (same-origin check).

## AI providers

Titles and search terms come from the provider chosen per event. A provider appears in admin when it is available:

| Provider | Enabled by | Model override | Default model |
| --- | --- | --- | --- |
| Workers AI | the `ai` binding (hosted only) | `WORKERS_AI_MODEL` | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` |
| Anthropic | `ANTHROPIC_API_KEY` | `ANTHROPIC_MODEL` | `claude-haiku-5-5` |
| OpenAI | `OPENAI_API_KEY` | `OPENAI_MODEL` | `gpt-6-luna` |
| Gemini | `GEMINI_API_KEY` | `GEMINI_MODEL` | `gemini-3.5-flash-lite` |

Workers AI needs the production `ai` binding, so it is not available in local dev. Locally, put keys in `.dev.vars`; hosted, use `wrangler secret put <NAME> --env production`. Model overrides are plain env vars (`.dev.vars` locally, `vars` under `env.production` hosted). If a provider fails, the backup title pool is used.

## Tests

```bash
npm test
```

## Legacy

The original Reveal.js and Netlify app is preserved at the `legacy-v1` tag. The version used for Connect.Tech 2024 is the `connectTech-2024` branch.
