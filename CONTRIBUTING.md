# Contributing to Trackt

Thanks for helping build a tracker that can't be taken away from its users.

## Getting productive in 5 minutes

```sh
corepack enable                                   # provides pnpm
pnpm install
docker compose -f docker-compose.dev.yml up -d    # Postgres (:5432), Redis, catalog Postgres (:5433)
pnpm build                                        # first build (generates route tree, compiles packages)
pnpm db:migrate                                   # apply the schema
pnpm db:seed                                      # fixture catalog so search has data
pnpm dev                                          # web :3000 · api :3001 · catalog :3002 · worker, all hot-reloading
```

No `.env` is required in development — defaults are baked into `packages/shared/src/env.ts`.

If your dev database predates the central-catalog pivot ([ADR-0001](docs/adr/0001-central-slim-catalog.md)), reset it once: `docker compose -f docker-compose.dev.yml down -v && docker compose -f docker-compose.dev.yml up -d && pnpm db:migrate && pnpm db:seed`.

### The central catalog's own database

`pnpm db:seed` above is the _instance_ fixture. The catalog service has its own
Postgres (`:5433`) and its own seed path, which loads the scraper outputs in
`apps/catalog/seed/` (gitignored — they carry provider data):

```sh
pnpm --filter @trackt/catalog db:seed:all              # every seed, in dependency order
pnpm --filter @trackt/catalog db:seed -- <file.json>   # one seed (absolute path)
pnpm --filter @trackt/catalog db:clear -- --yes        # empty media + edges, then reseed
```

`db:seed:all` is idempotent (upserts), so it is also the way to refresh a
catalog after re-scraping. `db:clear` deletes published rows and requires
`--yes`; it leaves news, feedback and the `catalog_seq` cursor alone.

### Similar works

The catalog seed CLIs refresh the recommendations after the last input file.
For an existing deployment, after an HTTP publication batch or when changing
ranking weights, run the following against the catalog's `DATABASE_URL`.
It can also run as a separate scheduled job (`node dist/recommendations-cli.js`
in the built catalog). Run it away from the single-writer publish path.

```sh
pnpm --filter @trackt/catalog db:recommendations
```

The job reads one consistent snapshot, computes normalized popularity and
quality and publishes the ordered top six as `catalog_media.metadata.similarIds`.
It preserves provider `metadata.recommendations` and stores up to 50 ranked
candidates per source in `catalog_media_recommendation` in the same transaction.
Only changes to the six IDs cause media writes and advance the sync cursor.
The first two eligible hybrid suggestions stay in place. The first four
slots keep the original format. Slots five and six can go to a qualifying
alternate format that scores at least 35 points and matches or beats the
next same-format result. Movies and series need a common named universe,
genre and theme. Anime and manga need matching mood and sufficient theme
and genre overlap. Games and webtoons stay within their format.
A failed run leaves the previous rankings intact. Increment
`RECOMMENDATION_VERSION` when changing the algorithm. The API reads
`/v1/catalog/recommendations?mode=similar` for details and keeps `mode=hybrid`
for personalized shelves. A new or edited source uses the live ranking until
refreshed. Changed targets, deleted rows and newly related works are excluded
at catalog read time. Instances still filter local relations and prerequisites
for each viewer before limiting to six. No model or vector index is involved.

Audience comes from provider popularity or rating count. Within each medium,
popularity is the fraction of the other positive audiences strictly below the
title's audience (SQL `percent_rank()`). Ties share a rank. Missing counts
score zero. Catalog ranks use the full eligible medium and personalized
shelves use their local candidates.

Recommendation quality uses `ratingMean` (AniList's unweighted mean when
available) or the provider's 0–100 rating for sources without that field.
Within each medium, the prior is the mean across eligible rated titles and
its weight is the lower quartile of their positive vote counts. The adjusted
rating is `(votes * rating + priorVotes * prior) / (votes + priorVotes)`.
The stored quality combines 60% adjusted rating and 40% within-kind midrank
of that adjusted rating, both on a 0–1 scale. Missing ratings and zero votes
use the prior and a neutral rank. Title search keeps the provider rating
under ADR-0010. The similar-work ranking uses approach A with two retained
eligible titles. See the [benchmark](scripts/catalog-research/benchmark/README.md)
for vote backfill and comparison commands.

### Catalog embeddings

Only the central catalog needs [pgvector](https://github.com/pgvector/pgvector)
0.8+. For an existing development volume, run
`docker compose -f docker-compose.dev.yml up -d --build postgres-catalog`.
This keeps the PostgreSQL 16 Alpine data directory. Start the catalog or run
its seed command to apply its migrations before indexing.

Use [uv](https://docs.astral.sh/uv/) on the operator's machine. The first run
downloads the pinned [multilingual E5 small](https://huggingface.co/intfloat/multilingual-e5-small)
ONNX model and tokenizer to `~/.cache/trackt/multilingual-e5-small/` and checks
both digests. Inference runs on CPU. Keep the model and catalog data out of Git.
The commands use the development catalog on port 5433 by default. Override
`CATALOG_DATABASE_URL` for a different catalog, using a direct connection.

```sh
# Run after publishing the catalog, with no concurrent catalog edits.
uv run apps/catalog/embeddings.py
uv run apps/catalog/embeddings.py --neighbors
uv run apps/catalog/embeddings.py --query "un voyage dans le temps" --kind movie
```

The first pass reads live works, embeds the title, English metadata and
available synopsis (up to 256 tokens), and removes retired vectors. It commits
every 512 works and skips unchanged inputs on restart. Bump `VERSION` when
changing pooling or tokenization. A dimension change also needs migrations.
The neighbor pass considers the whole collection again, one kind at a time,
so new works can enter old lists. It stores up to 50 same-kind cosine matches
per work and excludes identical titles and numbered seasons above one from
targets. These are candidates. Viewer eligibility still belongs at read time.
The query command tests raw semantic search and does not invoke Pip.

To import vectors for works already present on a local instance, build and
migrate `@trackt/db` first. The instance command uses `DATABASE_URL` (development
default on port 5432). The ordered snapshot streams from catalog to instance.
This offline command sends no user history to the catalog.

```sh
uv run apps/catalog/embeddings.py --export | pnpm --filter @trackt/db db:embeddings --import
# After tracking changes, recompute profiles from local vectors only.
pnpm --filter @trackt/db db:embeddings
```

The instance stores 384-element PostgreSQL arrays. Each profile is a normalized
weighted sum using the existing taste weights, split by media kind and sign.
An empty group has no row. Reimport after a catalog refresh or after materializing
additional works. Both jobs are manual. The export includes a fourth tab-separated field with
hex-encoded JSON containing genres, theme and setting metadata, vote counts,
ratings, audience and precomputed similar titles. The importer keeps these in
`media_embedding.pick_features` so they do not overwrite local media detail.
Three-column snapshots still work with local metadata.

With `CATALOG_URL` configured, the personal shelves at `GET /api/v1/me/picks`
search the central `catalog_media` table. No local vector import is required.
Deploy the catalog routes before updating the API. Each format sends its
preferred genres and up to 20 provider work IDs to `POST /v1/catalog/picks`.
These references can reveal preferences. The request omits user identifiers,
ratings, completion statuses and the rest of the history. The catalog builds
clusters from its own embeddings, searches pgvector and merges candidates
from metadata, precomputed neighbors, popularity and Bayesian ratings.

The instance ranks these candidates, checks prerequisites and excludes known
or locally hidden works. Redis caches the reserve and dependency graph.
`POST /v1/catalog/picks/items` fetches missing records only for displayed cards
and the rotating preview. A catalog failure never substitutes an instance-only
candidate list. Standalone installations with no catalog URL use local records
and can optionally import vectors with the command above.

To exercise the real model against the
isolated seed test database, run
`TEST_CATALOG_EMBEDDINGS=1 pnpm --filter @trackt/catalog exec vitest run test/seed.integration.test.ts`.

## Running the mobile app

`pnpm dev` already starts Metro — `@trackt/mobile:dev` is `expo start`, so port 8081 is taken from the moment the stack is up and its output is in the turbo stream prefixed `@trackt/mobile:dev:`. Running `expo start` again in `apps/mobile` collides with it and, being non-interactive, exits with `Skipping dev server` rather than prompting for another port. There is only ever one Metro.

Open the app in [Expo Go](https://expo.dev/go) — a physical device on the same network can scan the QR. The app has no baked-in base URL (ADR-0008 §2), so the first screen is a server picker: give it the origin of a running `apps/api`, **including the scheme**, since `https://` is assumed for a bare host. `apps/api` binds `0.0.0.0` and trusts `exp://*` in development, so no server-side change is needed.

Expo Go runs the app, with one thing missing. `react-native-mmkv` (the offline
cache, phase 5) is a Nitro module — native code compiled into the client — and
Expo Go ships a fixed set that does not include it. `lib/persist.ts` detects
Expo Go and falls back to an in-memory cache, warning once so the degradation is
not silent: everything offline does within a session still works, but nothing is
restored on launch and a write still queued when the app is killed is lost.
Testing the cross-launch half of phase 5 needs a dev client (`eas build
--profile development`).

On an Android emulator the client has to reach both Metro and the API, which `adb reverse` handles without exposing anything on the network:

```sh
adb reverse tcp:8081 tcp:8081   # Metro
adb reverse tcp:3001 tcp:3001   # apps/api
adb shell am start -a android.intent.action.VIEW -d "exp://127.0.0.1:8081"
```

The instance address is then `http://localhost:3001` — not `10.0.2.2`, because the reverse makes the emulator's own loopback the right one. The forwards are lost when the emulator or the adb server restarts; re-running the two `reverse` commands is enough.

Three things bite on WSL2, where the emulator and the Android SDK live on the Windows side: call the Windows `adb.exe` (there is no adb in the distro, and the Windows adb server is the one the emulator is attached to), and expect a fresh AVD to have no Expo Go — sideload the SDK-matched APK from `https://api.expo.dev/v2/versions/latest` (`.data.sdkVersions["<sdk>"].androidClientUrl`) via `adb install`. `expo run:android` is not the way around this: it needs an Android SDK and JDK inside the distro. And `adb reverse` forwards to the _Windows_ loopback, which WSL2 relays back
in — a relay that goes stale when the listener behind it restarts, so restarting
Metro can leave `adb reverse` connecting to nothing and Expo Go reporting
"Failed to download remote update" while `curl localhost:8081` from the distro
still answers. Check it from the Windows side
(`/mnt/c/Windows/System32/curl.exe http://127.0.0.1:8081/status`); when that is
the failure, launch against the distro's own address instead —
`adb shell am start -a android.intent.action.VIEW -d "exp://$(hostname -I | awk '{print $1}'):8081"`.

## Running the Discord bot

`apps/discord` is a plain discord.js bot with no framework on top. Slash commands are the `Command` objects in `src/commands/`, registered by name in `src/commands/index.ts`; buttons and select menus route to a `ComponentHandler` by the first segment of their custom id (`feature:action:arg…`). Bot state lives in the instance database (`packages/db/src/schema/discord.ts`). The bot stays off until `DISCORD_BOT_TOKEN` is set.

1. Create an application at <https://discord.com/developers/applications>. Copy the bot token (**Bot → Reset Token**) and the **Application ID**.
2. Export `DISCORD_BOT_TOKEN`, `DISCORD_APPLICATION_ID`, and `DISCORD_GUILD_ID` (a test server's ID: guild commands update instantly, global ones can take up to an hour).
3. Register the commands: `pnpm --filter @trackt/discord register-commands`. Run it again whenever a command's definition changes.
4. Invite the bot with View Channels, Send Messages, Embed Links and Manage Channels (watch parties open a voice channel): `https://discord.com/oauth2/authorize?client_id=<APPLICATION_ID>&scope=bot+applications.commands&permissions=19472`. It also uses the Guild Voice States intent, which is not privileged, so nothing needs switching on in the developer portal.
5. `pnpm dev` (or `pnpm --filter @trackt/discord dev`) and try `/ping`.
6. `/newsfeed set` (needs Manage Server) picks a channel and the media types it gets. The bot polls the catalog's news feed every two minutes and posts what is new since the feed was created, so publish an article through the catalog admin API to see one arrive.
7. `/link` replies privately with a one-time link to `APP_URL/link/discord`; open it signed in to Trackt and confirm. `/profile` (or right-click a member → Apps → **Trackt profile**) then shows that account's public profile. In development `APP_URL` defaults to the API's port, so start the bot with `APP_URL=http://localhost:3000` for the link to land on the web app.
8. `/watchparty create` schedules a movie or a season's episode (`start` takes `now`, `in 45m`, `20:30` or `2026-10-02 20:30`, read in the zone `/watchparty timezone` sets; UTC until then). Members answer Join/Maybe/Decline; fifteen minutes before the start the bot opens a voice channel next to the announcement and pings them. The host (or anyone with Manage Events) presses Start, Pause, Next episode and End, and the announcement shows `elapsed / runtime` for whoever is not in voice. When an item finishes, linked members in the voice channel get it marked watched. The runtime comes from the catalog (ADR-0009); until it publishes one, pass `duration`, or the party waits for End. Try it quickly with `/watchparty create start:now duration:2`.
9. `/watchparty suggest type:movie start:21:00 count:10 blind:true` opens a lobby without choosing a title. Anyone with the invite URL can see the lobby roster and link status until voting starts. The host generates picks once everyone has joined. Voting on the web requires a linked participant account. Linked profiles contribute equally to the group score, and guests can vote and propose titles in Discord. Set `APP_URL` to a web origin reachable by participants for the shared `/party/:id` page. The host can replace automatic picks (manual proposals keep their votes), start a five-minute timer or finish voting directly. The highest point total wins, with group affinity breaking ties. **Create watch party** reuses the announcement and RSVPs, starting episodic picks at episode 1.

## Before you push

```sh
pnpm lint && pnpm typecheck && pnpm test && pnpm format:check
```

CI runs exactly these. `pnpm format` fixes formatting. The Postgres-backed search tests self-skip when the dev compose databases aren't running, so bring them up for full coverage.

Two gotchas worth knowing before you debug a red run:

- **A suite that needs the central catalog states its URL.** `loadEnv` applies the development fallback (`CATALOG_URL=http://localhost:3002`) under `NODE_ENV=development` only — in `test`, unset and empty both mean _no central catalog_. The suites that pass `CATALOG_URL: ''` are therefore local-only whatever the developer has running on 3002, and one that wants a catalog (the news poller, the federated-search cases) points at its own stub. Before this was true, a `pnpm dev` catalog leaked live rows into the test databases and turned green suites red.
- Migration `0003` creates an `immutable_array_to_string` SQL function outside drizzle's model — `drizzle-kit push`/`studio` won't know about it; always go through migrations.

## Making schema changes

There are **two independent schemas** — the instance database and the central catalog's own — and several changes (ADR-0003, ADR-0004, ADR-0005) had to touch both.

Instance database (`packages/db`):

1. Edit the Drizzle schema in `packages/db/src/schema/`.
2. `pnpm db:generate` — creates a SQL migration in `packages/db/migrations/`.
3. Review the generated SQL, commit it together with the schema change.
4. Migrations apply automatically on container boot (or `pnpm db:migrate` locally).

Central catalog (`apps/catalog`, project-operated — not part of a self-hosted deployment):

1. Edit `apps/catalog/src/db/schema.ts`.
2. `pnpm --filter @trackt/catalog db:generate` — writes to `apps/catalog/migrations/`. There is no root alias for this one.
3. Review and commit the SQL as above.
4. The service migrates itself on boot (`runCatalogMigrations`, `apps/catalog/src/db/index.ts`); there is no separate migrate command.

Schema rules (PRD §5): UUID primary keys, `user_id` on every user-owned table, indexes for every hot-path query, no cross-user joins. `db:push` is forbidden in both — always go through a reviewed migration.

## The catalog

Search is **federated**: an instance queries its own `media` table _and_ the project-operated central catalog (`apps/catalog`) live, in parallel, then materializes central-only hits into `media` on first sight — see [ADR-0001](docs/adr/0001-central-slim-catalog.md) for the central-catalog design and [ADR-0002](docs/adr/0002-federated-catalog-search.md) for the federation that replaced the old sync job. There is no full-catalog mirror and no background re-sync; relation targets ([ADR-0004](docs/adr/0004-typed-media-relations.md)) and news-linked works ([ADR-0005](docs/adr/0005-news-and-newsroom-agent.md)) materialize the same way.

Every central call must stay timeout-bounded and degrade instead of failing the request — that posture is the contract, not an implementation detail. Canonical media IDs are deterministic UUIDv5s (`packages/shared/src/canonical-id.ts`) and must be identical on every instance: never mint random IDs for provider-identified works. `packages/providers` is parked (future per-instance enrichment) — don't extend it for core features.

## Rolling a feature out

Feature flags are rollout controls, not authorization (ADR-0011). A registry entry
in `packages/shared/src/flags.ts` names the key and its shipped `default`; the
database row in `feature_flag` is an optional deviation, so an instance that
never touches one keeps exactly what the code says. Three commands cover almost
everything:

```sh
pnpm --filter @trackt/db db:flag:list                           # registry + live rules
pnpm --filter @trackt/db db:flag -- lists.custom=10             # 10% of signed-in users
pnpm --filter @trackt/db db:flag -- lists.custom=off            # kill it now
```

`on`/`off` are booleans and a number is a percentage of _signed-in_ users;
anonymous visitors are eligible only at 100%. Options: `--countries=FR,BE`
(ISO 3166-1 alpha-2) and `--from=` / `--until=` (ISO timestamps, the window is
end-exclusive). The same rules are writable over HTTP at `/v1/admin/flags`
(role `admin`, bootstrapped with `pnpm db:set-role`) and per user through
`PUT /v1/admin/flags/:key/overrides/:userId` — the tool for instances too small
for a meaningful percentage. `db:flag -- lists.custom --reset` drops the row and
returns to the compiled default.

The API evaluates every gate; clients only read booleans from `GET /v1/flags`
and fall back to the compiled default whenever it cannot answer. A closed gate
answers `404`. The rule could take up to 5 seconds to reach another API process,
and an env override wins over the row in both directions:

```sh
FEATURE_FLAGS="lists.custom=off"   # emergency knob; warns about unknown keys at boot
```

Country allowlists need a source. Set `FLAG_COUNTRY_HEADER` to the header your
own reverse proxy sets (`cf-ipcountry`, `x-vercel-ip-country`) or pin
`FLAG_COUNTRY`; with neither, every viewer reads as unknown and fails closed. A
flag is never a substitute for a role, visibility or friendship check. When a
feature is done, retire the flag in this order: flip the registry `default` to
the shipped state and deploy, drop the row (`DELETE /v1/admin/flags/:key`), then
delete the key and its branches in one PR.

## Tests

Tests live in each package's `test/` directory (mirroring `src/`), not alongside the source files. Name them `<subject>.test.ts` for unit tests or `<subject>.integration.test.ts` for tests that need the dev compose databases.

## Commit style

Small, focused commits with imperative subjects ("add chapter progress endpoint"). Reference issues where relevant.
