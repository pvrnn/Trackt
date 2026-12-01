import { createServer, type Server } from 'node:http';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createDb,
  importMatch,
  importRun,
  media,
  runMigrations,
  seedMedia,
  userMedia,
  type Db,
} from '@trackt/db';
import { loadEnv, type NotificationList } from '@trackt/shared';
import { createAuth } from '../src/auth.js';
import { buildApp, type App } from '../src/app.js';
import { clearNewsCache } from '../src/lib/news.js';

/**
 * Postgres-backed tests for the bell's list (own `trackt_notifications_test`
 * db, self-skips without Docker). News comes from a catalog stub, so what the
 * list holds does not depend on a dev catalog running.
 */

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL_NOTIFICATIONS ??
  'postgres://trackt:trackt@localhost:5432/trackt_notifications_test';

async function ensureTestDatabase(): Promise<boolean> {
  const adminUrl = new URL(TEST_DATABASE_URL);
  const testDbName = adminUrl.pathname.slice(1);
  adminUrl.pathname = '/trackt';
  const admin = postgres(adminUrl.href, { max: 1, connect_timeout: 3 });
  try {
    const exists = await admin`SELECT 1 FROM pg_database WHERE datname = ${testDbName}`;
    if (exists.length === 0) await admin.unsafe(`CREATE DATABASE "${testDbName}"`);
    return true;
  } catch (error) {
    if (process.env.CI_REQUIRE_DB) {
      throw new Error(`Postgres is unavailable but CI_REQUIRE_DB is set: ${String(error)}`, {
        cause: error,
      });
    }
    return false;
  } finally {
    await admin.end();
  }
}

const available = await ensureTestDatabase();

const recent = new Date(Date.now() - 2 * 3_600_000).toISOString();
const stale = new Date(Date.now() - 90 * 86_400_000).toISOString();

function article(id: string, slug: string, publishedAt: string) {
  return {
    id,
    slug,
    title: `${slug} headline`,
    dek: null,
    topic: 'renewal',
    kinds: ['series'],
    coverUrl: null,
    publishedAt,
  };
}

interface SignedUpUser {
  cookie: string;
  id: string;
  username: string;
}

describe.runIf(available)('notifications (postgres)', () => {
  let app: App;
  let db: Db;
  let server: Server;
  let newsRequests = 0;

  async function signUp(prefix: string): Promise<SignedUpUser> {
    const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const username = `${prefix}${stamp}`.slice(0, 20);
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: {
        name: `${prefix} Tester`,
        username,
        email: `${prefix}-${stamp}@example.com`,
        password: 'a-strong-password-1',
      },
    });
    expect(response.statusCode).toBe(200);
    const cookie = (response.headers['set-cookie'] as string[] | string | undefined)
      ?.toString()
      .split(';')[0] as string;
    return { cookie, id: response.json().user.id as string, username };
  }

  async function list(user: SignedUpUser): Promise<NotificationList> {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/me/notifications',
      headers: { cookie: user.cookie },
    });
    expect(response.statusCode).toBe(200);
    return response.json();
  }

  function markRead(user: SignedUpUser, ids: string[]) {
    return app.inject({
      method: 'POST',
      url: '/api/v1/me/notifications/read',
      headers: { cookie: user.cookie },
      payload: { ids },
    });
  }

  function befriend(from: SignedUpUser, to: SignedUpUser) {
    return app.inject({
      method: 'POST',
      url: '/api/v1/me/friends/requests',
      headers: { cookie: from.cookie },
      payload: { username: to.username },
    });
  }

  beforeAll(async () => {
    await runMigrations(TEST_DATABASE_URL);
    db = createDb(TEST_DATABASE_URL, { max: 1 });
    await seedMedia(db);
    server = createServer((req, res) => {
      const url = new URL(req.url!, 'http://localhost');
      newsRequests += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      const body =
        url.pathname === '/v1/news/by-media'
          ? {
              articles: [
                article('0f9c1b2a-3d4e-4f6a-8b9c-0d1e2f3a4b5c', 'fresh', recent),
                article('1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', 'old', stale),
              ],
              nextCursor: null,
            }
          : { articles: [], nextCursor: null };
      res.end(JSON.stringify(body));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    const env = loadEnv({
      NODE_ENV: 'test',
      LOG_LEVEL: 'error',
      AUTH_EMAIL_VERIFICATION: 'off',
      CATALOG_URL: `http://127.0.0.1:${address.port}`,
      CATALOG_NEWS_TIMEOUT_MS: '500',
    });
    app = await buildApp({ env, db, auth: createAuth(db, env) });
  });

  beforeEach(() => {
    clearNewsCache();
  });

  afterAll(async () => {
    server?.close();
    await app?.close();
  });

  it('requires a session', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/me/notifications' });
    expect(response.statusCode).toBe(401);
  });

  it('is empty for a new account, without asking the catalog', async () => {
    const before = newsRequests;
    const alice = await signUp('nalice');
    expect(await list(alice)).toEqual({ notifications: [], unread: 0 });
    expect(newsRequests).toBe(before);
  });

  it('shows an incoming request with titles in common, then settles it once accepted', async () => {
    const alice = await signUp('nreqa');
    const bob = await signUp('nreqb');
    const shared = await db.select({ id: media.id }).from(media).limit(2);
    await db.insert(userMedia).values(
      shared.flatMap((row) => [
        { userId: alice.id, mediaId: row.id, status: 'dropped' as const },
        { userId: bob.id, mediaId: row.id, status: 'dropped' as const },
      ]),
    );
    expect((await befriend(bob, alice)).statusCode).toBe(200);

    const pending = await list(alice);
    expect(pending.unread).toBe(1);
    expect(pending.notifications[0]).toMatchObject({
      kind: 'friend_request',
      read: false,
      accepted: false,
      titlesInCommon: 2,
      user: { id: bob.id },
    });
    // The sender sees nothing until it is answered.
    expect((await list(bob)).notifications).toEqual([]);

    const accept = await app.inject({
      method: 'POST',
      url: `/api/v1/me/friends/requests/${bob.id}/accept`,
      headers: { cookie: alice.cookie },
    });
    expect(accept.statusCode).toBe(200);

    expect((await list(alice)).notifications[0]).toMatchObject({
      kind: 'friend_request',
      accepted: true,
    });
    expect((await list(bob)).notifications[0]).toMatchObject({
      kind: 'friend_accepted',
      read: false,
      user: { id: alice.id },
    });
  });

  it('keeps read state per notification and per user', async () => {
    const alice = await signUp('nreada');
    const bob = await signUp('nreadb');
    await befriend(bob, alice);
    const [request] = (await list(alice)).notifications;

    expect((await markRead(alice, [request!.id, request!.id])).statusCode).toBe(204);
    // Marking twice is not an error.
    expect((await markRead(alice, [request!.id])).statusCode).toBe(204);

    const after = await list(alice);
    expect(after.unread).toBe(0);
    expect(after.notifications[0]!.read).toBe(true);
  });

  it('rejects an empty read', async () => {
    const alice = await signUp('nempty');
    expect((await markRead(alice, [])).statusCode).toBe(400);
  });

  it('reports a finished import with the waiting rows of its source', async () => {
    const alice = await signUp('nimport');
    const finishedAt = new Date(Date.now() - 3_600_000);
    const [run] = await db
      .insert(importRun)
      .values({
        userId: alice.id,
        source: 'mal',
        profile: 'alice',
        state: 'completed',
        jobId: `job-${alice.id}`,
        done: 239,
        total: 239,
        result: { plan: { matched: 185, total: 239 } },
        finishedAt,
      })
      .returning({ id: importRun.id });
    await db.insert(importRun).values({
      userId: alice.id,
      source: 'netflix',
      profile: 'export',
      state: 'failed',
      jobId: `job2-${alice.id}`,
      errorKind: 'parse',
      finishedAt,
    });
    await db.insert(importRun).values({
      userId: alice.id,
      source: 'anilist',
      profile: 'alice',
      state: 'completed',
      jobId: `job3-${alice.id}`,
      finishedAt: new Date(stale),
    });
    await db.insert(importMatch).values({
      userId: alice.id,
      source: 'mal',
      externalId: '1',
      entryKey: 'mal:anime:1',
      kind: 'anime',
      title: 'Shaft',
      status: 'completed',
      outcome: 'tie',
      bestScore: 0.7,
      candidates: [],
      entry: {},
    });

    const { notifications } = await list(alice);
    const done = notifications.find((item) => item.kind === 'import_done');
    expect(done).toMatchObject({
      id: `import:${run!.id}`,
      sourceLabel: 'MyAnimeList',
      matched: 185,
      total: 239,
      waiting: 1,
    });
    expect(notifications.find((item) => item.kind === 'import_failed')).toMatchObject({
      source: 'netflix',
      errorKind: 'parse',
    });
    // Older than the window: gone.
    expect(notifications.some((item) => 'source' in item && item.source === 'anilist')).toBe(false);
  });

  it('carries recent news about a tracked work, and not about a dropped one', async () => {
    const alice = await signUp('nnews');
    const [tracked, dropped] = await db
      .select({ id: media.id, title: media.title })
      .from(media)
      .limit(2);
    await db.insert(userMedia).values([
      { userId: alice.id, mediaId: tracked!.id, status: 'in_progress' },
      { userId: alice.id, mediaId: dropped!.id, status: 'dropped' },
    ]);

    const { notifications } = await list(alice);
    const news = notifications.filter((item) => item.kind === 'news');
    // One fresh story; the stale one is outside the window.
    expect(news).toHaveLength(1);
    expect(news[0]).toMatchObject({
      id: 'news:0f9c1b2a-3d4e-4f6a-8b9c-0d1e2f3a4b5c',
      article: { slug: 'fresh' },
      media: { id: tracked!.id, title: tracked!.title },
    });
  });
});
