import { sql, type SQL } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  ApiErrorSchema,
  CatalogSearchKindsQuerySchema,
  CatalogSearchKindsResponseSchema,
  CatalogSearchQuerySchema,
  CatalogGenresQuerySchema,
  CatalogGenresResponseSchema,
  CatalogSearchResponseSchema,
  CatalogShowcaseQuerySchema,
  CatalogShowcaseResponseSchema,
  DERIVATIVE_FORMATS,
  GENRE_SUGGESTION_LIMIT,
  MEDIA_KINDS,
  SEARCH_RANK_WEIGHTS,
  SEARCH_SORT_TEXT_FLOOR,
  UNKNOWN_POPULARITY,
  WATCHABLE_KINDS,
  mediaStatusesFor,
  normalizeGenre,
  normalizeGenres,
  type CatalogSearchHit,
  type ExternalIds,
  type SearchSort,
  type StatusFilter,
} from '@trackt/shared';

/**
 * `search_format IN (...)` over the shared derivative vocabulary. The
 * vocabulary arrives space-separated (`tv short`, `one shot`), so the
 * `tv_short` spelling matches nothing — see `DERIVATIVE_FORMATS`.
 */
const derivativeFormatSql = sql.join(
  Object.entries(DERIVATIVE_FORMATS).map(
    ([kind, formats]) =>
      sql`(kind = ${kind} AND search_format IN (${sql.join(
        formats.map((format) => sql`${format}`),
        sql`, `,
      )}))`,
  ),
  sql` OR `,
);

interface MatchFilters {
  year?: number | undefined;
  genres?: string[] | undefined;
  status?: StatusFilter | undefined;
}

/** The rows a query matches, shared by the ranked search and its per-kind counts. */
function matchSql(q: string, filters: MatchFilters) {
  return sql`deleted_at IS NULL
    AND (immutable_unaccent(lower(title)) % immutable_unaccent(lower(${q}))
         OR immutable_unaccent(lower(title)) LIKE '%' || immutable_unaccent(lower(${q})) || '%'
         OR immutable_unaccent(lower(immutable_array_to_string(synonyms, ' '))) LIKE '%' || immutable_unaccent(lower(${q})) || '%'
         OR (
           immutable_unaccent(lower(immutable_array_to_string(synonyms, ' '))) %>> immutable_unaccent(lower(${q}))
           AND EXISTS (
             SELECT 1 FROM unnest(synonyms) AS alias(title)
             WHERE immutable_unaccent(lower(alias.title)) %>> immutable_unaccent(lower(${q}))
           )
         ))
    ${filterSql(filters)}`;
}

/** Discover's narrowing filters, as `AND` clauses over media or showcase rows. */
function filterSql({ year, genres, status }: MatchFilters) {
  return sql`AND (${year ?? null}::int IS NULL OR year = ${year ?? null}::int)
    ${
      genres?.length
        ? sql`AND genres @> ARRAY[${sql.join(
            normalizeGenres(genres).map((genre) => sql`${genre}`),
            sql`, `,
          )}]::text[]`
        : sql``
    }
    ${
      status
        ? sql`AND status IN (${sql.join(
            mediaStatusesFor(status).map((value) => sql`${value}`),
            sql`, `,
          )})`
        : sql``
    }`;
}

function aliasTextScoreSql(q: string) {
  return sql`(SELECT max(strict_word_similarity(immutable_unaccent(lower(${q})), immutable_unaccent(lower(alias.title))))
    FROM unnest(synonyms) AS alias(title))`;
}

/**
 * The relevance floor a reordering sort applies (`SEARCH_SORT_TEXT_FLOOR`),
 * spelled over the base row so the per-kind counts can apply it too: tier ≥ 2
 * is exactly "the title or a synonym contains the query".
 */
function sortFloorSql(q: string, sort: SearchSort) {
  if (sort === 'relevance') return sql``;
  return sql`AND (immutable_unaccent(lower(title)) LIKE '%' || immutable_unaccent(lower(${q})) || '%'
    OR immutable_unaccent(lower(immutable_array_to_string(synonyms, ' '))) LIKE '%' || immutable_unaccent(lower(${q})) || '%'
    OR GREATEST(
         similarity(immutable_unaccent(lower(title)), immutable_unaccent(lower(${q}))),
         ${aliasTextScoreSql(q)}
       ) >= ${SEARCH_SORT_TEXT_FLOOR})`;
}

/** Mirrors `compareSearchHits` in `@trackt/shared`, which merges federated pages. */
function orderSql(sort: SearchSort) {
  if (sort === 'newest') return sql`year DESC NULLS LAST, rank DESC, title ASC, id ASC`;
  if (sort === 'az') return sql`immutable_unaccent(lower(title)) ASC, rank DESC, id ASC`;
  return sql`rank DESC, title ASC, id ASC`;
}

/**
 * Live federated-search surface (ADR-0002): instances query this in parallel
 * with their own local `media` table on every search and merge results by
 * canonical id — replaces the old bulk `/v1/catalog/changes` mirror. Same
 * ranking as `apps/api/src/lib/search.ts` (ADR-0010: string-match tier, then
 * text relevance, format class and provider score from the shared weights)
 * against `catalog_media` instead of `media` — no moderation/visibility concept
 * here, and tombstoned rows are excluded outright rather than surfaced as
 * deletions to apply.
 */
export const searchRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/catalog/search',
    {
      schema: {
        tags: ['catalog'],
        querystring: CatalogSearchQuerySchema,
        response: { 200: CatalogSearchResponseSchema, 503: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });

      const { q, kind, sort, limit, watchable, ...filters } = request.query;
      const ranked = (where: SQL) =>
        db.execute(sql`
        SELECT scored.*,
               scored.tier
               + ${SEARCH_RANK_WEIGHTS.text} * scored.text_score
               + ${SEARCH_RANK_WEIGHTS.formatClass}
                 * (CASE WHEN scored.tier >= 4 THEN scored.format_class ELSE 0 END)
               + ${SEARCH_RANK_WEIGHTS.popularity} * scored.popularity AS rank
        FROM (
          SELECT id, kind, title, synonyms, year, status, genres,
                 part_count, season_number,
                 external_ids, metadata, description, cover_url, banner_url, runtime_minutes,
                 (CASE
                    WHEN immutable_unaccent(lower(title)) = immutable_unaccent(lower(${q})) THEN 5
                    WHEN immutable_unaccent(lower(title)) LIKE immutable_unaccent(lower(${q})) || '%' THEN 4
                    WHEN immutable_unaccent(lower(title)) LIKE '%' || immutable_unaccent(lower(${q})) || '%' THEN 3
                    WHEN immutable_unaccent(lower(immutable_array_to_string(synonyms, ' '))) LIKE '%' || immutable_unaccent(lower(${q})) || '%' THEN 2
                    ELSE 1
                  END) AS tier,
                 GREATEST(
                   similarity(immutable_unaccent(lower(title)), immutable_unaccent(lower(${q}))),
                   ${aliasTextScoreSql(q)}
                 ) AS text_score,
                 (CASE WHEN ${derivativeFormatSql} THEN 0 ELSE 1 END)::double precision AS format_class,
                 (CASE
                    WHEN search_score ~ '^[0-9]+([.][0-9]+)?$'
                      THEN LEAST(100, GREATEST(0, (search_score)::double precision)) / 100
                    ELSE ${UNKNOWN_POPULARITY}
                  END) AS popularity
          FROM catalog_media
          WHERE ${where}
            ${
              watchable
                ? sql`AND kind IN (${sql.join(
                    WATCHABLE_KINDS.map((kind) => sql`${kind}`),
                    sql`, `,
                  )})`
                : sql``
            }
            AND (${kind ?? null}::text IS NULL OR kind = ${kind ?? null}::text)
            ${sortFloorSql(q, sort)}
        ) scored
        ORDER BY ${orderSql(sort)}
        LIMIT ${limit}
      `);

      // A full page at a higher tier cannot be displaced by lower tiers (ADR-0010).
      // Short unanchored LIKE patterns have no usable trigram, so try title matches first.
      const search = async () => {
        if (sort === 'relevance' && q.length <= 4 && !/[\\%_]/.test(q)) {
          const titles = (pattern: SQL) =>
            ranked(sql`deleted_at IS NULL AND immutable_unaccent(lower(title)) LIKE ${pattern}
                       ${filterSql(filters)}`);
          const prefix = await titles(sql`immutable_unaccent(lower(${q})) || '%'`);
          if (prefix.length === limit) return prefix;
          if (q.length <= 2) {
            const substring = await titles(sql`'%' || immutable_unaccent(lower(${q})) || '%'`);
            if (substring.length === limit) return substring;
          }
        }
        return ranked(matchSql(q, filters));
      };
      const rows = await search();

      const results: CatalogSearchHit[] = [...rows].map((row) => ({
        id: row.id as string,
        kind: row.kind as CatalogSearchHit['kind'],
        title: row.title as string,
        synonyms: row.synonyms as string[],
        year: row.year as number | null,
        status: row.status as CatalogSearchHit['status'],
        genres: row.genres as string[],
        partCount: row.part_count as number | null,
        seasonNumber: row.season_number as number | null,
        externalIds: row.external_ids as ExternalIds,
        metadata: (row.metadata as Record<string, unknown> | null) ?? {},
        description: row.description as string | null,
        coverUrl: row.cover_url as string | null,
        bannerUrl: (row.banner_url as string | null) ?? null,
        runtimeMinutes: (row.runtime_minutes as number | null) ?? null,
        rank: row.rank as number,
      }));
      return { results };
    },
  );

  /**
   * Discover's shelf before anything is typed, and the landing page's cover
   * band: the works most people follow, so a fresh instance opens on the
   * catalog rather than on the handful of rows it happens to have materialized.
   * The audience is `providerPopularity` (AniList list users) or `ratingCount`
   * (IGDB, TMDB); the two scales never meet because kinds are round-robined,
   * each ranked on its own. Covers first, derived formats (specials, music
   * videos) after the main works, one row per title so a series shows once.
   */
  app.get(
    '/catalog/showcase',
    {
      schema: {
        tags: ['catalog'],
        querystring: CatalogShowcaseQuerySchema,
        response: { 200: CatalogShowcaseResponseSchema, 503: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const { kind, kinds: selected, offset, limit, ...filters } = request.query;
      const kinds = kind ? [kind] : (selected ?? MEDIA_KINDS);
      const titleOrder = sql`has_cover DESC NULLS LAST, season_number ASC NULLS FIRST, id`;
      const rankOrder = sql`has_cover DESC NULLS LAST, main_format DESC NULLS LAST, audience DESC NULLS LAST, id`;

      // A filter can change which season wins. Without filters, walk the rank
      // index and check only the titles encountered before the page is full.
      const candidates =
        filters.year || filters.genres?.length || filters.status
          ? sql`
              SELECT DISTINCT ON (title) id, has_cover, main_format, audience
              FROM catalog_showcase
              WHERE kind = k.kind ${filterSql(filters)}
              ORDER BY title, ${titleOrder}
            `
          : sql`
              SELECT s.id, s.has_cover, s.main_format, s.audience
              FROM catalog_showcase s
              WHERE s.kind = k.kind AND NOT EXISTS (
                SELECT 1 FROM catalog_showcase other
                WHERE other.kind = s.kind AND other.title = s.title
                  AND (NOT other.has_cover, other.season_number IS NOT NULL, COALESCE(other.season_number, 0), other.id)
                    < (NOT s.has_cover, s.season_number IS NOT NULL, COALESCE(s.season_number, 0), s.id)
              )
            `;

      const rows = await db.execute(sql`
        WITH page AS MATERIALIZED (
          SELECT ranked.id, ranked.kind_rank, k.kind
          FROM unnest(ARRAY[${sql.join(
            kinds.map((value) => sql`${value}`),
            sql`, `,
          )}]::text[]) AS k(kind)
          CROSS JOIN LATERAL (
            SELECT id, row_number() OVER (ORDER BY ${rankOrder}) AS kind_rank
            FROM (${candidates}) AS winners
            ORDER BY ${rankOrder}
            LIMIT ${offset + limit}
          ) ranked
          ORDER BY ranked.kind_rank, k.kind
          LIMIT ${limit} OFFSET ${offset}
        )
        SELECT m.id, m.kind, m.title, m.synonyms, m.year, m.status, m.genres,
               m.part_count, m.season_number, m.external_ids, m.metadata, m.description,
               m.cover_url, m.banner_url, m.runtime_minutes
        FROM page JOIN catalog_media m ON m.id = page.id
        ORDER BY page.kind_rank, page.kind
      `);
      reply.header('cache-control', 'public, max-age=300');
      return {
        results: [...rows].map((row) => ({
          id: row.id as string,
          kind: row.kind as CatalogSearchHit['kind'],
          title: row.title as string,
          synonyms: row.synonyms as string[],
          year: row.year as number | null,
          status: row.status as CatalogSearchHit['status'],
          genres: row.genres as string[],
          partCount: row.part_count as number | null,
          seasonNumber: row.season_number as number | null,
          externalIds: row.external_ids as ExternalIds,
          metadata: (row.metadata as Record<string, unknown> | null) ?? {},
          description: row.description as string | null,
          coverUrl: row.cover_url as string | null,
          bannerUrl: (row.banner_url as string | null) ?? null,
          runtimeMinutes: (row.runtime_minutes as number | null) ?? null,
        })),
      };
    },
  );

  // Counts for the kind strip, over every kind at once: the same match and
  // floor as the ranked search, so ALL equals the full result set.
  app.get(
    '/catalog/search/kinds',
    {
      schema: {
        tags: ['catalog'],
        querystring: CatalogSearchKindsQuerySchema,
        response: { 200: CatalogSearchKindsResponseSchema, 503: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const { q, sort, ...filters } = request.query;
      const rows = await db.execute(sql`
        SELECT kind, count(*)::int AS count
        FROM catalog_media
        WHERE ${matchSql(q, filters)}
          ${sortFloorSql(q, sort)}
        GROUP BY kind
      `);
      const kinds: Record<string, number> = {};
      for (const row of rows) kinds[row.kind as string] = row.count as number;
      return { kinds };
    },
  );

  // The vocabulary for Discover's genre filter: a few dozen tags, so one
  // aggregate over the table is cheap and an hour of caching hides even that.
  app.get(
    '/catalog/genres',
    {
      schema: {
        tags: ['catalog'],
        querystring: CatalogGenresQuerySchema,
        response: { 200: CatalogGenresResponseSchema, 503: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const { kind } = request.query;
      const q = request.query.q && normalizeGenre(request.query.q);
      const rows = await db.execute(sql`
        SELECT genre, count(*)::int AS count
        FROM catalog_media, unnest(genres) AS genre
        WHERE deleted_at IS NULL
          ${kind ? sql`AND kind = ${kind}` : sql``}
          ${q ? sql`AND strpos(genre, ${q}) > 0` : sql``}
        GROUP BY genre
        ORDER BY ${q ? sql`(left(genre, ${q.length}) = ${q}) DESC,` : sql``} count DESC, genre ASC
        ${q ? sql`LIMIT ${GENRE_SUGGESTION_LIMIT}` : sql``}
      `);
      reply.header('cache-control', 'public, max-age=3600');
      return {
        genres: [...rows].map((row) => ({
          genre: row.genre as string,
          count: row.count as number,
        })),
      };
    },
  );
};
