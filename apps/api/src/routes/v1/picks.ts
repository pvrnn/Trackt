import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  fetchCatalogPicks,
  ApiErrorSchema,
  MediaKindSchema,
  MEDIA_KINDS,
  openCodeDeepSeek,
  PicksSchema,
  PicksChatSchema,
  PicksAnswerSchema,
  SearchQuerySchema,
  type MediaKind,
} from '@trackt/shared';
import {
  rankCatalogPicks,
  hybridCandidates,
  pickInventory,
  pickShelves,
  pickSources,
} from '@trackt/db';
import { loadRelations } from '../../lib/relations.js';
import { materializePicks } from '../../lib/materialize-picks.js';
import {
  filterCachedPicks,
  createPicksCache,
  presentPicks,
  type PicksPool,
} from '../../lib/picks-cache.js';
import { loadPreferredKinds } from '../../lib/me.js';
import { reservePipQuestion } from '../../lib/pip-quota.js';
import { getSessionUser } from '../../lib/session.js';
import { history, tastes } from '../../lib/picks.js';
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
}> = async (app, { onCatalogChange }) => {
  const generate = async (userId: string, preferredKinds: MediaKind[] | null) => {
    const { db, env } = app.deps;
    if (!db) throw new Error('database unavailable');

    const graph: PicksPool['graph'] = {};
    const rows = await history(db, userId);
    const completed = new Set(
      rows.filter((row) => row.status === 'completed').map((row) => row.id),
    );
    const initial = tastes(rows, undefined, preferredKinds);
    let shelves: PicksPool['shelves'][];
    if (env.CATALOG_URL) {
      const url = env.CATALOG_URL;
      shelves = await Promise.all(
        initial.map(async ({ kind, preferred }) => {
          const seeds = pickSources(
            rows.filter((r) => r.kind === kind && r.source === 'provider'),
          ).slice(0, 20);
          const result = await fetchCatalogPicks(
            url,
            { kind, genres: preferred, sources: seeds.map((s) => s.id) },
            Math.max(12000, env.CATALOG_SEARCH_TIMEOUT_MS),
          );
          const pool = rankCatalogPicks(kind, rows, result);
          const eligible = await eligibleSuggestions(
            db,
            env,
            pool.candidates,
            completed,
            graph,
            undefined,
            result.graph,
          );
          return pickShelves(pool, eligible);
        }),
      );
    } else {
      // Standalone installations without CATALOG_URL only. A catalog outage never switches inventories.
      shelves = await Promise.all(
        initial.map(async ({ kind }) => {
          const seeds = pickSources(rows.filter((x) => x.kind === kind)).slice(0, 3);
          const sequels = new Set<string>();
          const boosts = new Map<string, number>();
          for (const seed of seeds) {
            const relations = await loadRelations(db, undefined, seed, {
              timeoutMs: env.CATALOG_RELATIONS_TIMEOUT_MS,
              logger: app.log,
            });
            for (const item of relations) {
              if (item.relation === 'sequel') {
                if (seed.status !== 'completed') continue;
                sequels.add(item.id);
              }
              boosts.set(item.id, sequels.has(item.id) ? 12 : 4);
            }
          }
          const pool = hybridCandidates(
            kind,
            await pickInventory(db, kind),
            rows,
            [],
            boosts,
            sequels,
          );
          const eligible = await eligibleSuggestions(db, env, pool.candidates, completed, graph);
          return pickShelves(pool, eligible);
        }),
      );
    }
    const rankedShelves = shelves
      .flat()
      .sort((a, b) => Number(b.type === 'top') - Number(a.type === 'top'));
    const required: PicksPool['graph'] = {};
    const pending = rankedShelves.flatMap((s) => s.items.map((item) => item.id));
    while (pending.length) {
      const id = pending.pop()!;
      const parents = graph[id];
      if (!parents?.length || required[id]) continue;
      required[id] = parents;
      pending.push(...parents);
    }
    const pool = { shelves: rankedShelves, graph: required, central: !!env.CATALOG_URL };
    return pool.central ? filterCachedPicks(db, userId, pool) : pool;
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
      try {
        const pool = await getPicks(user.id);
        const picks = presentPicks(pool, !!env.OPENCODE_API_KEY);
        return pool.central && env.CATALOG_URL
          ? await materializePicks(db, env.CATALOG_URL, picks, env.CATALOG_SEARCH_TIMEOUT_MS)
          : picks;
      } catch (err) {
        request.log.warn({ err }, 'personal recommendations unavailable');
        return reply.status(503).send({ error: 'recommendations unavailable' });
      }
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
