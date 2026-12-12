# syntax=docker/dockerfile:1
# Trackt newsroom image: apps/newsroom, the project-operated news agent
# (ADR-0005). Project-operated like the catalog, and not part of the
# self-hosted image. One run per container: it reads the feeds, writes and
# publishes through the catalog's admin API, records the run, and exits — the
# schedule is the platform's (a Railway cron, docs/newsroom.md).

FROM node:22-alpine AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /app

FROM base AS manifests
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc turbo.json tsconfig.base.json ./
# Every workspace manifest, including the ones this image does not build:
# pnpm's --frozen-lockfile compares the lockfile's importers against the
# workspace, so a missing manifest is an out-of-date lockfile.
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
COPY apps/worker/package.json ./apps/worker/
COPY apps/discord/package.json ./apps/discord/
COPY apps/mobile/package.json ./apps/mobile/
COPY apps/catalog/package.json ./apps/catalog/
COPY apps/newsroom/package.json ./apps/newsroom/
COPY packages/shared/package.json ./packages/shared/
COPY packages/db/package.json ./packages/db/
COPY packages/client/package.json ./packages/client/
COPY packages/imports/package.json ./packages/imports/
COPY packages/llm/package.json ./packages/llm/
COPY packages/providers/package.json ./packages/providers/

# Railway requires a cache mount's id to start with `s/<service id>-`, so the
# newsroom service's id is baked in, as in apps/catalog/Dockerfile.
# CI=true: pnpm refuses to modify node_modules without a TTY otherwise.
FROM manifests AS deps
RUN --mount=type=cache,id=s/74b0934e-4fc5-4e4c-982b-74e774722934-/pnpm/store,target=/pnpm/store \
  CI=true pnpm install --store-dir /pnpm/store --prod --frozen-lockfile \
    --filter=trackt --filter='@trackt/newsroom...'

FROM manifests AS build
RUN --mount=type=cache,id=s/74b0934e-4fc5-4e4c-982b-74e774722934-/pnpm/store,target=/pnpm/store \
  pnpm install --store-dir /pnpm/store --frozen-lockfile \
    --filter=trackt --filter='@trackt/newsroom...'
COPY .gitignore ./
COPY apps/newsroom ./apps/newsroom
COPY packages/shared ./packages/shared
COPY packages/llm ./packages/llm
RUN --mount=type=cache,id=s/74b0934e-4fc5-4e4c-982b-74e774722934-/app/.turbo,target=/app/.turbo \
  pnpm exec turbo run build --filter=@trackt/newsroom...

# The prompt bundles ship beside dist/: src/prompts.ts resolves them from the
# compiled file's own location.
FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/packages/shared/package.json ./packages/shared/
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=deps /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=build /app/packages/llm/package.json ./packages/llm/
COPY --from=build /app/packages/llm/dist ./packages/llm/dist
COPY --from=deps /app/packages/llm/node_modules ./packages/llm/node_modules
COPY --from=build /app/apps/newsroom/package.json ./apps/newsroom/
COPY --from=build /app/apps/newsroom/dist ./apps/newsroom/dist
COPY --from=build /app/apps/newsroom/prompts ./apps/newsroom/prompts
COPY --from=deps /app/apps/newsroom/node_modules ./apps/newsroom/node_modules
USER node
CMD ["node", "apps/newsroom/dist/index.js"]
