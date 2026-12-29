import { discordLink, steamLink } from '@trackt/db';
import { discordProfile, withoutLegacyDiscord } from './discord.js';
import { APIError } from 'better-auth/api';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { profileLayouts, users } from '@trackt/db';
import {
  ProfileLayoutSchema,
  ApiErrorSchema,
  AvatarResponseSchema,
  DeleteAccountBodySchema,
  DeleteAccountResponseSchema,
  PROFILE_IN_PROGRESS_LIMIT,
  ProfileSummarySchema,
  PreferredKindsSchema,
  UpdateProfileBodySchema,
} from '@trackt/shared';
import { countFriends, countIncomingRequests } from '../../lib/friends.js';
import {
  loadActivity,
  loadFavorites,
  loadPreferredKinds,
  loadInProgress,
  loadProfileStats,
  loadTaste,
} from '../../lib/me.js';
import { getSessionUser, toWebHeaders } from '../../lib/session.js';
import { removeStoredUpload, storeUploadedImage } from '../../lib/uploads.js';

/**
 * Own-profile summary and edits (PRD §3.4): identity, tracking stats, ranked
 * favourites, recent activity, plus name/bio updates and avatar upload.
 * Badges wait for the v1.x social layer; the public counterpart lives at
 * `GET /v1/users/:username/profile` (`routes/v1/users.ts`, ADR-0006 phase 3).
 */

const ACTIVITY_LIMIT = 10;

export const profileRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/me/preferred-kinds',
    {
      schema: {
        response: {
          200: PreferredKindsSchema.nullable(),
          401: ApiErrorSchema,
          503: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });
      reply.header('cache-control', 'private, no-store');
      return loadPreferredKinds(db, user.id);
    },
  );

  app.get(
    '/me/profile',
    {
      schema: {
        tags: ['tracking'],
        response: {
          200: ProfileSummarySchema,
          401: ApiErrorSchema,
          503: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });

      const [account] = await db
        .select({
          name: users.name,
          username: users.displayUsername,
          bio: users.bio,
          preferredKinds: users.preferredKinds,
          image: users.image,
          discord: discordLink,
          steam: steamLink,
          socialLinks: users.socialLinks,
          hiddenSocialLinks: users.hiddenSocialLinks,
          layout: profileLayouts.layout,
          createdAt: users.createdAt,
        })
        .from(users)
        .leftJoin(discordLink, eq(users.id, discordLink.userId))
        .leftJoin(steamLink, eq(users.id, steamLink.userId))
        .leftJoin(profileLayouts, eq(users.id, profileLayouts.userId))
        .where(eq(users.id, user.id));

      const [favorites, stats, activity, inProgress, taste, friendCount, incomingRequestCount] =
        await Promise.all([
          loadFavorites(db, user.id),
          loadProfileStats(db, user.id),
          loadActivity(db, user.id, ACTIVITY_LIMIT),
          loadInProgress(db, user.id, PROFILE_IN_PROGRESS_LIMIT),
          loadTaste(db, user.id),
          countFriends(db, user.id),
          countIncomingRequests(db, user.id),
        ]);

      return {
        layout: ProfileLayoutSchema.safeParse(account?.layout).data,
        user: {
          name: account?.name ?? user.name,
          username: account?.username ?? user.name,
          bio: account?.bio ?? null,
          preferredKinds: account?.preferredKinds ?? null,
          image: account?.image ?? null,
          steam: account?.steam?.visible
            ? {
                steamId: account.steam.steamId,
                name: account.steam.name,
                avatarUrl: account.steam.avatarUrl,
              }
            : undefined,
          discord: account?.discord?.visible ? discordProfile(account.discord) : undefined,
          socialLinks: withoutLegacyDiscord(account?.socialLinks, !!account?.steam),
          hiddenSocialLinks: withoutLegacyDiscord(account?.hiddenSocialLinks, !!account?.steam),
          joinedAt: (account?.createdAt ?? new Date()).toISOString(),
        },
        stats: { ...stats, friendCount, incomingRequestCount },
        favorites,
        activity,
        inProgress: inProgress.entries,
        inProgressCount: inProgress.total,
        taste,
      };
    },
  );

  app.patch(
    '/me/profile',
    {
      schema: {
        tags: ['tracking'],
        body: UpdateProfileBodySchema,
        response: {
          200: UpdateProfileBodySchema,
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          503: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });

      const { layout, discordVisible, steamVisible, ...fields } = request.body;
      const hasFields = Object.keys(fields).length > 0;
      if (!layout && !hasFields && discordVisible === undefined && steamVisible === undefined)
        return reply.status(400).send({ error: 'nothing to update' });
      await db.transaction(async (tx) => {
        if (hasFields) await tx.update(users).set(fields).where(eq(users.id, user.id));
        if (steamVisible !== undefined)
          await tx
            .update(steamLink)
            .set({ visible: steamVisible })
            .where(eq(steamLink.userId, user.id));
        if (discordVisible !== undefined)
          await tx
            .update(discordLink)
            .set({ visible: discordVisible })
            .where(and(eq(discordLink.userId, user.id), isNotNull(discordLink.oauthAccountId)));
        if (layout)
          await tx
            .insert(profileLayouts)
            .values({ userId: user.id, layout })
            .onConflictDoUpdate({ target: profileLayouts.userId, set: { layout } });
      });
      return request.body;
    },
  );

  app.post(
    '/me/avatar',
    {
      schema: {
        tags: ['tracking'],
        // Multipart body — validated by hand below, not by the zod serializer.
        response: {
          200: AvatarResponseSchema,
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          503: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });

      const stored = await storeUploadedImage(
        request,
        app.deps.env.UPLOADS_DIR,
        'avatars',
        user.id,
      );
      if (stored.error !== undefined) return reply.status(400).send({ error: stored.error });
      const image = stored.publicPath;

      const [previous] = await db
        .select({ image: users.image })
        .from(users)
        .where(eq(users.id, user.id));
      await db.update(users).set({ image }).where(eq(users.id, user.id));
      await removeStoredUpload(app.deps.env.UPLOADS_DIR, 'avatars', previous?.image ?? null);
      return { image };
    },
  );

  app.delete(
    '/me/avatar',
    {
      schema: {
        tags: ['tracking'],
        response: {
          200: AvatarResponseSchema,
          401: ApiErrorSchema,
          503: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });

      const [previous] = await db
        .select({ image: users.image })
        .from(users)
        .where(eq(users.id, user.id));
      await db.update(users).set({ image: null }).where(eq(users.id, user.id));
      await removeStoredUpload(app.deps.env.UPLOADS_DIR, 'avatars', previous?.image ?? null);
      return { image: null };
    },
  );

  /**
   * Account deletion (mobile plan, phase 5, and PRD §1's portability principle
   * read the other way round: an instance you can export from but can never
   * leave is not self-hosting). Required for App Store submission.
   *
   * Delegated to better-auth rather than deleting the row here. It owns the two
   * things this must not get wrong — verifying the password against the
   * credential account, and revoking every live session — and it runs the
   * `beforeDelete` hook in `auth.ts` that takes the avatar file off disk on the
   * way past. Everything else goes with the user row through
   * `onDelete: 'cascade'`.
   *
   * Wrapped in `/v1` rather than pointed at `POST /api/auth/delete-user`
   * directly because the clients only speak to `/api/v1/*`: one prefix, one
   * session header, one error shape, and one entry in the OpenAPI document.
   */
  app.delete(
    '/me',
    {
      schema: {
        tags: ['tracking'],
        body: DeleteAccountBodySchema,
        response: {
          200: DeleteAccountResponseSchema,
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          503: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const auth = app.deps.auth;
      if (!auth) return reply.status(503).send({ error: 'authentication unavailable' });
      const user = await getSessionUser(app, request);
      if (!user) return reply.status(401).send({ error: 'authentication required' });

      try {
        await auth.api.deleteUser({
          body: { password: request.body.password },
          headers: toWebHeaders(request),
        });
      } catch (error) {
        // The expected failure is a wrong password, which better-auth raises as
        // a 400. Anything else is ours, and the error handler should see it.
        if (error instanceof APIError && error.statusCode === 400) {
          return reply.status(400).send({ error: 'password is incorrect' });
        }
        throw error;
      }

      return { deleted: true as const };
    },
  );
};
