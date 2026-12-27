import { AsyncLocalStorage } from 'node:async_hooks';
import { and, eq, isNotNull, lt, or } from 'drizzle-orm';
import { discord, type DiscordProfile } from 'better-auth/social-providers';
import { accounts, discordLink, refreshPartyLinks, users, type Db } from '@trackt/db';
import type { Env } from '@trackt/shared';
import { isDisposableEmail } from '@trackt/shared/disposable-email';
import type { Auth } from '../auth.js';

function identity(profile: DiscordProfile) {
  return {
    discordUserId: profile.id,
    discordUsername: profile.username,
    displayName: profile.global_name,
    avatarUrl: profile.image_url,
    syncedAt: new Date(),
  };
}

// The account hook receives only tokens and IDs. Keep the provider's profile scoped to this callback.
export const discordCallback = new AsyncLocalStorage<{ profile?: ReturnType<typeof identity> }>();

export function discordProvider(env: Env, db: Db) {
  const { DISCORD_APPLICATION_ID: clientId, DISCORD_CLIENT_SECRET: clientSecret } = env;
  if (!clientId || !clientSecret) return {};
  return {
    discord: {
      clientId,
      clientSecret,
      prompt: 'consent' as const,
      async mapProfileToUser(profile: DiscordProfile) {
        if (!profile.verified || !profile.email || isDisposableEmail(profile.email)) {
          return { email: '', emailVerified: false };
        }

        const [existing] = await db
          .select({ userId: accounts.userId })
          .from(accounts)
          .where(and(eq(accounts.providerId, 'discord'), eq(accounts.accountId, profile.id)));
        const [owner] = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, profile.email.toLowerCase()));
        const conflicts = await db
          .select()
          .from(discordLink)
          .where(
            or(
              eq(discordLink.discordUserId, profile.id),
              owner ? eq(discordLink.userId, owner.id) : undefined,
            ),
          );
        if (
          !existing &&
          conflicts.some(
            (conflict) => conflict.userId !== owner?.id || conflict.discordUserId !== profile.id,
          )
        ) {
          return { email: '', emailVerified: false };
        }
        const callback = discordCallback.getStore();
        if (callback) callback.profile = identity(profile);
        const base = profile.username
          .toLowerCase()
          .replace(/[^a-z0-9_.]/g, '')
          .slice(0, 30);
        const [taken] = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.username, base));
        const username =
          taken || base.length < 3 || /^\.+$/.test(base)
            ? `${base.slice(0, 21) || 'user'}_${crypto.randomUUID().slice(0, 8)}`
            : base;
        return { username, displayUsername: username, image: profile.image_url };
      },
    },
  };
}

export function discordHooks(db: Db) {
  async function saveProfile(account: {
    id: string;
    providerId: string;
    accountId: string;
    userId: string;
  }) {
    const profile = discordCallback.getStore()?.profile;
    if (account.providerId !== 'discord' || profile?.discordUserId !== account.accountId) return;
    const fields = { ...profile, oauthAccountId: account.id };
    await db
      .insert(discordLink)
      .values({ ...fields, userId: account.userId })
      .onConflictDoUpdate({
        target: discordLink.userId,
        set: fields,
        setWhere: eq(discordLink.discordUserId, account.accountId),
      });
  }
  return {
    account: {
      create: {
        after: async (account: Parameters<typeof saveProfile>[0]) => {
          await saveProfile(account);
          if (account.providerId === 'discord') await refreshPartyLinks(db, [account.accountId]);
        },
      },
      update: { after: saveProfile },
    },
  };
}

export async function syncDiscordProfiles(db: Db, auth: Auth, env: Env) {
  const { DISCORD_APPLICATION_ID: clientId, DISCORD_CLIENT_SECRET: clientSecret } = env;
  if (!clientId || !clientSecret) return;
  const provider = discord({ clientId, clientSecret });
  const cutoff = new Date(Date.now() - 3600_000);
  const links = await db
    .select()
    .from(discordLink)
    .where(and(isNotNull(discordLink.oauthAccountId), lt(discordLink.syncedAt, cutoff)))
    .orderBy(discordLink.syncedAt)
    .limit(30);
  for (const link of links) {
    if (!link.oauthAccountId) continue;
    const match = eq(discordLink.oauthAccountId, link.oauthAccountId);
    // Claim before refreshing so replicas cannot rotate the same refresh token together.
    const [claimed] = await db
      .update(discordLink)
      .set({ syncedAt: new Date() })
      .where(and(match, lt(discordLink.syncedAt, cutoff)))
      .returning({ id: discordLink.userId });
    if (!claimed) continue;
    try {
      const token = await auth.api.getAccessToken({
        body: {
          providerId: 'discord',
          userId: link.userId,
          accountId: link.discordUserId,
        },
      });
      const result = await provider.getUserInfo(token);
      if (result?.data.id === link.discordUserId) {
        await db.update(discordLink).set(identity(result.data)).where(match);
      }
    } catch {
      // Keep the last known profile when authorization expires or Discord is down.
      continue;
    }
  }
}
