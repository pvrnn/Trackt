import { discordLink, steamLink } from '@trackt/db';
import { discordProfile, withoutLegacyDiscord } from './discord.js';
import { desc, eq, and, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { profileLayouts, users, userTrophy } from '@trackt/db';
import {
  ProfileLayoutSchema,
  TROPHY_IDS,
  TROPHY_TIER_POINTS,
  trophyDefinition,
  TrophyIdSchema,
  ApiErrorSchema,
  HistoryPageSchema,
  HistoryQuerySchema,
  PROFILE_BADGE_LIMIT,
  PROFILE_IN_PROGRESS_LIMIT,
  ProfileGraphSchema,
  PublicProfileSchema,
  UserSearchQuerySchema,
  UserSearchResultSchema,
  decodeHistoryCursor,
} from '@trackt/shared';
import { countFriends, friendStateFor, loadFriendshipRow, searchUsers } from '../../lib/friends.js';
import { requireFlag } from '../../lib/flags.js';
import { loadHistory } from '../../lib/history.js';
import {
  loadActivity,
  loadFavorites,
  loadInProgress,
  loadProfileStats,
  loadTaste,
} from '../../lib/me.js';
import { loadProfileGraph } from '../../lib/profile-graph.js';
import { getSessionUser } from '../../lib/session.js';

const PUBLIC_ACTIVITY_LIMIT = 10;

/**
 * User discovery for friend requests. Separate from `/v1/search` (catalog
 * search, ADR-0002) — this is trgm over `user`, no catalog round-trip.
 * Session-required: unlike the public profile below, enumerating handles
 * anonymously isn't a surface we want to open yet.
 */
export const userRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/users/search',
    {
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: {
        tags: ['friends'],
        querystring: UserSearchQuerySchema,
        response: {
          200: z.array(UserSearchResultSchema),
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
      return searchUsers(db, request.query.q, request.query.limit, user.id);
    },
  );

  app.get(
    '/users/:username/profile',
    {
      schema: {
        tags: ['friends'],
        params: z.object({ username: z.string().min(1) }),
        response: {
          200: PublicProfileSchema,
          404: ApiErrorSchema,
          503: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });
      // Optional session (ADR-0006 point 3): a public profile is
      // anonymous-readable, unlike /users/search above.
      const viewer = await getSessionUser(app, request);

      const [account] = await db
        .select({
          id: users.id,
          name: users.name,
          username: users.displayUsername,
          bio: users.bio,
          image: users.image,
          discord: discordLink,
          steam: steamLink,
          socialLinks: users.socialLinks,
          layout: profileLayouts.layout,
          createdAt: users.createdAt,
        })
        .from(users)
        .leftJoin(discordLink, eq(users.id, discordLink.userId))
        .leftJoin(steamLink, eq(users.id, steamLink.userId))
        .leftJoin(profileLayouts, eq(users.id, profileLayouts.userId))
        .where(eq(users.username, request.params.username.toLowerCase()));
      if (!account) return reply.status(404).send({ error: 'user not found' });

      const [favorites, stats, activity, inProgress, taste, friendCount, friendState] =
        await Promise.all([
          loadFavorites(db, account.id),
          loadProfileStats(db, account.id),
          loadActivity(db, account.id, PUBLIC_ACTIVITY_LIMIT),
          loadInProgress(db, account.id, PROFILE_IN_PROGRESS_LIMIT),
          loadTaste(db, account.id),
          countFriends(db, account.id),
          viewer === null
            ? Promise.resolve('none' as const)
            : viewer.id === account.id
              ? Promise.resolve('self' as const)
              : loadFriendshipRow(db, viewer.id, account.id).then((row) =>
                  friendStateFor(row, viewer.id),
                ),
        ]);

      const layout = ProfileLayoutSchema.safeParse(account.layout).data;
      const badges =
        layout && !layout.tiles.some((tile) => tile.kind === 'trophies')
          ? []
          : await db
              .select({ id: userTrophy.trophyId })
              .from(userTrophy)
              .where(
                and(eq(userTrophy.userId, account.id), inArray(userTrophy.trophyId, TROPHY_IDS)),
              )
              .orderBy(desc(userTrophy.unlockedAt), userTrophy.trophyId)
              .limit(TROPHY_IDS.length);
      const earned = badges.map((row) => TrophyIdSchema.parse(row.id));
      return {
        layout,
        badges: earned.slice(0, PROFILE_BADGE_LIMIT),
        trophySummary: earned.length
          ? {
              points: earned.reduce(
                (sum, id) => sum + TROPHY_TIER_POINTS[trophyDefinition(id).tier],
                0,
              ),
              unlocked: earned.length,
            }
          : undefined,
        userId: account.id,
        user: {
          name: account.name,
          username: account.username ?? account.name,
          bio: account.bio,
          image: account.image,
          steam: account?.steam?.visible
            ? {
                steamId: account.steam.steamId,
                name: account.steam.name,
                avatarUrl: account.steam.avatarUrl,
              }
            : undefined,
          discord: account?.discord?.visible ? discordProfile(account.discord) : undefined,
          socialLinks: withoutLegacyDiscord(account.socialLinks, !!account.steam),
          joinedAt: account.createdAt.toISOString(),
        },
        stats,
        favorites,
        activity,
        inProgress: inProgress.entries,
        inProgressCount: inProgress.total,
        taste,
        friendState,
        friendCount,
      };
    },
  );

  /**
   * Someone else's history. Same posture as the profile beside it: a page that
   * is reachable by handle is reachable anonymously (ADR-0006 point 3), and
   * nothing here is gated on friendship. `visibleMediaSql` inside `loadHistory`
   * still keeps pulled titles out of the answer.
   */
  app.get(
    '/users/:username/history',
    {
      schema: {
        tags: ['friends'],
        params: z.object({ username: z.string().min(1) }),
        querystring: HistoryQuerySchema,
        response: {
          200: HistoryPageSchema,
          400: ApiErrorSchema,
          404: ApiErrorSchema,
          503: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });

      const [account] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.username, request.params.username.toLowerCase()));
      if (!account) return reply.status(404).send({ error: 'user not found' });

      const cursor = request.query.cursor ? decodeHistoryCursor(request.query.cursor) : null;
      if (request.query.cursor && !cursor)
        return reply.status(400).send({ error: 'invalid cursor' });

      return loadHistory(db, account.id, request.query, cursor);
    },
  );

  /** The profile nebula: public like the profile and history beside it. */
  app.get(
    '/users/:username/graph',
    {
      preHandler: requireFlag('profile.graph'),
      schema: {
        tags: ['friends'],
        params: z.object({ username: z.string().min(1) }),
        response: {
          200: ProfileGraphSchema,
          404: ApiErrorSchema,
          503: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const db = app.deps.db;
      if (!db) return reply.status(503).send({ error: 'database unavailable' });

      const [account] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.username, request.params.username.toLowerCase()));
      if (!account) return reply.status(404).send({ error: 'user not found' });

      return loadProfileGraph(db, account.id);
    },
  );
};
