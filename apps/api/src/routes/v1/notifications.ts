import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  ApiErrorSchema,
  MarkNotificationsReadBodySchema,
  NotificationListSchema,
} from '@trackt/shared';
import { loadNotifications, markNotificationsRead } from '../../lib/notifications.js';
import { getSessionUser } from '../../lib/session.js';

export const notificationRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/me/notifications',
    {
      // Every page's bell polls this, and it fans out to the catalog for news.
      config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
      schema: {
        tags: ['notifications'],
        response: { 200: NotificationListSchema, 401: ApiErrorSchema, 503: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });
      return loadNotifications(db, user.id, app.deps.env.CATALOG_URL, {
        timeoutMs: app.deps.env.CATALOG_NEWS_TIMEOUT_MS,
        logger: request.log,
      });
    },
  );

  app.post(
    '/me/notifications/read',
    {
      schema: {
        tags: ['notifications'],
        body: MarkNotificationsReadBodySchema,
        response: { 204: z.null(), 401: ApiErrorSchema, 503: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });
      await markNotificationsRead(db, user.id, request.body.ids);
      return reply.status(204).send(null);
    },
  );
};
