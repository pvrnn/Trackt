import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  createDb,
  media,
  runMigrations,
  seedMedia,
  seedMediaRelations,
  userMedia,
  type Db,
} from '@trackt/db';
import { canonicalMediaId, loadEnv, type ProfileGraph } from '@trackt/shared';
import { createAuth } from '../src/auth.js';
import { buildApp, type App } from '../src/app.js';
import { loadProfileGraph } from '../src/lib/profile-graph.js';

/** Postgres-backed `/users/:username/graph`; self-skips when Postgres is down. */

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL_PROFILE_GRAPH ??
  'postgres://trackt:trackt@localhost:5432/trackt_profile_graph_test';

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

const matrixId = canonicalMediaId('movie', 603);
const bebopId = canonicalMediaId('anime', 1);
const fmaAnimeId = canonicalMediaId('anime', 5114);
const fmaMangaId = canonicalMediaId('manga', 30025);
const berserkId = canonicalMediaId('manga', 30002);
const frierenId = canonicalMediaId('anime', 154587);
const onePieceId = canonicalMediaId('manga', 30013);

describe.runIf(available)('users/:username/graph (postgres)', () => {
  let app: App;
  let flaglessApp: App;
  let db: Db;
  let userId: string;
  let username: string;

  async function graph(target = app): Promise<{ status: number; body: ProfileGraph }> {
    const response = await target.inject({ method: 'GET', url: `/api/v1/users/${username}/graph` });
    return { status: response.statusCode, body: response.json() };
  }

  beforeAll(async () => {
    await runMigrations(TEST_DATABASE_URL);
    db = createDb(TEST_DATABASE_URL, { max: 1 });
    await seedMedia(db);
    await seedMediaRelations(db);
    await db.delete(userMedia);
    await db.update(media).set({ deletedAt: null });

    const base = {
      NODE_ENV: 'test',
      LOG_LEVEL: 'error',
      AUTH_EMAIL_VERIFICATION: 'off',
      CATALOG_URL: '',
    } as const;
    const env = loadEnv({ ...base, FEATURE_FLAGS: 'profile.graph=on' });
    app = await buildApp({ env, db, auth: createAuth(db, env) });
    const flagless = loadEnv(base);
    flaglessApp = await buildApp({ env: flagless, db, auth: createAuth(db, flagless) });

    const stamp = Date.now();
    username = `graph${stamp}`.slice(0, 20);
    const signUp = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: {
        name: 'Graph Tester',
        username,
        email: `graph-${stamp}@example.com`,
        password: 'a-strong-password-1',
      },
    });
    expect(signUp.statusCode).toBe(200);
    userId = signUp.json().user.id;

    const log = (
      mediaId: string,
      status: 'planned' | 'completed',
      at: string,
      dates: { startedAt?: string; finishedAt?: string } = {},
    ) =>
      db
        .insert(userMedia)
        .values({ userId, mediaId, status, updatedAt: new Date(at), ...dates })
        .onConflictDoNothing();
    await log(matrixId, 'completed', '2026-01-01', {
      startedAt: '2021-03-04',
      finishedAt: '2021-03-05',
    });
    await log(bebopId, 'completed', '2026-02-01', { finishedAt: '2022-08-09' });
    await log(fmaAnimeId, 'completed', '2026-03-01');
    await log(fmaMangaId, 'completed', '2026-04-01');
    await log(berserkId, 'completed', '2026-05-01');
    await log(frierenId, 'planned', '2026-06-01');
    await log(onePieceId, 'completed', '2026-07-01');
    // Pulled from circulation: it must neither appear nor count toward a genre.
    await db.update(media).set({ deletedAt: new Date() }).where(eq(media.id, onePieceId));
  });

  afterAll(async () => {
    await db?.update(media).set({ deletedAt: null });
    await app?.close();
    await flaglessApp?.close();
  });

  it('is not found while the release flag is off', async () => {
    expect((await graph(flaglessApp)).status).toBe(404);
  });

  it('answers anonymously with titles, shared genres and in-library relations', async () => {
    const { status, body } = await graph();
    expect(status).toBe(200);
    expect(body.total).toBe(6);
    expect(body.titles.map((title) => title.id)).not.toContain(onePieceId);
    // drama and dark fantasy are carried by one title each, so they link nothing.
    expect(body.genres).toEqual([
      { name: 'action', count: 5 },
      { name: 'adventure', count: 3 },
      { name: 'fantasy', count: 3 },
      { name: 'science fiction', count: 2 },
    ]);
    const index = (id: string) => body.titles.findIndex((title) => title.id === id);
    expect(body.titles[index(berserkId)]!.genres).toEqual([0]);
    // Started, else finished; never on the watchlist.
    expect(body.titles[index(matrixId)]!.since).toBe('2021-03-04');
    expect(body.titles[index(bebopId)]!.since).toBe('2022-08-09');
    expect(body.titles[index(frierenId)]!.since).toBeNull();
    expect(body.relations).toEqual([
      [index(fmaMangaId), index(fmaAnimeId)].sort((a, b) => a - b) as [number, number],
    ]);
  });

  it('drops the watchlist first when the library is past the cap', async () => {
    const capped = await loadProfileGraph(db, userId, 5);
    expect(capped.total).toBe(6);
    expect(capped.titles.map((title) => title.id)).not.toContain(frierenId);
    expect(capped.titles[0]!.id).toBe(berserkId);
  });

  it('is a 404 for an unknown handle', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/users/nobody-here/graph' });
    expect(response.statusCode).toBe(404);
  });
});
