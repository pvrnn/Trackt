import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  ApiErrorSchema,
  PrerequisiteGraphSchema,
  PrerequisiteQuerySchema,
  prerequisiteGraph,
  CatalogRecommendationsQuerySchema,
  CatalogRecommendationsResponseSchema,
  type SlimMedia,
} from '@trackt/shared';
import { catalogMedia, type CatalogDb } from '../../db/index.js';

const IdSchema = z.uuid();

function overlap(column: 'tags' | 'genres' | 'moods' | 'settings' | 'universe_types') {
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
        (m.settings && s.settings)::int +
        (m.genres && s.genres)::int AS score
      FROM catalog_media s JOIN catalog_media m ON m.kind = s.kind
      WHERE s.id = ${id} AND s.deleted_at IS NULL AND m.deleted_at IS NULL
        AND m.id <> s.id AND m.title <> s.title AND coalesce(m.season_number,1) <= 1
        AND NOT m.genres && ARRAY['ecchi','hentai']
        AND (m.tags && s.tags OR m.universe_types && s.universe_types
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
      2 * ${overlap('universe_types')} + ${overlap('settings')} + ${overlap('genres')} +
      CASE WHEN m.metadata->>'pacing' = s.metadata->>'pacing' THEN 1 ELSE 0 END DESC,
      c.audience DESC NULLS LAST, m.id
    LIMIT ${limit}
  `);
  return rows.map((row) => row.id);
}

function blend(provider: string[], similar: string[], limit: number) {
  const ids = new Set<string>();
  while (ids.size < limit && (provider.length || similar.length)) {
    const next =
      ids.size % 3 === 2
        ? (similar.shift() ?? provider.shift())
        : (provider.shift() ?? similar.shift());
    if (next) ids.add(next);
  }
  return [...ids];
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
      // A prequel spin-off can point back to the main work as its sequel.
      return prerequisiteGraph(request.body.ids, async (batch) => {
        const rows = await db.execute<{
          id: string;
          kind: string;
          season: number | null;
          show: string | null;
          parents: string[];
        }>(sql`
          SELECT m.id, m.kind, m.season_number AS season, m.external_ids->>'tmdb' AS show,
            ARRAY(
              SELECT r.from_id FROM catalog_media_relation r
              JOIN catalog_media prev ON prev.id=r.from_id
              WHERE r.to_id = m.id AND r.type IN ('sequel','spinoff')
              AND NOT (r.type='sequel' AND (prev.year > m.year IS TRUE OR EXISTS (
                SELECT 1 FROM catalog_media_relation back
                WHERE back.from_id=m.id AND back.to_id=r.from_id AND back.type='spinoff'
              )))
              UNION
              SELECT r.to_id FROM catalog_media_relation r
              JOIN catalog_media original ON original.id=r.to_id
              WHERE r.from_id=m.id AND r.type='sequel' AND original.year<m.year
            ) AS parents
          FROM catalog_media m WHERE m.id IN (${sql.join(
            batch.map((id) => sql`${id}`),
            sql`,`,
          )})
        `);
        return [...rows];
      });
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
        .select({ genres: catalogMedia.genres, metadata: catalogMedia.metadata })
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
      const hybrid = mode === 'hybrid';
      const features = hybrid
        ? {
            source: {
              genres: source.genres,
              metadata: Object.fromEntries(
                ['tags', 'moods', 'settings', 'universeTypes', 'pacing'].flatMap((key) =>
                  source.metadata[key] == null ? [] : [[key, source.metadata[key]]],
                ),
              ),
            },
          }
        : {};
      const live = provider.length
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
      const ids = hybrid
        ? blend(ordered, await similarWorks(db, id, poolSize), poolSize)
        : ordered.slice(0, limit);
      if (!ids.length) return { ...features, results: [] };

      const rows = await db
        .select()
        .from(catalogMedia)
        .where(and(inArray(catalogMedia.id, ids), isNull(catalogMedia.deletedAt)));
      const byId = new Map(rows.map((row) => [row.id, row]));
      const seenTitles = new Set<string>();
      const results = ids
        .flatMap((target): SlimMedia[] => {
          const row = byId.get(target);
          if (!row) return [];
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
        })
        .slice(0, limit);
      return { ...features, results };
    },
  );
};
