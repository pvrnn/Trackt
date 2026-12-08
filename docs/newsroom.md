# Newsroom

`apps/newsroom` reads the news sources registered in the central catalog, picks the stories
that matter, and files each as a **draft** article. A person reads the draft and publishes
it; nothing it writes reaches `/news` on its own ([ADR-0005](adr/0005-news-and-newsroom-agent.md)).
It is project-operated, like `apps/catalog`: self-hosted instances never run it.

## One run

| Step | File | Model | What it does |
| --- | --- | --- | --- |
| Ingest | `pipeline/ingest.ts` | — | Polls each enabled source (conditional GET for feeds; Steam at most every `NEWSROOM_STEAM_INTERVAL_HOURS`) and files new entries in the catalog's ledger. The ledger's primary key is the dedup. |
| Cluster | `pipeline/cluster.ts` | 1 call per 100 entries | From headlines and the first 500 characters only: groups entries reporting the same event, drops what is not news, rates each story's importance 1–5, and names the works it is about. |
| Extract | `pipeline/extract.ts` | — | The text to write from. Feed text of 500+ characters is used as is; a teaser means the article page is fetched (only URLs from a registered feed, only where `robots.txt` allows) and reduced to plain text with Readability. |
| Resolve | `pipeline/resolve.ts` | — | Links the story to catalog works by exact title or synonym match; works that share a title (a remake) need the year, or stay unlinked. Steam posts are linked to the game they were polled for. A work the catalog lacks stays unlinked. |
| Write | `pipeline/write.ts` | 1–2 calls per story | Writes the title, dek and body, then runs `checks.ts`. A draft that fails gets one retry with the failures listed; failing twice, nothing is filed. |
| File | `pipeline/publish.ts` | — | `POST /v1/admin/news` as a draft, with every source credited and the ledger entries marked used. The cover is the subject work's own catalog art, never a third-party image. |

Entries the run sets aside are filed `skipped` (not news, below the importance bar, too
old, no usable text, draft rejected). Stories that do not fit in `NEWSROOM_MAX_STORIES_PER_RUN`
stay `pending` for the next run, most important first.

## Running it

```sh
cp apps/newsroom/.env.example .env            # fill CATALOG_ADMIN_TOKEN and LLM_API_KEY
pnpm --filter @trackt/newsroom sources:seed   # once: registers the starting sources
NEWSROOM_DRY_RUN=true pnpm --filter @trackt/newsroom exec tsx --env-file=../../.env src/index.ts
```

A dry run still ingests (so the ledger fills) but logs each draft instead of filing it and
leaves every entry `pending`. Without `NEWSROOM_INTERVAL_MINUTES` the process runs once and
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

## Reviewing drafts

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
one model family, add a bundle such as `prompts/write/deepseek.json` with
`"models": ["deepseek*"]`.

## Guardrails (`src/checks.ts`)

Every draft must credit a source, carry a headline that is not a source's, stay within length
bounds, contain plain markdown with no links, images or HTML, name a media kind, and share no
run of 12 words with a source — except runs that are mostly names, titles and numbers, which
an article has to repeat. The catalog independently refuses a draft with no source or a
copied headline.

## Not built yet

- Media **proposals**: a story about a work the catalog lacks (an unreleased film) is filed
  unlinked rather than creating the work. The plan's TMDB/AniList resolution is still open.
- The MCP server (news plan, Phase 5) and offline prompt optimization (Phase 6).
- A Dockerfile and CI build job, as `apps/catalog` has.
