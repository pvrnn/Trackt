import { randomBytes } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import { steamLink, steamState, users, type Db } from '@trackt/db';
import { ApiErrorSchema, SteamProfileSchema, SteamStatusSchema } from '@trackt/shared';
import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { getSessionUser } from '../../lib/session.js';

const endpoint = 'https://steamcommunity.com/openid/login';
const namespace = 'http://specs.openid.net/auth/2.0';
const identifier = namespace + '/identifier_select';

export async function fetchSteamProfile(key: string, id: string) {
  const url = new URL('https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/');
  url.search = new URLSearchParams({ key, steamids: id }).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: 'error' });
  if (!response.ok) throw new Error('Steam profile unavailable');
  const data = z
    .object({
      response: z.object({
        players: z.array(
          z.object({ steamid: z.string(), personaname: z.string(), avatarfull: z.string() }),
        ),
      }),
    })
    .parse(await response.json());
  const player = data.response.players.find((p) => p.steamid === id);
  if (!player) throw new Error('Steam profile missing');
  return SteamProfileSchema.parse({
    steamId: id,
    name: player.personaname,
    avatarUrl: player.avatarfull,
  });
}

export async function verifySteamAssertion(query: URLSearchParams, returnTo: string) {
  const claimed = query.get('openid.claimed_id') ?? '';
  const id = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/.exec(claimed)?.[1];
  const signed = new Set(query.get('openid.signed')?.split(','));
  if (
    !id ||
    query.get('openid.mode') !== 'id_res' ||
    query.get('openid.ns') !== namespace ||
    query.get('openid.op_endpoint') !== endpoint ||
    query.get('openid.identity') !== claimed ||
    query.get('openid.return_to') !== returnTo ||
    !['op_endpoint', 'claimed_id', 'identity', 'return_to', 'response_nonce', 'assoc_handle'].every(
      (k) => signed.has(k),
    )
  )
    throw new Error('Invalid Steam assertion');
  const body = new URLSearchParams();
  for (const [key, value] of query) if (key.startsWith('openid.')) body.append(key, value);
  body.set('openid.mode', 'check_authentication');
  const response = await fetch(endpoint, {
    method: 'POST',
    body,
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
  });
  if (!response.ok || !(await response.text()).split(/\r?\n/).includes('is_valid:true'))
    throw new Error('Steam authentication failed');
  return id;
}

export async function syncSteamProfiles(db: Db, key: string) {
  const rows = await db.select().from(steamLink);
  for (const row of rows) {
    if (Date.now() - row.syncedAt.getTime() < 3600000) continue;
    try {
      const profile = await fetchSteamProfile(key, row.steamId);
      await db
        .update(steamLink)
        .set({ ...profile, syncedAt: new Date() })
        .where(and(eq(steamLink.userId, row.userId), eq(steamLink.steamId, row.steamId)));
    } catch {
      /* Retry on the next sync. */
    }
  }
}

export const steamRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db, env } = app.deps;
  const origin = new URL(env.APP_URL).origin;
  const callback = (state: string) => origin + '/api/v1/me/steam/callback?state=' + state;
  app.get(
    '/me/steam',
    { schema: { response: { 200: SteamStatusSchema, 401: ApiErrorSchema, 503: ApiErrorSchema } } },
    async (request, reply) => {
      const user = await getSessionUser(app, request);
      if (!user || !db) return reply.code(401).send({ error: 'authentication required' });
      const [row] = await db.select().from(steamLink).where(eq(steamLink.userId, user.id));
      return { enabled: !!env.STEAM_API_KEY, linked: row ?? null };
    },
  );
  app.post('/me/steam/connect', async (request, reply) => {
    const user = await getSessionUser(app, request);
    if (!user || !db) return reply.code(401).send({ error: 'authentication required' });
    if (!env.STEAM_API_KEY) return reply.code(503).send();
    const state = randomBytes(32).toString('hex');
    const pending = { userId: user.id, state, expiresAt: new Date(Date.now() + 10 * 60000) };
    await db
      .insert(steamState)
      .values(pending)
      .onConflictDoUpdate({ target: steamState.userId, set: pending });
    const url = new URL(endpoint);
    url.search = new URLSearchParams({
      'openid.ns': namespace,
      'openid.mode': 'checkid_setup',
      'openid.return_to': callback(state),
      'openid.realm': origin + '/',
      'openid.identity': identifier,
      'openid.claimed_id': identifier,
    }).toString();
    return { url: url.href };
  });
  app.get('/me/steam/callback', async (request, reply) => {
    const user = await getSessionUser(app, request);
    if (!user || !db || !env.STEAM_API_KEY) return reply.code(401).send();
    const [account] = await db
      .select({ username: users.username })
      .from(users)
      .where(eq(users.id, user.id));
    const destination =
      origin + '/users/' + encodeURIComponent(account?.username ?? '') + '?steam=';
    try {
      const query = new URL(request.url, origin).searchParams;
      const state = query.get('state') ?? '';
      const [pending] = await db
        .delete(steamState)
        .where(
          and(
            eq(steamState.userId, user.id),
            eq(steamState.state, state),
            gt(steamState.expiresAt, new Date()),
          ),
        )
        .returning();
      if (!pending) throw new Error('Expired Steam state');
      const id = await verifySteamAssertion(query, callback(state));
      const profile = await fetchSteamProfile(env.STEAM_API_KEY, id);
      await db
        .insert(steamLink)
        .values({ userId: user.id, ...profile })
        .onConflictDoUpdate({
          target: steamLink.userId,
          set: { ...profile, visible: false, syncedAt: new Date() },
        });
      return reply.redirect(destination + 'linked');
    } catch {
      return reply.redirect(destination + 'error');
    }
  });
  app.delete('/me/steam', async (request, reply) => {
    const user = await getSessionUser(app, request);
    if (!user || !db) return reply.code(401).send({ error: 'authentication required' });
    await db.delete(steamState).where(eq(steamState.userId, user.id));
    await db.delete(steamLink).where(eq(steamLink.userId, user.id));
    return reply.code(204).send();
  });
};
