import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  ApiErrorSchema,
  CatalogRecommendationsQuerySchema,
  CatalogRecommendationsResponseSchema,
  type SlimMedia,
} from '@trackt/shared';
import { catalogMedia } from '../../db/index.js';

const IdSchema = z.uuid();

/**
 * Works the provider's users recommend from one work, most votes first. They are
 * suggestions, not edges (ADR-0004): the ids sit in the work's own metadata with
 * no foreign key, so a target that was pruned or tombstoned simply drops out.
 */
export const recommendationsRoutes: FastifyPluginAsyncZod = async (app) => {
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

      const { id, limit } = request.query;
      const [source] = await db
        .select({ metadata: catalogMedia.metadata })
        .from(catalogMedia)
        .where(and(eq(catalogMedia.id, id), isNull(catalogMedia.deletedAt)))
        .limit(1);
      const listed = source?.metadata.recommendations;
      // Postgres throws on a malformed uuid, and nothing validated this jsonb.
      const ids = (Array.isArray(listed) ? listed : []).filter(
        (value): value is string => IdSchema.safeParse(value).success && value !== id,
      );
      if (ids.length === 0) return { results: [] };

      const rows = await db
        .select()
        .from(catalogMedia)
        .where(and(inArray(catalogMedia.id, ids), isNull(catalogMedia.deletedAt)));
      const byId = new Map(rows.map((row) => [row.id, row]));
      const results = ids
        .flatMap((target): SlimMedia[] => {
          const row = byId.get(target);
          if (!row) return [];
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
      return { results };
    },
  );
};
