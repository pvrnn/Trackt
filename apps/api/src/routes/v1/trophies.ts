import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  ApiErrorSchema,
  LeaderboardQuerySchema,
  LeaderboardSchema,
  TrophyCabinetSchema,
} from '@trackt/shared';
import { loadCabinet, loadLeaderboard } from '../../lib/trophies.js';
import { getSessionUser } from '../../lib/session.js';

export const trophyRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/me/trophies',
    {
      schema: {
        tags: ['tracking'],
        response: { 200: TrophyCabinetSchema, 401: ApiErrorSchema, 503: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });
      return loadCabinet(db, user.id);
    },
  );

  app.get(
    '/me/trophies/leaderboard',
    {
      schema: {
        tags: ['tracking'],
        querystring: LeaderboardQuerySchema,
        response: { 200: LeaderboardSchema, 401: ApiErrorSchema, 503: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });
      return loadLeaderboard(db, user.id, request.query.period);
    },
  );
};
