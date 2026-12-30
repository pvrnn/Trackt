import { blend, RECOMMENDATION_VERSION } from '../../recommendation-ranking.js';
import { catalogPrerequisites } from '../../prerequisites.js';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  ApiErrorSchema,
  PrerequisiteGraphSchema,
  PrerequisiteQuerySchema,
  similarSlots,
  CatalogRecommendationsQuerySchema,
  CatalogRecommendationsResponseSchema,
  type SlimMedia,
} from '@trackt/shared';
import { catalogMedia, type CatalogDb } from '../../db/index.js';

const IdSchema = z.uuid();

function overlap(
  column: 'tags' | 'genres' | 'moods' | 'settings' | 'universe_types' | 'universes',
) {
  const name = sql.identifier(column);
  return sql`cardinality(ARRAY(SELECT unnest(m.${name}) INTERSECT SELECT unnest(s.${name})))
    / sqrt(greatest(1,cardinality(m.${name}) * cardinality(s.${name})))`;
}

// Keep large JSON documents out of the scan. Only the shortlist needs pacing.
async function similarWorks(db: CatalogDb, id: string, limit: number) {
  const rows = await db.execute<{ id: string }>(sql`
    WITH shortlist AS MATERIALIZED (
      SELECT m.id,
        CASE WHEN m.search_popularity ~ '^[0-9]+$' THEN m.search_popularity::numeric
          WHEN m.search_rating_count ~ '^[0-9]+$' THEN m.search_rating_count::numeric END AS audience,
        4 * (m.tags && s.tags)::int +
        2 * (m.moods && s.moods)::int +
        2 * (m.universe_types && s.universe_types)::int +
        2 * (m.universes && s.universes)::int +
        (m.settings && s.settings)::int +
        (m.genres && s.genres)::int AS score
      FROM catalog_media s JOIN catalog_media m ON m.kind = s.kind
      WHERE s.id = ${id} AND s.deleted_at IS NULL AND m.deleted_at IS NULL
        AND m.id <> s.id AND m.title <> s.title AND coalesce(m.season_number,1) <= 1
        AND NOT m.genres && ARRAY['ecchi','hentai']
        AND (m.tags && s.tags OR m.universe_types && s.universe_types OR m.universes && s.universes
             OR m.genres && s.genres OR (m.moods && s.moods AND m.settings && s.settings))
        AND m.id NOT IN (
          SELECT to_id FROM catalog_media_relation WHERE from_id = ${id}
          UNION ALL SELECT from_id FROM catalog_media_relation WHERE to_id = ${id}
        )
      ORDER BY score DESC, audience DESC NULLS LAST, m.id
      LIMIT 150
    )
    SELECT m.id FROM shortlist c JOIN catalog_media m ON m.id=c.id
    JOIN catalog_media s ON s.id=${id}
    ORDER BY 4 * ${overlap('tags')} + 2 * ${overlap('moods')} +
      2 * ${overlap('universe_types')} + 2 * ${overlap('universes')} +
      ${overlap('settings')} + ${overlap('genres')} +
      CASE WHEN m.metadata->>'pacing' = s.metadata->>'pacing' THEN 1 ELSE 0 END DESC,
      c.audience DESC NULLS LAST, m.id
    LIMIT ${limit}
  `);
  return rows.map((row) => row.id);
}

async function savedTargets(db: CatalogDb, id: string, limit: number) {
  const [stored] = await db.execute<{ targets: string[] }>(sql`
    SELECT ARRAY(
      SELECT m.id FROM unnest(r.targets) WITH ORDINALITY AS item(id,rank)
      JOIN catalog_media m ON m.id=item.id AND m.deleted_at IS NULL
      JOIN catalog_media_recommendation t ON t.source_id=m.id AND t.source_seq=m.seq
      WHERE NOT EXISTS (SELECT FROM catalog_media_relation WHERE from_id=r.source_id AND to_id=m.id)
        AND NOT EXISTS (SELECT FROM catalog_media_relation WHERE to_id=r.source_id AND from_id=m.id)
      ORDER BY item.rank LIMIT ${limit + 2}
    ) AS targets
    FROM catalog_media_recommendation r JOIN catalog_media s ON s.id=r.source_id AND s.seq=r.source_seq
    WHERE r.source_id=${id} AND r.version=${RECOMMENDATION_VERSION} AND s.deleted_at IS NULL
  `);
  return stored?.targets;
}

export const recommendationsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    '/catalog/prerequisites',
    {
      schema: {
        tags: ['catalog'],
        body: PrerequisiteQuerySchema,
        response: { 200: PrerequisiteGraphSchema, 503: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      return catalogPrerequisites(db, request.body.ids);
    },
  );

  app.get(
    '/catalog/recommendations',
    {
      schema: {
        tags: ['catalog'],
        querystring: CatalogRecommendationsQuerySchema,
        response: { 200: CatalogRecommendationsResponseSchema, 503: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });

      const { id, limit, mode } = request.query;
      const [source] = await db
        .select({
          kind: catalogMedia.kind,
          genres: catalogMedia.genres,
          metadata: catalogMedia.metadata,
        })
        .from(catalogMedia)
        .where(and(eq(catalogMedia.id, id), isNull(catalogMedia.deletedAt)))
        .limit(1);
      if (!source) return { results: [] };
      const listed = source.metadata.recommendations;
      const provider = [
        ...new Set(
          (Array.isArray(listed) ? listed : []).filter(
            (value): value is string => IdSchema.safeParse(value).success && value !== id,
          ),
        ),
      ];
      const hybrid = mode === 'hybrid' || mode === 'similar';
      const stored = mode === 'similar' ? await savedTargets(db, id, limit) : undefined;
      const features = hybrid
        ? {
            source: {
              genres: source.genres,
              metadata: Object.fromEntries(
                ['tags', 'moods', 'settings', 'universeTypes', 'universes', 'pacing'].flatMap(
                  (key) => (source.metadata[key] == null ? [] : [[key, source.metadata[key]]]),
                ),
              ),
            },
          }
        : {};
      const live =
        !stored && provider.length
          ? await db
              .select({ id: catalogMedia.id })
              .from(catalogMedia)
              .where(
                and(
                  inArray(catalogMedia.id, provider),
                  isNull(catalogMedia.deletedAt),
                  hybrid
                    ? sql`coalesce(season_number,1)<=1 AND NOT genres && ARRAY['ecchi','hentai']
                      AND id NOT IN (
                        SELECT to_id FROM catalog_media_relation WHERE from_id = ${id}
                        UNION ALL SELECT from_id FROM catalog_media_relation WHERE to_id = ${id}
                      )`
                    : undefined,
                ),
              )
          : [];
      const available = new Set(live.map((row) => row.id));
      const ordered = provider.filter((target) => available.has(target));
      const poolSize = limit * 2;
      const ids =
        stored ??
        (hybrid
          ? blend(ordered, await similarWorks(db, id, poolSize), poolSize)
          : ordered.slice(0, limit));
      if (!ids.length) return { ...features, results: [] };

      const rows = await db
        .select()
        .from(catalogMedia)
        .where(and(inArray(catalogMedia.id, ids), isNull(catalogMedia.deletedAt)));
      const byId = new Map(rows.map((row) => [row.id, row]));
      const seenTitles = new Set<string>();
      const results = ids.flatMap((target): SlimMedia[] => {
        const row = byId.get(target);
        if (!row || (mode === 'similar' && !stored && row.kind !== source.kind)) return [];
        if (hybrid) {
          const title = row.title.trim().toLowerCase();
          if (seenTitles.has(title)) return [];
          seenTitles.add(title);
        }
        return [
          {
            id: row.id,
            kind: row.kind,
            title: row.title,
            synonyms: row.synonyms,
            year: row.year,
            status: row.status,
            genres: row.genres,
            partCount: row.partCount,
            seasonNumber: row.seasonNumber,
            externalIds: row.externalIds,
            metadata: row.metadata,
            description: row.description,
            coverUrl: row.coverUrl,
            bannerUrl: row.bannerUrl,
            runtimeMinutes: row.runtimeMinutes,
          },
        ];
      });
      return {
        ...features,
        results:
          mode === 'similar' ? similarSlots(results, source.kind, limit) : results.slice(0, limit),
      };
    },
  );
};
