import { and, inArray, isNull, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  ApiErrorSchema,
  CatalogPicksQuerySchema,
  CatalogPicksSchema,
  CatalogPickItemsQuerySchema,
  CatalogPickItemsSchema,
  tasteClusters,
  type CatalogPicksQuery,
  type CatalogPicks,
} from '@trackt/shared';
import { catalogMedia, type CatalogDb } from '../../db/index.js';
import { catalogPrerequisites } from '../../prerequisites.js';
import { RECOMMENDATION_VERSION } from '../../recommendation-ranking.js';

const facts = sql`jsonb_strip_nulls(jsonb_build_object(
 'tags',m.tags,'moods',m.moods,'settings',m.settings,'universeTypes',m.universe_types,
 'universes',m.universes,'pacing',m.metadata->'pacing','directors',m.metadata->'directors',
 'authors',m.metadata->'authors','writers',m.metadata->'writers','studios',m.metadata->'studios',
 'creators',m.metadata->'creators','developers',m.metadata->'developers'))`;

const array = (ids: string[]) =>
  sql`ARRAY[${sql.join(
    ids.map((id) => sql`${id}`),
    sql`,`,
  )}]`;

async function retrieve(
  db: CatalogDb,
  { kind, genres, sources }: CatalogPicksQuery,
): Promise<CatalogPicks> {
  const seeds = await db.execute<
    CatalogPicks['sources'][number] & {
      model: string | null;
      vector: string | null;
      show: string | null;
    }
  >(sql`SELECT m.id,m.genres,${facts} AS metadata,coalesce(r.targets,'{}'::uuid[]) AS targets,
       e.model,e.embedding::text AS vector,m.external_ids->>'tmdb' AS show
    FROM catalog_media m LEFT JOIN catalog_media_embedding e ON e.media_id=m.id
    LEFT JOIN catalog_media_recommendation r ON r.source_id=m.id AND r.source_seq=m.seq AND r.version=${RECOMMENDATION_VERSION}
    WHERE m.id=ANY(${array(sources)}::uuid[]) AND m.kind=${kind} AND m.deleted_at IS NULL
    AND NOT m.genres && ARRAY['ecchi','hentai'] ORDER BY m.id`);
  const model = seeds.find((s) => s.model)?.model;
  const clusters = tasteClusters(
    seeds.flatMap((s) =>
      s.vector && s.model === model ? [{ id: s.id, vector: JSON.parse(s.vector) as number[] }] : [],
    ),
  );
  const centers = clusters.map((c) => JSON.stringify(c.vector));
  const terms = (key: string) =>
    [
      ...new Set(
        seeds.flatMap((s) => {
          const values = s.metadata[key];
          return Array.isArray(values)
            ? values.filter((v): v is string => typeof v === 'string').slice(0, 6)
            : [];
        }),
      ),
    ].slice(0, 30);
  const seedIds = seeds.map((s) => s.id);
  const nearby = [...new Set(seeds.flatMap((s) => s.targets.slice(0, 6)))].slice(0, 100);
  const sequels = seedIds.length
    ? await db.execute<{ id: string }>(sql`
  SELECT DISTINCT r.to_id AS id FROM catalog_media_relation r
  WHERE r.from_id=ANY(${array(seedIds)}::uuid[]) AND r.type='sequel' ORDER BY id LIMIT 40
 `)
    : [];
  nearby.push(...sequels.map((x) => x.id));
  const shows = kind === 'series' ? seeds.flatMap((s) => (s.show ? [s.show] : [])) : [];
  const eligible = sql`m.kind=${kind} AND m.deleted_at IS NULL AND NOT m.genres && ARRAY['ecchi','hentai']
    AND m.id<>ALL(${array(seedIds)}::uuid[])`;
  // Each cluster gets its own ordered HNSW scan. A single GREATEST expression cannot use that index.
  const vectorIds = centers.length
    ? await db.transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL hnsw.iterative_scan='strict_order'`);
        await tx.execute(sql`SET LOCAL hnsw.ef_search=200`);
        const rows = await tx.execute<{ id: string }>(
          sql.join(
            centers.map(
              (center) => sql`(
       SELECT e.media_id AS id FROM catalog_media_embedding e JOIN catalog_media m ON m.id=e.media_id
       WHERE e.model=${model} AND ${eligible} AND coalesce(m.season_number,1)<=1
       ORDER BY e.embedding <=> ${center}::vector LIMIT ${Math.ceil(150 / centers.length)}
     )`,
            ),
            sql` UNION ALL `,
          ),
        );
        return rows.map((r) => r.id);
      })
    : [];
  const semantic = centers.length
    ? sql`CASE WHEN e.model=${model} THEN greatest(${sql.join(
        centers.map((c) => sql`1-(e.embedding <=> ${c}::vector)`),
        sql`,`,
      )}) END`
    : sql`NULL::float`;
  const bonus = [...new Set([...nearby, ...vectorIds])];
  // The publisher supplies ratingMean on AniList works. Other formats have a generated provider score.
  const rating = ['anime', 'manga', 'webtoon'].includes(kind)
    ? sql`coalesce(m.metadata->>'ratingMean',m.search_score)`
    : sql`m.search_score`;
  const candidates = await db.execute<CatalogPicks['candidates'][number]>(sql`
  WITH catalog AS MATERIALIZED (
    SELECT m.id,coalesce(m.season_number,1) AS season,
      CASE WHEN ${rating} ~ '^[0-9]+([.][0-9]+)?$'
        THEN least(1,(${rating})::float/100) END AS rating,
      CASE WHEN m.search_rating_count ~ '^[0-9]+$' THEN m.search_rating_count::float ELSE 0 END AS votes,
      CASE WHEN m.search_popularity ~ '^[0-9]+$' THEN m.search_popularity::float END AS audience,
      (m.genres && ${array(genres)}::text[]) AS relevant,
      3*(m.tags && ${array(terms('tags'))}::text[])::int
       + 2*(m.moods && ${array(terms('moods'))}::text[])::int
       + 2*(m.universe_types && ${array(terms('universeTypes'))}::text[])::int
       + (m.settings && ${array(terms('settings'))}::text[])::int AS affinity
    FROM catalog_media m
    WHERE m.kind=${kind} AND m.deleted_at IS NULL AND NOT m.genres && ARRAY['ecchi','hentai']
      AND (coalesce(m.season_number,1)<=1 OR m.id=ANY(${array(nearby)}::uuid[]) OR
        (m.external_ids->>'tmdb')=ANY(${array(shows)}::text[]))
  ), prior AS (
    SELECT coalesce(avg(rating),0.5) AS mean,coalesce(percentile_disc(.25) WITHIN GROUP (ORDER BY votes),1) AS weight
    FROM catalog WHERE season<=1 AND votes>0 AND rating IS NOT NULL
  ), scores AS MATERIALIZED (
    SELECT c.id,c.season, c.relevant, coalesce(c.affinity,0)+2*c.relevant::int AS affinity,
      coalesce(p.mean+(c.rating-p.mean)*c.votes/(c.votes+p.weight),p.mean) AS quality,
      coalesce(c.rating>=p.mean AND c.votes>0,false) AS above,
      percent_rank() over(order by coalesce(c.audience,c.votes)) AS popularity
    FROM catalog c CROSS JOIN prior p
  ), available AS MATERIALIZED (
    SELECT * FROM scores WHERE id<>ALL(${array(seedIds)}::uuid[])
  ), pool AS (
    (SELECT id FROM available WHERE affinity>0 AND season<=1 ORDER BY affinity DESC,quality DESC,id LIMIT 200)
    UNION (SELECT id FROM available WHERE season<=1 ORDER BY relevant DESC,quality DESC,id LIMIT 100)
    UNION (SELECT id FROM available WHERE season<=1 ORDER BY relevant DESC,popularity DESC,id LIMIT 100)
    UNION (SELECT id FROM available WHERE season>1 ORDER BY season,id LIMIT 100)
    UNION (SELECT id FROM available WHERE id=ANY(${array(bonus)}::uuid[]))
  )
  SELECT m.id,m.title,m.genres,m.year,m.status,m.cover_url AS "coverUrl",m.season_number AS "seasonNumber",
      ${facts} AS metadata, s.quality,s.above AS "abovePrior",s.popularity,${semantic} AS semantic
    FROM pool JOIN available s USING (id) JOIN catalog_media m USING (id)
    LEFT JOIN catalog_media_embedding e ON e.media_id=m.id
    ORDER BY m.id
 `);
  const graph = await catalogPrerequisites(
    db,
    candidates.map((c) => c.id),
  );
  return {
    graph,
    candidates: [...candidates],
    sources: seeds.map(({ id, genres, metadata, targets }) => ({ id, genres, metadata, targets })),
  };
}

export const catalogPicksRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    '/catalog/picks',
    {
      schema: {
        tags: ['catalog'],
        body: CatalogPicksQuerySchema,
        response: { 200: CatalogPicksSchema, 503: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      if (!app.deps.db) return reply.status(503).send({ error: 'database unavailable' });
      return retrieve(app.deps.db, request.body);
    },
  );
  app.post(
    '/catalog/picks/items',
    {
      schema: {
        tags: ['catalog'],
        body: CatalogPickItemsQuerySchema,
        response: { 200: CatalogPickItemsSchema, 503: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      if (!app.deps.db) return reply.status(503).send({ error: 'database unavailable' });
      const rows = await app.deps.db
        .select()
        .from(catalogMedia)
        .where(and(isNull(catalogMedia.deletedAt), inArray(catalogMedia.id, request.body.ids)));
      return rows.map(
        ({
          id,
          title,
          kind,
          genres,
          year,
          status,
          seasonNumber,
          coverUrl,
          bannerUrl,
          description,
          partCount,
          externalIds,
          metadata,
          synonyms,
          runtimeMinutes,
        }) => ({
          id,
          title,
          kind,
          genres,
          year,
          status,
          seasonNumber,
          coverUrl,
          bannerUrl,
          description,
          partCount,
          externalIds,
          metadata,
          synonyms,
          runtimeMinutes,
        }),
      );
    },
  );
};
