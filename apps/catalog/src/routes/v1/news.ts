import { sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  ApiErrorSchema,
  NewsArticleSchema,
  NewsByMediaQuerySchema,
  NewsListQuerySchema,
  NewsListResponseSchema,
  decodeNewsCursor,
  encodeNewsCursor,
  newsQueryKinds,
  type ExternalIds,
  type NewsArticle,
  type NewsArticleSummary,
  type NewsMediaRef,
  type NewsSourceRef,
} from '@trackt/shared';

/**
 * The public news surface (ADR-0005). Instances read these live through their
 * own API — nothing here is mirrored, the same posture ADR-0002 takes toward
 * media. Anonymous and unauthenticated: news is public by definition.
 *
 * Drafts are invisible here by construction. Every read filters
 * `status = 'published' AND published_at <= now()`, so an unpublished or
 * future-dated article cannot leak through any of the three routes.
 */

/** Columns a feed card needs — deliberately not `body`, which a 20-item page would multiply. */
const SUMMARY_COLUMNS = sql`a.id, a.slug, a.title, a.dek, a.topic, a.kinds,
  COALESCE(a.cover_url, (
    SELECT art.url
    FROM news_article_media link
    JOIN catalog_media work ON work.id = link.media_id AND work.deleted_at IS NULL
    CROSS JOIN LATERAL (VALUES (work.banner_url, 1), (work.cover_url, 2)) art(url, priority)
    WHERE link.article_id = a.id AND art.url ~* '^https://'
    ORDER BY (link.role = 'subject') DESC, art.priority, work.id
    LIMIT 1
  )) AS cover_url, a.published_at`;

/** The predicate that makes a row public. Repeated on every route on purpose. */
const PUBLISHED = sql`a.status = 'published' AND a.published_at IS NOT NULL AND a.published_at <= now()`;

/**
 * Timestamps out of `db.execute` arrive as strings, not Dates — unlike the query
 * builder, the raw path does no column mapping. Normalize both so the wire shape
 * is always an ISO string whichever way a row was read.
 */
function toIso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(value as string).toISOString();
}

function toSummary(row: Record<string, unknown>): NewsArticleSummary {
  return {
    id: row.id as string,
    slug: row.slug as string,
    title: row.title as string,
    dek: row.dek as string | null,
    topic: row.topic as NewsArticleSummary['topic'],
    kinds: row.kinds as NewsArticleSummary['kinds'],
    coverUrl: row.cover_url as string | null,
    publishedAt: toIso(row.published_at),
  };
}

export const newsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/news',
    {
      // The feed is anonymous and the only paginated read here — same tighter
      // bucket as /catalog/search, for the same reason.
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: {
        tags: ['news'],
        querystring: NewsListQuerySchema,
        response: { 200: NewsListResponseSchema, 503: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });

      const { topic, from, to, limit, cursor } = request.query;
      const kinds = newsQueryKinds(request.query);
      // A malformed cursor restarts the feed rather than 500ing: cursors outlive
      // deploys in bookmarks and shared links, and a broken one is not an error
      // the reader can act on.
      const after = cursor ? decodeNewsCursor(cursor) : null;

      // Keyset, not offset: articles publish while a reader pages, which would
      // make an OFFSET skip or repeat rows, and Postgres would walk every
      // skipped row to find the window. The row-value comparison below matches
      // `news_article_feed_idx`'s (published_at DESC, id DESC) ordering exactly.
      //
      // limit + 1 probes for a next page without a second COUNT query.
      // Every filter but the kind and the cursor: the kind strip's counts
      // are taken over this, so each option says what picking it would show.
      const scoped = sql`${PUBLISHED}
          AND (${topic ?? null}::text IS NULL OR a.topic = ${topic ?? null}::text)
          AND (${from ?? null}::date IS NULL OR a.published_at >= ${from ?? null}::date)
          AND (${to ?? null}::date IS NULL
               OR a.published_at < (${to ?? null}::date + INTERVAL '1 day'))`;
      // Overlap, not containment: an article tagged MANGA+ANIME matches a
      // reader filtering for either, and a reader filtering for both wants the
      // union of the two, not only the articles tagged with both.
      const kindMatch =
        kinds.length > 0
          ? sql`AND a.kinds && ARRAY[${sql.join(
              kinds.map((value) => sql`${value}`),
              sql`, `,
            )}]::text[]`
          : sql``;

      const rows = await db.execute(sql`
        SELECT ${SUMMARY_COLUMNS}
        FROM news_article a
        WHERE ${scoped}
          ${kindMatch}
          AND (${after?.publishedAt ?? null}::timestamptz IS NULL
               OR (a.published_at, a.id)
                  < (${after?.publishedAt ?? null}::timestamptz, ${after?.id ?? null}::uuid))
        ORDER BY a.published_at DESC, a.id DESC
        LIMIT ${limit + 1}
      `);

      const page = [...rows];
      const hasMore = page.length > limit;
      const articles = page.slice(0, limit).map(toSummary);
      const last = articles.at(-1);
      const nextCursor =
        hasMore && last ? encodeNewsCursor({ publishedAt: last.publishedAt, id: last.id }) : null;
      // Counted once per feed, on its first page; later pages would only
      // repeat the same two aggregates.
      if (cursor) return { articles, nextCursor };

      const [totals, perKind] = await Promise.all([
        db.execute(sql`
          SELECT count(*)::int AS any_kind,
                 count(*) FILTER (WHERE TRUE ${kindMatch})::int AS total
          FROM news_article a
          WHERE ${scoped}
        `),
        db.execute(sql`
          SELECT k AS kind, count(*)::int AS count
          FROM news_article a, unnest(a.kinds) AS k
          WHERE ${scoped}
          GROUP BY k
        `),
      ]);
      const counts: Record<string, number> = {};
      for (const row of perKind) counts[row.kind as string] = row.count as number;
      return {
        articles,
        nextCursor,
        facets: {
          total: (totals[0]?.total as number | undefined) ?? 0,
          anyKind: (totals[0]?.any_kind as number | undefined) ?? 0,
          kinds: counts,
        },
      };
    },
  );

  app.get(
    '/news/by-media',
    {
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: {
        tags: ['news'],
        querystring: NewsByMediaQuerySchema,
        // Same envelope as the feed so one client parser serves both; the cursor
        // is always null because this block never pages.
        response: { 200: NewsListResponseSchema, 503: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });

      const { id, limit } = request.query;
      const rows = await db.execute(sql`
        SELECT ${SUMMARY_COLUMNS}
        FROM news_article a
        JOIN news_article_media m ON m.article_id = a.id AND m.media_id = ${id}
        WHERE ${PUBLISHED}
        ORDER BY a.published_at DESC, a.id DESC
        LIMIT ${limit}
      `);
      // One article can link a work twice (subject *and* mentioned), which the
      // join would duplicate — dedupe on id rather than DISTINCT so the ordering
      // stays index-served.
      const seen = new Set<string>();
      const articles: NewsArticleSummary[] = [];
      for (const row of rows) {
        const summary = toSummary(row);
        if (seen.has(summary.id)) continue;
        seen.add(summary.id);
        articles.push(summary);
      }
      return { articles, nextCursor: null };
    },
  );

  app.get(
    '/news/:slug',
    {
      schema: {
        tags: ['news'],
        params: z.object({ slug: z.string().min(1).max(300) }),
        response: { 200: NewsArticleSchema, 404: ApiErrorSchema, 503: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });

      const [article] = [
        ...(await db.execute(sql`
          SELECT ${SUMMARY_COLUMNS}, a.body
          FROM news_article a
          WHERE a.slug = ${request.params.slug} AND ${PUBLISHED}
        `)),
      ];
      // Unpublished and non-existent answer alike: a draft's slug must not be
      // probeable from the public route.
      if (!article) return reply.status(404).send({ error: 'article not found' });

      const articleId = article.id as string;
      const [sourceRows, mediaRows] = await Promise.all([
        db.execute(sql`
          SELECT url, outlet, title, published_at
          FROM news_article_source
          WHERE article_id = ${articleId}
          ORDER BY published_at DESC NULLS LAST, url ASC
        `),
        // Works are inlined in full slim form so an instance can materialize one
        // it has never seen (ADR-0005), the same way relation targets are.
        // Tombstoned works drop out via the join, as everywhere else.
        db.execute(sql`
          SELECT t.id, t.kind, t.title, t.synonyms, t.year, t.status, t.genres,
                 t.part_count, t.season_number, t.external_ids, t.metadata, t.description,
                 t.cover_url, t.banner_url, t.runtime_minutes, m.role
          FROM news_article_media m
          JOIN catalog_media t ON t.id = m.media_id AND t.deleted_at IS NULL
          WHERE m.article_id = ${articleId}
          ORDER BY m.role ASC, t.year ASC NULLS LAST, t.title ASC
        `),
      ]);

      const sources: NewsSourceRef[] = [...sourceRows].map((row) => ({
        url: row.url as string,
        outlet: row.outlet as string,
        title: row.title as string,
        publishedAt: row.published_at ? toIso(row.published_at) : null,
      }));

      const media: NewsMediaRef[] = [...mediaRows].map((row) => ({
        id: row.id as string,
        kind: row.kind as NewsMediaRef['kind'],
        title: row.title as string,
        synonyms: row.synonyms as string[],
        year: row.year as number | null,
        status: row.status as NewsMediaRef['status'],
        genres: row.genres as string[],
        partCount: row.part_count as number | null,
        seasonNumber: row.season_number as number | null,
        externalIds: row.external_ids as ExternalIds,
        metadata: (row.metadata as Record<string, unknown> | null) ?? {},
        description: row.description as string | null,
        coverUrl: row.cover_url as string | null,
        bannerUrl: (row.banner_url as string | null) ?? null,
        runtimeMinutes: (row.runtime_minutes as number | null) ?? null,
        role: row.role as NewsMediaRef['role'],
      }));

      const full: NewsArticle = {
        ...toSummary(article),
        body: article.body as string,
        sources,
        media,
      };
      return full;
    },
  );
};
