import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { adminRoutes } from './admin.js';
import { adminNewsRoutes } from './admin-news.js';
import { adminNewsroomRoutes } from './admin-newsroom.js';
import { catalogRoutes } from './catalog.js';
import { feedbackRoutes } from './feedback.js';
import { newsRoutes } from './news.js';
import { catalogPicksRoutes } from './picks.js';
import { recommendationsRoutes } from './recommendations.js';
import { relationsRoutes } from './relations.js';
import { searchRoutes } from './search.js';

export const v1Routes: FastifyPluginAsyncZod = async (app) => {
  await app.register(catalogRoutes);
  await app.register(searchRoutes);
  await app.register(relationsRoutes);
  await app.register(recommendationsRoutes);
  await app.register(catalogPicksRoutes);
  await app.register(newsRoutes);
  await app.register(feedbackRoutes);
  await app.register(adminRoutes);
  await app.register(adminNewsRoutes);
  await app.register(adminNewsroomRoutes);
};
