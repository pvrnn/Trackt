# Newsroom

`apps/newsroom` reads the news sources registered in the central catalog, picks the stories
that matter, writes them up and **publishes** them — or, when a story continues one it
already ran, updates that article. It also corrects a work's status or release date when the
sources state the change. With `NEWSROOM_AUTO_PUBLISH=false` it files drafts for a person
instead ([ADR-0005](adr/0005-news-and-newsroom-agent.md) and its amendment). It is
project-operated, like `apps/catalog`: self-hosted instances never run it.

## One run

| Step | File | Model | What it does |
| --- | --- | --- | --- |
| Ingest | `pipeline/ingest.ts` | — | Polls each enabled source (conditional GET for feeds; Steam at most every `NEWSROOM_STEAM_INTERVAL_HOURS`) and files new entries in the catalog's ledger. The ledger's primary key is the dedup. |
| Cluster | `pipeline/cluster.ts` | 1 call per 100 entries (8 with Mistral 5 Nano) | From headlines and the first 500 characters only: groups entries reporting the same event, drops what is not news, rates each story's importance 1–5, and names the works it is about. |
| Extract | `pipeline/extract.ts` | — | The text to write from. Feed text of 1,000+ characters or usable Steam text is read directly. Shorter teasers trigger a page fetch (only URLs from a registered feed, only where `robots.txt` allows) and extraction with Readability. Each source contributes up to 9,000 characters within a shared 12,000-character writing budget. |
| Resolve | `pipeline/resolve.ts` | — | Links the story to catalog works by exact title or synonym match; works that share a title (a remake) need the year, or stay unlinked. Steam posts are linked to the game they were polled for. A work the catalog lacks stays unlinked. |
| Follow-up | `pipeline/followup.ts` | 1 call, only when a recent article shares a subject work or names one the catalog lacks | Decides whether the story is a development of an article from the last `NEWSROOM_FOLLOW_UP_DAYS`. |
| Write | `pipeline/write.ts` | 1–2 calls per story | Writes the title, dek and body (for a follow-up, the whole earlier article revised), then runs `checks.ts`. A draft that fails gets one retry with the failures listed; failing twice, nothing is filed. |
| File | `pipeline/publish.ts` | — | `POST /v1/admin/news`, then `PATCH {status:'published'}` when auto-publish is on; a follow-up is one `PATCH` that keeps every earlier source and work. Every source is credited and the ledger entries are marked used. The cover is the subject work's own catalog art, never a third-party image. |
| Update works | `pipeline/facts.ts` | 1 call per story with a linked subject | Proposes a status change or release date per subject work; `vetUpdate` applies it through `PATCH /v1/admin/media/:id` only if the quoted evidence is in the sources word for word, the status move fits the kind, and the date is plausible and no less precise. |

Entries the run sets aside are filed `skipped` (not news, below the importance bar, too
old, no usable text, draft rejected). Stories that do not fit in `NEWSROOM_MAX_STORIES_PER_RUN`
stay `pending` for the next run, most important first.

## Deploying it

`apps/newsroom/Dockerfile` builds an image that runs once and exits; CI builds it and runs
`docker/smoke-test-newsroom.sh` on every PR (`docker-newsroom`). It runs as the `newsroom`
service of the Railway project, beside `catalog`, configured on the service itself (Railway
offers new services no config-as-code):

| Setting | Value |
| --- | --- |
| Source | `pvrnn/Trackt`, branch `main` |
| Dockerfile | `apps/newsroom/Dockerfile` (its cache mounts carry this service's id) |
| Cron | `0 */3 * * *` — every 3 hours, UTC |
| Restart policy | never |
| `CATALOG_URL` | `https://${{catalog.RAILWAY_PUBLIC_DOMAIN}}` |
| `CATALOG_ADMIN_TOKEN` | `${{catalog.CATALOG_ADMIN_TOKEN}}` |
| `OPENCODE_API_KEY` | Selects DeepSeek V4.1 Flash via OpenCode and overrides the provider settings below. Timeout and output token limits still apply. |
| `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`, `LLM_JSON_MODE`, `LLM_EXTRA_BODY` | the model endpoint and generation settings, as in `.env.example` |
| `NODE_ENV`, `LOG_LEVEL` | `production`, `info` |

Leave `NEWSROOM_INTERVAL_MINUTES` unset there: the cron is the loop. A run that finds no
source registered at all registers the starting set (`src/sources/starting.ts`); once any
exists, sources are managed over the admin API and the agent leaves them alone. Steam still
polls at most every `NEWSROOM_STEAM_INTERVAL_HOURS`, so every other run reads it.

**The killswitch** is `NEWSROOM_ENABLED=false` on the service: each run then logs
`newsroom disabled` and exits before reading the rest of its configuration, so it holds even
when that is broken. Railway redeploys on a variable change, so it applies from the next run;
to stop a run already going, stop its deployment. To turn off one source instead,
`PATCH /v1/admin/news/sources/:id {"enabled": false}`.

## What it logs

Every line is JSON (pino; pretty-printed only with `NODE_ENV=development`) and carries the
run's `runId`. A run logs its settings, every entry ingested, every entry set aside with the
reason, every story the cluster step found with its importance, works and reason, each model
call with its step, tokens and latency, each story's source texts, linked works, follow-up
decision, checks, filing and publication, every work change applied or refused with the
evidence, and a closing summary. A run of 195 entries is about 450 lines.

The same `runId` is the run's row in the catalog's history, with its counts, token use and
one outcome per story (`filed`, `updated`, `rejected`, `failed` or `deferred`):

```sh
curl -H "Authorization: Bearer $CATALOG_ADMIN_TOKEN" "$CATALOG_URL/v1/admin/newsroom/runs?limit=10"
```

A run that died stays `running` there; one that threw is `failed` with its error.

## Inspecting a run

In the production Railway Observability dashboard, select **24 hours** or longer
(the cron runs every three hours). Start with **Newsroom · Run summaries** or
**Newsroom · Rejections and failures**. Copy the run ID to filter the logs, or
open the corresponding root span in **Newsroom · Run traces**. These RailQL
queries also work in the explorer after replacing the placeholders.

```text
logs{service=newsroom @runId="RUN_ID"}
spans{service=newsroom trace_id="TRACE_ID"}
logs{service=newsroom message="model call" @retry=true}
```

- A `newsroom.run` span shows counts and token totals. A successful run can have
  zero publications. Check the stale, minor, deferred and rejected counts.
- Expand `newsroom.ingest` for source counts, HTTP responses and Steam failures.
  A failed source can be skipped while other feeds succeed.
- Expand `newsroom.story` for sources, extraction, work resolution, model calls,
  filing and work updates. The outcome and article ID link back to catalog history.
- Each `chat <model>` span identifies the step, prompt version, token usage,
  editorial retry and failed check names. Child `newsroom.model.request` spans
  show individual HTTP attempts, including provider retries. Editorial rejection
  after two drafts is distinct from a failed model request.

The SDK writes structured span summaries to the existing log and exports
OTLP/HTTP protobuf when `OTEL_EXPORTER_OTLP_ENDPOINT` (base URL) or
`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` (full URL) is set. Railway supplies the
endpoint when service tracing is enabled. Keep the protocol at `http/protobuf`.
Set `OTEL_SDK_DISABLED=true` to disable tracing. The default service name is
`trackt-newsroom` unless `OTEL_SERVICE_NAME` is set. Export failures are logged
and do not change publication or cron success. The agent flushes before exit
and after each iteration in loop mode.

By default, spans exclude prompts, source text and completions. Set
`NEWSROOM_TRACE_CONTENT=true` only with a trusted collector. Expand **Tags** on
a `chat <model>` span in Jaeger to inspect `newsroom.content.system`, `input`
(including extracted sources), `output` (before validation), `checks` and
`retry_instructions` under the same prefix. Schema repairs have separate
`newsroom.content.repair.input` and `.output` tags. Editorial retries have their
own chat spans. These tags are excluded from span summary logs. Limit access
and retention for traces, editorial logs and optional JSONL recordings.

For a local trace viewer, run the following from the repository root, then
run the agent against your **development** catalog with the settings below.

```sh
docker compose -f docker-compose.dev.yml up -d jaeger
export OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318
export NEWSROOM_TRACE_CONTENT=true
```

Open [Jaeger](http://localhost:16686), select `trackt-newsroom` and search for
`newsroom.run`. This optional collector listens on loopback and stores traces
in memory until the container stops.

## Running it locally

```sh
cp apps/newsroom/.env.example .env            # fill CATALOG_ADMIN_TOKEN and OPENCODE_API_KEY
pnpm --filter @trackt/newsroom sources:seed   # once: registers the starting sources
NEWSROOM_DRY_RUN=true pnpm --filter @trackt/newsroom exec tsx --env-file=../../.env src/index.ts
```

A dry run still ingests (so the ledger fills) but logs each article and work change instead of
making it, records no run, and leaves every entry `pending`. Without `NEWSROOM_INTERVAL_MINUTES` the process runs once and
exits, for cron or a scheduled job; with it, it loops. Set `NEWSROOM_RECORD_DIR` to keep a
JSONL trace of every model step (input, output, checks, tokens) — the corpus the prompt
optimizer will grade against (news plan, Phase 6).

All settings are in [`apps/newsroom/.env.example`](../apps/newsroom/.env.example).

## Sources

`sources:seed` registers these. Each needs no login or key, and none bars AI crawlers by name
in `robots.txt`.

| Source | Kinds | Feed |
| --- | --- | --- |
| Crunchyroll News | anime, manga | `cr-news-api-service.prd.crunchyrollsvc.com/v1/en-US/rss` — not linked from crunchyroll.com, so it may move |
| Steam | game | `ISteamNews/GetNewsForApp/v2`, developer announcements only, for each watched game |
| /Film | movie | `slashfilm.com/category/movie-news/feed/` — news only, no reviews |
| TVLine | series | `tvline.com/category/news/feed/` — news only, no recaps |

**Steam** is the one source that is not a feed: a source whose feed URL is
`https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/` is read per game. The watched games
come from `GET /v1/admin/news/steam-games`: every catalog game with a Steam app id and at least
`NEWSROOM_STEAM_MIN_RATING_COUNT` IGDB ratings, plus every game from `NEWSROOM_STEAM_FROM_YEAR`
on (about 370 games, so about 1,500 Steam calls a day at a 6-hour interval).

Add, disable or re-point a source through the admin API; no redeploy:

```sh
curl -H "Authorization: Bearer $CATALOG_ADMIN_TOKEN" -H 'content-type: application/json' \
  -d '{"name":"Example","feedUrl":"https://example.com/feed.xml","kinds":["anime"]}' \
  "$CATALOG_URL/v1/admin/news/sources"
curl -X PATCH -H "Authorization: Bearer $CATALOG_ADMIN_TOKEN" -H 'content-type: application/json' \
  -d '{"enabled":false}' "$CATALOG_URL/v1/admin/news/sources/<id>"
```

## Reviewing articles

Published articles can be corrected or pulled with the same `PATCH`
(`{"status":"rejected"}` takes one off the feed). With auto-publish off, drafts wait here:

```sh
curl -H "Authorization: Bearer $CATALOG_ADMIN_TOKEN" "$CATALOG_URL/v1/admin/news?status=draft"
curl -X PATCH -H "Authorization: Bearer $CATALOG_ADMIN_TOKEN" -H 'content-type: application/json' \
  -d '{"status":"published"}' "$CATALOG_URL/v1/admin/news/<id>"   # or "rejected"
```

A `PATCH` can also correct `title`, `dek`, `body`, `topic`, `kinds`, `sources` or `media`
before publishing.

## Prompts

Each model step has a fixed frame in code (output contract, house rules) and an instruction
in `apps/newsroom/prompts/<step>/<id>.json`. The bundle whose `models` glob matches `LLM_MODEL`
most specifically wins; `default.json` matches everything and must always exist. To tune for
one model family, add a bundle such as `prompts/write/mistral.json` with
`"models": ["mistral-5-nano*"]`.

## Guardrails (`src/checks.ts`)

Every draft must credit a source, carry a headline that is not a source's, stay within length
bounds, contain plain markdown with no links, images or HTML, name a media kind, and share no
run of 12 words with a source — except runs that are mostly names, titles and numbers, which
an article has to repeat. Outside quotation marks it must hold no note the model wrote to
itself ("treat the title in the headline as superseded"), no paragraph may run past 120 words,
and no outlet may be credited more than twice. The catalog independently refuses a draft with no source or a
copied headline.

## Not built yet

- Media **proposals**: a story about a work the catalog lacks (an unreleased film, a season
  not yet imported) is filed unlinked rather than creating the work, so its release date
  cannot be recorded either. The plan's TMDB/AniList resolution is still open.
- The MCP server (news plan, Phase 5) and offline prompt optimization (Phase 6).
