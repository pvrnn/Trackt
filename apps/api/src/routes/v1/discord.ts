import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  accounts,
  refreshPartyLinks,
  type Db,
  discordLink,
  findLinkCode,
  redeemLinkCode,
} from '@trackt/db';
import {
  ApiErrorSchema,
  DiscordVisibilitySchema,
  DiscordConfigSchema,
  DiscordLinkCodePreviewSchema,
  DiscordLinkCodeQuerySchema,
  DiscordLinkStatusSchema,
  LinkDiscordBodySchema,
  type DiscordLink,
} from '@trackt/shared';
import { getSessionUser } from '../../lib/session.js';

/**
 * Discord account linking. The bot's `/link` issues a one-time code and hands
 * it only to the Discord user; redeeming it here, signed in, proves the Trackt
 * side.
 */

export function withoutLegacyDiscord(links: Record<string, string> = {}, steamConnected = false) {
  const clean = { ...links };
  delete clean.discord;
  if (steamConnected) delete clean.steam;
  return clean;
}

export function discordProfile(row: typeof discordLink.$inferSelect | null | undefined) {
  if (!row?.oauthAccountId || !row.avatarUrl) return undefined;
  return {
    discordUserId: row.discordUserId,
    discordUsername: row.discordUsername,
    displayName: row.displayName,
    avatarUrl: row.avatarUrl,
  };
}

function toLink(row: typeof discordLink.$inferSelect): DiscordLink {
  return {
    discordUserId: row.discordUserId,
    discordUsername: row.discordUsername,
    ...(row.oauthAccountId ? { profile: discordProfile(row), visible: row.visible } : {}),
    linkedAt: row.linkedAt.toISOString(),
  };
}

async function currentLink(db: Db, row: typeof discordLink.$inferSelect) {
  if (!row.oauthAccountId) return toLink(row);
  const [credential] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(
      and(
        eq(accounts.userId, row.userId),
        eq(accounts.providerId, 'credential'),
        isNotNull(accounts.password),
      ),
    );
  return { ...toLink(row), canUnlink: !!credential };
}

export const discordRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get('/discord/config', { schema: { response: { 200: DiscordConfigSchema } } }, async () => ({
    enabled: Boolean(
      app.deps.auth && app.deps.env.DISCORD_APPLICATION_ID && app.deps.env.DISCORD_CLIENT_SECRET,
    ),
  }));

  app.patch(
    '/me/discord',
    {
      schema: {
        body: DiscordVisibilitySchema,
        response: {
          200: DiscordLinkStatusSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
          503: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });
      const [row] = await db
        .update(discordLink)
        .set({ visible: request.body.visible })
        .where(and(eq(discordLink.userId, user.id), isNotNull(discordLink.oauthAccountId)))
        .returning();
      if (!row) return reply.status(404).send({ error: 'Discord login not linked' });
      return { linked: await currentLink(db, row) };
    },
  );

  app.get(
    '/me/discord',
    {
      schema: {
        tags: ['discord'],
        response: { 200: DiscordLinkStatusSchema, 401: ApiErrorSchema, 503: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });
      const [row] = await db.select().from(discordLink).where(eq(discordLink.userId, user.id));
      return { linked: row ? await currentLink(db, row) : null };
    },
  );

  app.get(
    '/me/discord/link-code',
    {
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: {
        tags: ['discord'],
        querystring: DiscordLinkCodeQuerySchema,
        response: {
          200: DiscordLinkCodePreviewSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
          503: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });
      const pending = await findLinkCode(db, request.query.code);
      if (!pending) return reply.status(404).send({ error: 'link code not found or expired' });
      return {
        discordUsername: pending.discordUsername,
        expiresAt: pending.expiresAt.toISOString(),
      };
    },
  );

  app.post(
    '/me/discord/link',
    {
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: {
        tags: ['discord'],
        body: LinkDiscordBodySchema,
        response: {
          200: DiscordLinkStatusSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
          503: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });
      const link = await redeemLinkCode(db, user.id, request.body.code);
      if (!link) return reply.status(404).send({ error: 'link code not found or expired' });
      return { linked: toLink(link) };
    },
  );

  app.delete(
    '/me/discord',
    {
      schema: {
        tags: ['discord'],
        response: { 204: z.null(), 401: ApiErrorSchema, 409: ApiErrorSchema, 503: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });
      const [login] = await db
        .select({ id: discordLink.oauthAccountId })
        .from(discordLink)
        .where(eq(discordLink.userId, user.id));
      if (login?.id)
        return reply.status(409).send({ error: 'Manage this login through your Trackt profile' });
      await db.transaction(async (tx) => {
        const removed = await tx
          .delete(discordLink)
          .where(and(eq(discordLink.userId, user.id), isNull(discordLink.oauthAccountId)))
          .returning({ id: discordLink.discordUserId });
        await refreshPartyLinks(
          tx,
          removed.map((row) => row.id),
        );
      });
      return reply.status(204).send(null);
    },
  );
};
