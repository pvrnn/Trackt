import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  ApiErrorSchema,
  MediaKindSchema,
  MEDIA_KINDS,
  openCodeDeepSeek,
  PicksSchema,
  PicksChatSchema,
  PicksAnswerSchema,
  SearchQuerySchema,
  type MediaKind,
  type RecommendationFeatures,
  type RelatedWork,
  type SearchResult,
} from '@trackt/shared';
import type { Db } from '@trackt/db';
import { createPicksCache, presentPicks, type PicksPool } from '../../lib/picks-cache.js';
import { loadPreferredKinds } from '../../lib/me.js';
import { reservePipQuestion } from '../../lib/pip-quota.js';
import { getSessionUser } from '../../lib/session.js';
import { history, tastes, rankedShelf } from '../../lib/picks.js';
import { eligibleSuggestions } from '../../lib/prerequisites.js';
import { searchFederated } from '../../lib/federated-search.js';

const errors = { 401: ApiErrorSchema, 503: ApiErrorSchema };
const suggestions = z.object({
  titles: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(200),
        kind: MediaKindSchema,
        year: z.number().int().min(1800).max(2200).optional(),
        reason: z.string().max(300),
      }),
    )
    .max(6),
});
async function ask(key: string, messages: string[], kinds: readonly MediaKind[]) {
  const response = await fetch(`${openCodeDeepSeek.baseUrl}/chat/completions`, {
    method: 'POST',
    signal: AbortSignal.timeout(45000),
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: openCodeDeepSeek.model,
      ...openCodeDeepSeek.extraBody,
      response_format: { type: openCodeDeepSeek.jsonMode },
      max_tokens: 4096,
      messages: [
        {
          role: 'system',
          content: `Recommend up to 6 real works matching the successive requests, latest refinement wins. Only these kinds: ${kinds.join(', ')}. Return JSON {"titles":[{"title":"canonical English title","kind":"...","year":2000,"reason":"one short sentence in the user's language"}]}. Omit year if unsure. No spoilers. For unrelated requests return {"titles":[]}.`,
        },
        { role: 'user', content: messages.join('\n') },
      ],
    }),
  });
  if (!response.ok) throw new Error('OpenCode unavailable');
  const content = z.union([
    z.string(),
    z.array(z.object({ type: z.string(), text: z.string().optional() })).transform((parts) =>
      parts
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join(''),
    ),
  ]);
  const envelope = z
    .object({ choices: z.array(z.object({ message: z.object({ content }) })).min(1) })
    .parse(await response.json());
  return suggestions.parse(JSON.parse(envelope.choices[0]!.message.content)).titles;
}

export const picksRoutes: FastifyPluginAsyncZod<{
  onCatalogChange: () => void;
  neighbours: (
    db: Db,
    row: Awaited<ReturnType<typeof history>>[number],
    features: Map<string, RecommendationFeatures>,
  ) => Promise<{ relations: RelatedWork[]; recommended: SearchResult[] }>;
  popular: (db: Db, kind: MediaKind, genre?: string) => Promise<string[]>;
}> = async (app, { popular, neighbours, onCatalogChange }) => {
  const generate = async (userId: string, preferredKinds: MediaKind[] | null) => {
    const { db, env } = app.deps;
    if (!db) throw new Error('database unavailable');
    let cacheable = true;
    const graph: PicksPool['graph'] = {};
    const rows = await history(db, userId);
    const completed = new Set(
      rows.filter((row) => row.status === 'completed').map((row) => row.id),
    );
    const features = new Map<string, RecommendationFeatures>();
    // Bound catalog fan-out independently of the size of an imported library.
    const sources = rows
      .filter(
        (row) =>
          (!preferredKinds || preferredKinds.includes(row.kind)) &&
          row.status !== 'dropped' &&
          (row.score === null || row.score >= 7) &&
          (row.status === 'completed' || row.favorite || (row.score ?? 0) >= 7),
      )
      .slice(0, 3);
    const boosts = new Map<string, number>();
    const sequels = new Set<string>();
    const boost = (id: string, weight: number) =>
      boosts.set(id, Math.max(boosts.get(id) ?? 0, weight));
    const initial = tastes(rows, undefined, preferredKinds);
    const [groups, batches] = await Promise.all([
      Promise.all(sources.map((source) => neighbours(db, source, features))),
      Promise.all(initial.map((profile) => popular(db, profile.kind, profile.preferred[0]))),
    ]);
    const profiles = features.size ? tastes(rows, features, preferredKinds) : initial;
    groups.forEach(({ relations, recommended }, index) => {
      const source = sources[index]!;
      recommended.forEach((item, i) => boost(item.id, 6 / (1 + i)));
      for (const item of relations) {
        if (item.relation === 'sequel') {
          if (source.status !== 'completed') continue;
          sequels.add(item.id);
          boost(item.id, 12);
        } else if (item.relation === 'adaptation' || item.relation === 'source') boost(item.id, 8);
        else boost(item.id, 4);
      }
    });
    const shelves = await Promise.all(
      profiles.map(async (profile, index) => {
        const { kind } = profile;
        const ids = batches[index]!;
        const ranked = await rankedShelf(
          db,
          profile,
          ids,
          rows.filter((r) => r.kind === kind),
          boosts,
          sequels,
          features,
        );
        const seen = new Set<string>();
        const eligible = await eligibleSuggestions(db, env, ranked, completed, graph, () => {
          cacheable = false;
        });
        const unique = eligible.filter((item) => {
          if (seen.has(item.title)) return false;
          seen.add(item.title);
          return true;
        });
        const cards = (items: typeof unique) =>
          items.map(({ id, slug, title, kind, year, coverUrl, seasonNumber, status }) => ({
            id,
            slug,
            title,
            kind,
            year,
            coverUrl,
            seasonNumber,
            status,
            description: null,
          }));
        const main = { kind, genre: null, items: cards(unique.slice(0, 50)) };
        const used = new Set<string>();
        const categories = profile.preferred.slice(0, 2).map((genre) => {
          const items = unique
            .slice(10)
            .filter((item) => item.genres.includes(genre) && !used.has(item.id))
            .slice(0, 10);
          items.forEach((item) => used.add(item.id));
          return { kind, genre, items: cards(items) };
        });
        return [main, ...categories];
      }),
    );
    const rankedShelves = shelves.flat().filter((s) => s.items.length);
    const required: PicksPool['graph'] = {};
    const pending = rankedShelves.flatMap((s) => s.items.map((item) => item.id));
    while (pending.length) {
      const id = pending.pop()!;
      const parents = graph[id];
      if (!parents?.length || required[id]) continue;
      required[id] = parents;
      pending.push(...parents);
    }
    return { shelves: rankedShelves, graph: required, cacheable };
  };
  const getPicks = createPicksCache(app, generate, onCatalogChange);

  app.get(
    '/me/picks',
    { schema: { response: { 200: PicksSchema, ...errors } } },
    async (request, reply) => {
      const { db, env } = app.deps;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });
      reply.header('cache-control', 'private, no-store');
      const pool = await getPicks(user.id);
      return presentPicks(pool, !!env.OPENCODE_API_KEY);
    },
  );

  app.post(
    '/me/picks/chat',
    {
      config: { rateLimit: { max: 6, timeWindow: '1 minute' } },
      schema: {
        body: PicksChatSchema,
        response: { 200: PicksAnswerSchema, 429: ApiErrorSchema, ...errors },
      },
    },
    async (request, reply) => {
      const { db, env } = app.deps;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });
      if (!env.OPENCODE_API_KEY) return reply.status(503).send({ error: 'chat disabled' });
      const [rows, preferredKinds] = await Promise.all([
        history(db, user.id),
        loadPreferredKinds(db, user.id),
      ]);
      const active = preferredKinds ?? tastes(rows).map((p) => p.kind);
      const kinds: readonly MediaKind[] = active.length ? active : MEDIA_KINDS;
      const quota =
        env.NODE_ENV === 'production' ? await reservePipQuestion(db, user.id, new Date()) : null;
      if (quota && !quota.allowed) {
        return reply
          .header('Retry-After', quota.retryAfter)
          .status(429)
          .send({ error: 'pip_monthly_limit' });
      }
      const titles = await ask(env.OPENCODE_API_KEY, request.body.messages, kinds).catch(
        () => null,
      );
      if (!titles) {
        await quota?.refund();
        return reply.status(503).send({ error: 'chat unavailable' });
      }
      const matches = await Promise.all(
        titles
          .filter((t) => kinds.includes(t.kind))
          .map(async ({ title, kind, year, reason }) => {
            const result = await searchFederated(
              db,
              env.CATALOG_URL,
              SearchQuerySchema.parse({ q: title, kind, year, limit: 4 }),
              user,
              { timeoutMs: env.CATALOG_SEARCH_TIMEOUT_MS, logger: app.log },
            );
            const item = result.results.find(
              (i) =>
                i.kind === kind &&
                i.title.toLowerCase() === title.toLowerCase() &&
                (i.seasonNumber ?? 1) <= 1,
            );
            if (
              !item ||
              rows.some((r) => r.id === item.id || (r.kind === kind && r.title === item.title))
            )
              return [];
            return [{ ...item, reason }];
          }),
      );
      const unique = [...new Map(matches.flat().map((i) => [i.id, i])).values()];
      const completed = new Set(
        rows.filter((row) => row.status === 'completed').map((row) => row.id),
      );
      return eligibleSuggestions(db, env, unique, completed);
    },
  );
};
