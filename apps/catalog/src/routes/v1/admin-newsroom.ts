import { desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  ApiErrorSchema,
  NewsroomRunFinishSchema,
  NewsroomRunSchema,
  NewsroomRunStartSchema,
  NewsroomRunsQuerySchema,
  NewsroomRunsResponseSchema,
  type NewsroomRun,
} from '@trackt/shared';
import { newsroomRun } from '../../db/index.js';
import { requireAdmin } from '../../lib/admin-auth.js';

type RunRow = typeof newsroomRun.$inferSelect;

function toRun(row: RunRow): NewsroomRun {
  return {
    id: row.id,
    status: row.status,
    model: row.model,
    dryRun: row.dryRun,
    summary: row.summary,
    stories: row.stories,
    error: row.error,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}

/** The newsroom agent's run history, written by the agent and read by the operator. */
export const adminNewsroomRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/admin/newsroom/runs',
    {
      schema: {
        tags: ['admin'],
        querystring: NewsroomRunsQuerySchema,
        response: { 200: NewsroomRunsResponseSchema, 401: ApiErrorSchema, 503: ApiErrorSchema },
      },
      preHandler: requireAdmin,
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const rows = await db
        .select()
        .from(newsroomRun)
        .orderBy(desc(newsroomRun.startedAt))
        .limit(request.query.limit);
      return { runs: rows.map(toRun) };
    },
  );

  app.post(
    '/admin/newsroom/runs',
    {
      schema: {
        tags: ['admin'],
        body: NewsroomRunStartSchema,
        response: { 200: NewsroomRunSchema, 401: ApiErrorSchema, 503: ApiErrorSchema },
      },
      preHandler: requireAdmin,
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const [row] = await db.insert(newsroomRun).values(request.body).returning();
      if (!row) return reply.status(503).send({ error: 'run insert returned no row' });
      return toRun(row);
    },
  );

  app.patch(
    '/admin/newsroom/runs/:id',
    {
      schema: {
        tags: ['admin'],
        params: z.object({ id: z.uuid() }),
        body: NewsroomRunFinishSchema,
        response: {
          200: NewsroomRunSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
          503: ApiErrorSchema,
        },
      },
      preHandler: requireAdmin,
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const { status, summary, stories, error } = request.body;
      const [row] = await db
        .update(newsroomRun)
        .set({ status, summary, stories, error, finishedAt: new Date() })
        .where(eq(newsroomRun.id, request.params.id))
        .returning();
      if (!row) return reply.status(404).send({ error: 'run not found' });
      return toRun(row);
    },
  );
};
