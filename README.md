![Trackt and Pip beneath a starry sky](docs/design/pip/Banner-original.png)

# Your stories, all in one place

**Trackt is an open-source, self-hostable home for everything you watch, read and play.**

[Roadmap](docs/ROADMAP.md) · [Contributing](CONTRIBUTING.md) · [Product spec](docs/PRD.md) · [Meet Pip](docs/design/pip/README.md) · [License](LICENSE)

## Why Trackt

Your favorite stories live across movies, series, anime, manga, webtoons and games. Trackt brings them together in one place, from the next episode on your list to the favorites you want to share with friends. Build a profile that feels like yours and bring history from other services into Trackt.

## Get started

### Self-host with Docker

```sh
cp .env.example .env
```

Set `AUTH_SECRET` to a unique secret, set `POSTGRES_PASSWORD`, and configure an email transport or explicitly disable email verification as described below. Set `APP_URL` to the URL users will visit. Then start the stack.

```sh
docker compose up -d
```

Open [localhost:3000](http://localhost:3000). The Compose stack runs the app, PostgreSQL and Redis, and applies migrations on boot.

To update the published image, run `docker compose pull` followed by `docker compose up -d`. A nightly PostgreSQL backup is available with `--profile backup`, and optional MinIO with `--profile minio`. TLS is not bundled. Use a reverse proxy such as [Caddy](https://caddyserver.com/) or a platform that terminates TLS.

Review [.env.example](.env.example) for catalog, import, Discord and other options. `CATALOG_URL` connects an instance to a catalog service. Some imports require credentials or a browser, so they may not be available on a fresh instance.

<details>
<summary>Self-hosting configuration</summary>

### Email

New accounts confirm their address before they can sign in: one email carries a 6-digit code and a link that submits it. Configure one transport:

- **Resend** (`RESEND_API_KEY`): plain HTTPS. Use this on Railway, which blocks outbound SMTP below the Pro plan. Optionally, `RESEND_VERIFY_TEMPLATE_EN` and `RESEND_VERIFY_TEMPLATE_FR` name published Resend templates (id or alias) to send instead of the built-in HTML. Each receives the variables `CODE` and `VERIFY_URL`. A locale without one keeps the built-in mail.
- **SMTP** (`SMTP_URL`, e.g. `smtps://user:pass@smtp.example.com:465`), used when no Resend key is set.

Set `MAIL_FROM` to a sender your provider accepts. An instance that cannot send mail can set `AUTH_EMAIL_VERIFICATION=off`. Without a transport or that switch, production refuses to boot. Verification is off by default in development. Set `AUTH_EMAIL_VERIFICATION=on` to try it, and with no transport the code and link go to the API log.

Sign-up refuses disposable inboxes and on-demand relay aliases (Firefox Relay, DuckDuckGo, Apple Hide My Email, SimpleLogin, addy.io, Proton Pass). The list is [disposable-email-domains](https://github.com/disposable-email-domains/disposable-email-domains), through `disposable-email-domains-js`, plus the relay domains in `packages/shared/src/disposable-email.ts`. Accounts that already exist are unaffected.

### Bot protection

Optional: [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/) on sign-up, web and mobile. Your site does not have to be behind Cloudflare. Create a widget in Managed mode for `APP_URL`'s hostname, then set `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` (both or neither). Sign-in is not affected. With the keys set, sign-up needs Cloudflare to be reachable, and a mobile app built before this existed cannot create accounts on the instance.

</details>

### Run locally

Requirements: Node 22+, pnpm 12 (`corepack enable` — the exact version is pinned in `package.json`'s `packageManager`), Docker.

```sh
pnpm install
docker compose -f docker-compose.dev.yml up -d   # Postgres 16 (:5432), Redis, catalog Postgres (:5433)
pnpm build                                        # build workspace packages
pnpm db:migrate                                   # apply instance schema
pnpm db:seed                                      # fixture catalog so search has data
pnpm dev                                          # web :3000, api :3001, catalog :3002, worker — hot reload
```

Development defaults are defined in `packages/shared/src/env.ts`, so a `.env` file is normally unnecessary. The web dev server proxies `/api`, `/uploads`, and health endpoints to the API. The catalog has its own database and seed process, described in [CONTRIBUTING.md](CONTRIBUTING.md).

## Explore Trackt

| Your media                                                                                                                                         | Your space                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Keep your place**<br>Track titles, episodes and chapters, set statuses, rate what you've finished and organize lists.                            | **Make it yours**<br>Build a bento profile with your favorites, activity, stats, trophies, friends and images. |
| **Bring your history**<br>Import from MyAnimeList, AniList, Letterboxd, Trakt, Steam, TV Time, Netflix and Jellyfin, and review uncertain matches. | **Find your next story**<br>Search the catalog, explore recommendations and news, and connect with friends.    |
| **Go where you go**<br>Use Trackt on the web or with the mobile app.                                                                               | **Watch together**<br>Connect Discord for linked profiles and watch parties.                                   |

Import availability and some features depend on instance configuration and connected services.

## Stack

- **Web** — TypeScript, React, TanStack Start and Tailwind CSS
- **Mobile** — React Native and Expo
- **Backend** — Fastify, PostgreSQL, Drizzle ORM, Redis and BullMQ
- **Workspace** — pnpm and Turborepo

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for development setup, testing and migration guidance, and see the [roadmap](docs/ROADMAP.md) for project status.

<details>
<summary>Development commands and Discord setup</summary>

| Command                                              | What it does                                           |
| ---------------------------------------------------- | ------------------------------------------------------ |
| `pnpm dev`                                           | run everything in watch mode (Turborepo)               |
| `pnpm build`                                         | build all apps and packages                            |
| `pnpm test`                                          | run vitest suites                                      |
| `pnpm lint` / `pnpm typecheck` / `pnpm format:check` | check lint, types and formatting                       |
| `pnpm db:generate`                                   | generate a migration from schema changes (drizzle-kit) |
| `pnpm db:migrate`                                    | apply migrations to `DATABASE_URL`                     |
| `pnpm db:seed`                                       | insert the dev fixture catalog (idempotent)            |

### Discord bot in development

With the API and web app running, set `DISCORD_APPLICATION_ID` and `DISCORD_BOT_TOKEN` in the ignored `apps/discord/.env`. Use the bot token from the Discord Developer Portal. Keep the OAuth client secret in the API configuration. Leave `DISCORD_GUILD_ID` unset for global commands. For a test server only, set it to the server ID before registration.

```sh
pnpm --filter @trackt/discord register-commands
pnpm --filter @trackt/discord dev
```

Invite the app with the `bot` and `applications.commands` scopes. Watch parties use View Channels, Send Messages, Embed Links, Read Message History and Manage Channels for temporary voice rooms. The default `APP_URL` points to localhost, so members on other devices need a reachable instance URL for the web links.

Run `/connect` privately through the bot's ephemeral reply. Select a title with `/watchparty create`. In the private preview, pick an episode for a series or anime, then choose a start time. **Custom** accepts a delay or server-local date and time, plus an optional runtime in minutes. Choose **Post watch party**, then press **Start** when playback begins. The host is enrolled automatically. Other viewers choose **Join**. Trackt checks who is in the party voice room when the timer expires, the host advances, or the host confirms completion. Only enrolled, linked viewers present then receive a check-in. **Stop without marking** ends the party without adding a check-in.

</details>

## Repository layout

```
apps/
  web/        TanStack Start PWA (SSR for public pages, installable on mobile)
  api/        Fastify API for authentication, tracking and social features
  worker/     BullMQ background jobs: imports and global trophy updates every six hours
  mobile/     Expo and React Native mobile app
  discord/    Optional Discord bot (discord.js): news feeds, linked profiles, watch parties; starts only with DISCORD_BOT_TOKEN
  catalog/    Central slim catalog service, and the News surface (project-operated, not self-hosted)
  newsroom/   News agent: reads registered feeds and Steam, files article drafts for review (project-operated)
packages/
  shared/     Zod schemas, shared types, env validation — single source of truth
  client/     The API data layer every client shares: fetch + Zod + React Query, no UI
  db/         Drizzle ORM schema + migrations (PostgreSQL 16)
  imports/    Import adapters, matching and import pipeline
  providers/  Parked: metadata providers (future per-instance enrichment)
  llm/        Provider-agnostic LLM port (OpenAI-compatible adapter, newsroom's model layer)
```

### Architecture notes

- **Central slim catalog** ([ADR-0001](docs/adr/0001-central-slim-catalog.md)): a project-operated service holds the shared catalog of redistributable facts (titles, synonyms, years, genres, counts, external IDs), keyed by deterministic canonical media IDs (UUIDv5) that every instance derives identically with zero coordination.
- **Federated search, no mirror** ([ADR-0002](docs/adr/0002-federated-catalog-search.md)): an instance queries its local Postgres _and_ the central catalog live, in parallel, merges by canonical id, and writes central-only hits into local `media` on first sight. Every central call is timeout-bounded and degrades rather than failing — an unreachable catalog costs you central results, never a 500.
- **One media row is one trackable unit** ([ADR-0003](docs/adr/0003-per-season-media.md)): a `series`/`anime` row is a single **season** with its own canonical ID and one `part_count`; there is no parent show row. [ADR-0004](docs/adr/0004-typed-media-relations.md) adds the typed `sequel`/`adaptation`/`spinoff`/`related` edges that reconnect them, stored one direction only with the inverse rendered as a derived label.
- **News** ([ADR-0005](docs/adr/0005-news-and-newsroom-agent.md)): articles live only in the central catalog and are published by the project operator through a human-gated admin path; instances read `/news` live and degrade to an empty feed if the catalog is unreachable. Nothing is mirrored, and self-hosters run no news infrastructure.
- **Shard-friendly schema** (PRD §5): UUIDs everywhere, `user_id` on every user-owned table, no cross-user joins in hot paths. Scaling ladder: partitioning → read replicas → Citus, without an app rewrite.
- **Monolith image**: one container runs API (public port), web SSR, and worker; the API proxies non-API routes to the SSR server. Separate processes remain the advanced path.
- **Config via env vars only**, Zod-validated at startup with actionable errors.

## Metadata attribution

Catalog entries reference external IDs from [TMDB](https://www.themoviedb.org/), [AniList](https://anilist.co/), [TVmaze](https://www.tvmaze.com/), and [IGDB](https://www.igdb.com/). Optional per-instance enrichment may use the TMDB API with the instance's own key; this product uses the TMDB API but is not endorsed or certified by TMDB.

## License

[GPL-3.0-only](LICENSE), with one [additional permission](LICENSE.exceptions) under GPLv3 §7: the mobile client's binary may be distributed through app stores whose terms would otherwise conflict with §§4–6. Everything else is unchanged — the source, including the mobile client's, stays GPL-3.0-only.
