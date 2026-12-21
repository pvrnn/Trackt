# Trackt

Open-source, self-hostable tracker for **movies, series, anime, manga, webtoons, and video games** — community-owned, so it can never be taken away from its users.

> TV Time shut down and deleted everyone's history. Trackt exists so that never happens again: **full export at any time, a public API from day one, and self-hosting in one command.**

See the full product spec in [docs/PRD.md](docs/PRD.md) and the current status in [docs/ROADMAP.md](docs/ROADMAP.md).

## Founding principles

1. **Data portability is sacred** — open export formats, public REST API ([OpenAPI docs](http://localhost:3000/docs) on every instance).
2. **Self-hostable in one command** — `docker compose up`.
3. **Open source** so hosted forks contribute back.
4. **Community catalog** — users can add what the big databases don't have (webtoons especially).

## Quick start (self-hosting)

```sh
cp .env.example .env        # set AUTH_SECRET (openssl rand -base64 32) and a mail transport (below)
docker compose up -d
open http://localhost:3000
```

Migrations run automatically on boot; upgrading is `docker compose pull && docker compose up -d`. A nightly `pg_dump` sidecar is included (`--profile backup`), and optional MinIO for S3-compatible cover storage (`--profile minio`). TLS is not bundled — put [Caddy](https://caddyserver.com/) in front, or deploy on a platform that terminates TLS for you.

### Email

New accounts confirm their address before they can sign in: one email carries a 6-digit code and a link that submits it. Configure one transport:

- **Resend** (`RESEND_API_KEY`): plain HTTPS. Use this on Railway, which blocks outbound SMTP below the Pro plan. Optionally, `RESEND_VERIFY_TEMPLATE_EN` and `RESEND_VERIFY_TEMPLATE_FR` name published Resend templates (id or alias) to send instead of the built-in HTML. Each receives the variables `CODE` and `VERIFY_URL`. A locale without one keeps the built-in mail.
- **SMTP** (`SMTP_URL`, e.g. `smtps://user:pass@smtp.example.com:465`), used when no Resend key is set.

Set `MAIL_FROM` to a sender your provider accepts. An instance that cannot send mail can set `AUTH_EMAIL_VERIFICATION=off`. Without a transport or that switch, production refuses to boot. Verification is off by default in development. Set `AUTH_EMAIL_VERIFICATION=on` to try it, and with no transport the code and link go to the API log.

Sign-up refuses disposable inboxes and on-demand relay aliases (Firefox Relay, DuckDuckGo, Apple Hide My Email, SimpleLogin, addy.io, Proton Pass). The list is [disposable-email-domains](https://github.com/disposable-email-domains/disposable-email-domains), through `disposable-email-domains-js`, plus the relay domains in `packages/shared/src/disposable-email.ts`. Accounts that already exist are unaffected.

### Bot protection

Optional: [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/) on sign-up, web and mobile. Your site does not have to be behind Cloudflare. Create a widget in Managed mode for `APP_URL`'s hostname, then set `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` (both or neither). Sign-in is not affected. With the keys set, sign-up needs Cloudflare to be reachable, and a mobile app built before this existed cannot create accounts on the instance.

## Development

Requirements: Node 22+, pnpm 12 (`corepack enable` — the exact version is pinned in `package.json`'s `packageManager`), Docker.

```sh
pnpm install
docker compose -f docker-compose.dev.yml up -d   # Postgres 16 (:5432), Redis, catalog Postgres (:5433)
pnpm db:migrate                                   # apply schema (after pnpm build once)
pnpm db:seed                                      # fixture catalog so search has data
pnpm dev                                          # web :3000, api :3001, catalog :3002, worker — hot reload
```

No `.env` needed in development — every variable has a dev default (see `packages/shared/src/env.ts`). The web dev server proxies `/api`, `/docs`, and health endpoints to the API.

| Command                                        | What it does                                           |
| ---------------------------------------------- | ------------------------------------------------------ |
| `pnpm dev`                                     | run everything in watch mode (Turborepo)               |
| `pnpm build`                                   | build all apps and packages                            |
| `pnpm test`                                    | run vitest suites                                      |
| `pnpm lint` / `pnpm typecheck` / `pnpm format` | the usual suspects                                     |
| `pnpm db:generate`                             | generate a migration from schema changes (drizzle-kit) |
| `pnpm db:migrate`                              | apply migrations to `DATABASE_URL`                     |
| `pnpm db:seed`                                 | insert the dev fixture catalog (idempotent)            |

### Discord bot in development

With the API and web app running, set `DISCORD_APPLICATION_ID` and `DISCORD_BOT_TOKEN` in the ignored `apps/discord/.env`. Use the bot token from the Discord Developer Portal. Keep the OAuth client secret in the API configuration. Leave `DISCORD_GUILD_ID` unset for global commands. For a test server only, set it to the server ID before registration.

```sh
pnpm --filter @trackt/discord register-commands
pnpm --filter @trackt/discord dev
```

Invite the app with the `bot` and `applications.commands` scopes. Watch parties use View Channels, Send Messages, Embed Links, Read Message History and Manage Channels for temporary voice rooms. The default `APP_URL` points to localhost, so members on other devices need a reachable instance URL for the web links.

Run `/connect` privately through the bot's ephemeral reply. Use `/watchparty create`, select a title, enter `now` or a scheduled time, and press **Start** when playback begins. Supply a duration in minutes if the catalog lacks one. The host is enrolled automatically. Other viewers choose **Join**. Trackt checks who is in the party voice room when the timer expires, the host advances, or the host confirms completion. Only enrolled, linked viewers present then receive a check-in. **Stop without marking** ends the party without adding a check-in.

## Repository layout

```
apps/
  web/        TanStack Start PWA (SSR for public pages, installable on mobile)
  api/        Fastify public REST API — OpenAPI generated from Zod schemas at /docs
  worker/     BullMQ background jobs: importers, notifications (none built yet)
  discord/    Optional Discord bot (discord.js): news feeds, linked profiles, watch parties; starts only with DISCORD_BOT_TOKEN
  catalog/    Central slim catalog service, and the News surface (project-operated, not self-hosted)
  newsroom/   News agent: reads registered feeds and Steam, files article drafts for review (project-operated)
packages/
  shared/     Zod schemas, shared types, env validation — single source of truth
  client/     The API data layer every client shares: fetch + Zod + React Query, no UI
  db/         Drizzle ORM schema + migrations (PostgreSQL 16)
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
