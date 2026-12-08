import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  canonicalMediaId,
  canonicalSeriesSeasonId,
  loadCatalogEnv,
  type SlimMedia,
} from '@trackt/shared';
import {
  catalogMedia,
  catalogMediaPart,
  catalogMediaRelation,
  createCatalogDb,
  runCatalogMigrations,
  type CatalogDb,
} from '../src/db/index.js';
import { buildApp, type App } from '../src/app.js';

/**
 * Postgres-backed tests for the publish path (ADR-0001) against the dev compose
 * catalog database. Self-skips when Postgres is down, so `pnpm test` stays green
 * without Docker.
 *
 * The load-bearing assertions are the ones about identity: a canonical id is
 * frozen forever, so a publisher must never be able to store a row under an id
 * that doesn't derive from its own external id.
 */

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL_CATALOG_ADMIN ??
  'postgres://trackt:trackt@localhost:5433/trackt_catalog_admin_test';

const ADMIN_TOKEN = 'test-admin-token-16chars';

async function ensureTestDatabase(): Promise<boolean> {
  const adminUrl = new URL(TEST_DATABASE_URL);
  const testDbName = adminUrl.pathname.slice(1);
  adminUrl.pathname = '/trackt_catalog';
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

/** The Matrix — the movie fixture the unit tests use, with a real derived id. */
function movie(overrides: Partial<SlimMedia> = {}): SlimMedia {
  return {
    id: canonicalMediaId('movie', 603),
    kind: 'movie',
    title: 'The Matrix',
    synonyms: ['Matrix'],
    year: 1999,
    status: 'ended',
    genres: ['action'],
    partCount: null,
    seasonNumber: null,
    externalIds: { tmdb: 603 },
    description: null,
    coverUrl: null,
    metadata: {},
    bannerUrl: null,
    runtimeMinutes: 136,
    ...overrides,
  };
}

function manga(overrides: Partial<SlimMedia> = {}): SlimMedia {
  return {
    id: canonicalMediaId('manga', 30025),
    kind: 'manga',
    title: 'Fullmetal Alchemist',
    synonyms: [],
    year: 2001,
    status: 'ended',
    genres: ['action'],
    partCount: 116,
    seasonNumber: null,
    externalIds: { anilist: 30025 },
    description: null,
    coverUrl: null,
    metadata: {},
    bannerUrl: null,
    runtimeMinutes: null,
    ...overrides,
  };
}

describe.runIf(available)('POST /v1/admin (postgres)', () => {
  let app: App;
  let db: CatalogDb;

  beforeAll(async () => {
    await runCatalogMigrations(TEST_DATABASE_URL);
    db = createCatalogDb(TEST_DATABASE_URL, { max: 1 });
    app = await buildApp({
      env: loadCatalogEnv({
        NODE_ENV: 'test',
        LOG_LEVEL: 'error',
        CATALOG_ADMIN_TOKEN: ADMIN_TOKEN,
      }),
      db,
    });
  });

  afterEach(async () => {
    // Per-suite databases are never dropped, so rows leak into later runs unless
    // each test cleans up after itself.
    await db.delete(catalogMediaRelation);
    await db.delete(catalogMediaPart);
    await db.delete(catalogMedia);
  });

  afterAll(async () => {
    await app?.close();
  });

  function publishMedia(payload: unknown, token: string | null = ADMIN_TOKEN) {
    return app.inject({
      method: 'POST',
      url: '/v1/admin/media',
      payload: payload as Record<string, unknown>,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  }

  function publishRelation(payload: unknown, token: string | null = ADMIN_TOKEN) {
    return app.inject({
      method: 'POST',
      url: '/v1/admin/relations',
      payload: payload as Record<string, unknown>,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  }

  describe('POST /v1/admin/media', () => {
    it('rejects a missing or wrong token before touching the database', async () => {
      expect((await publishMedia(movie(), null)).statusCode).toBe(401);
      expect((await publishMedia(movie(), 'wrong')).statusCode).toBe(401);
      expect(await db.select().from(catalogMedia)).toHaveLength(0);
    });

    it('publishes a new work and reports created', async () => {
      const response = await publishMedia(movie());
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ id: canonicalMediaId('movie', 603), created: true });
      expect(response.json().seq).toBeGreaterThan(0);

      const [row] = await db.select().from(catalogMedia);
      expect(row).toMatchObject({ title: 'The Matrix', kind: 'movie', year: 1999 });
    });

    it('stores the banner and serves it back from search', async () => {
      const bannerUrl =
        'https://s4.anilist.co/file/anilistcdn/media/anime/banner/9253-JIhmKgBKsWUN.jpg';
      expect((await publishMedia(movie({ bannerUrl }))).statusCode).toBe(200);

      const [row] = await db.select().from(catalogMedia);
      expect(row?.bannerUrl).toBe(bannerUrl);

      const response = await app.inject({ method: 'GET', url: '/v1/catalog/search?q=Matrix' });
      expect(response.statusCode).toBe(200);
      expect(response.json().results[0]).toMatchObject({ bannerUrl });
    });

    it('stores provider metadata and serves it back from search', async () => {
      const metadata = { providerScore: 83 };
      expect((await publishMedia(movie({ metadata }))).statusCode).toBe(200);

      const [row] = await db.select().from(catalogMedia);
      expect(row?.metadata).toEqual(metadata);

      const response = await app.inject({ method: 'GET', url: '/v1/catalog/search?q=Matrix' });
      expect(response.json().results[0]).toMatchObject({ metadata });
    });

    it('is idempotent: a re-send updates in place and reports created: false', async () => {
      const first = await publishMedia(movie());
      const second = await publishMedia(movie({ title: 'The Matrix (Remastered)' }));

      expect(second.statusCode).toBe(200);
      expect(second.json().created).toBe(false);
      expect(await db.select().from(catalogMedia)).toHaveLength(1);

      const [row] = await db.select().from(catalogMedia);
      expect(row?.title).toBe('The Matrix (Remastered)');
      // The seq trigger fires on UPDATE too, so a real change advances the cursor.
      expect(second.json().seq).toBeGreaterThan(first.json().seq);
    });

    it('advances seq monotonically across sequential publishes', async () => {
      const seqs = [
        (await publishMedia(movie())).json().seq,
        (await publishMedia(manga())).json().seq,
        (await publishMedia(movie({ title: 'Changed' }))).json().seq,
      ];
      expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
      expect(new Set(seqs).size).toBe(3);
    });

    it('rejects an id that does not derive from its own external id', async () => {
      const response = await publishMedia(movie({ id: canonicalMediaId('movie', 604) }));
      expect(response.statusCode).toBe(400);
      expect(response.json().error).toMatch(/canonical id mismatch/);
      expect(await db.select().from(catalogMedia)).toHaveLength(0);
    });

    it('rejects a work missing the external id that defines its identity', async () => {
      const response = await publishMedia(movie({ externalIds: { imdb: 'tt0133093' } }));
      expect(response.statusCode).toBe(400);
      expect(response.json().error).toMatch(/missing externalIds\.tmdb/);
    });

    it('derives a series id from the show id AND the season number (ADR-0003)', async () => {
      const season2 = {
        id: canonicalSeriesSeasonId(1396, 2),
        kind: 'series' as const,
        title: 'Breaking Bad',
        synonyms: [],
        year: 2009,
        status: 'ended' as const,
        genres: ['drama'],
        partCount: 13,
        seasonNumber: 2,
        externalIds: { tmdb: 1396 },
        description: null,
        coverUrl: null,
      };
      expect((await publishMedia(season2)).statusCode).toBe(200);

      // The show id alone is not an identity: season 1 must not collide with it.
      const collision = await publishMedia({ ...season2, seasonNumber: 1 });
      expect(collision.statusCode).toBe(400);
      expect(collision.json().error).toMatch(/canonical id mismatch/);
    });

    it('rejects a series with no season number', async () => {
      const response = await publishMedia({
        ...movie(),
        id: canonicalMediaId('series', 1396),
        kind: 'series',
        externalIds: { tmdb: 1396 },
        seasonNumber: null,
      });
      expect(response.statusCode).toBe(400);
      expect(response.json().error).toMatch(/seasonNumber/);
    });

    it('holds a webtoon AniList carries to its manga-keyed id', async () => {
      const webtoon = {
        ...movie(),
        kind: 'webtoon' as const,
        title: 'Solo Leveling',
        externalIds: { anilist: 105398 },
      };
      const published = await publishMedia({ ...webtoon, id: canonicalMediaId('manga', 105398) });
      expect(published.statusCode).toBe(200);

      const minted = await publishMedia({ ...webtoon, id: '9f1b6c2e-0000-4000-8000-0000000000aa' });
      expect(minted.statusCode).toBe(400);
    });

    it('accepts a webtoon under a random id when AniList does not carry it', async () => {
      const response = await publishMedia({
        ...movie(),
        id: '9f1b6c2e-0000-4000-8000-0000000000aa',
        kind: 'webtoon',
        title: 'Tower of God',
        partCount: 600,
        externalIds: {},
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().created).toBe(true);
    });

    it('resurrects a tombstoned work on republish', async () => {
      await publishMedia(movie());
      await db.update(catalogMedia).set({ deletedAt: new Date() });

      const response = await publishMedia(movie());
      expect(response.statusCode).toBe(200);
      expect(response.json().created).toBe(false);
      const [row] = await db.select().from(catalogMedia);
      expect(row?.deletedAt).toBeNull();
    });
  });

  describe('POST /v1/admin/relations', () => {
    const mangaId = canonicalMediaId('manga', 30025);
    const animeId = canonicalMediaId('anime', 5114);

    async function seedPair() {
      await publishMedia(manga());
      await publishMedia({
        ...manga(),
        id: animeId,
        kind: 'anime',
        title: 'Fullmetal Alchemist: Brotherhood',
        partCount: 64,
        seasonNumber: 1,
        externalIds: { anilist: 5114 },
      });
    }

    it('publishes a forward edge and reports created', async () => {
      await seedPair();
      const response = await publishRelation({
        fromId: mangaId,
        toId: animeId,
        type: 'adaptation',
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ created: true });

      const [edge] = await db.select().from(catalogMediaRelation);
      expect(edge).toMatchObject({ fromId: mangaId, toId: animeId, type: 'adaptation' });
    });

    it('is idempotent on the three-column key', async () => {
      await seedPair();
      const body = { fromId: mangaId, toId: animeId, type: 'adaptation' };
      expect((await publishRelation(body)).json().created).toBe(true);
      expect((await publishRelation(body)).json().created).toBe(false);
      expect(await db.select().from(catalogMediaRelation)).toHaveLength(1);
    });

    it('lets one pair carry two edges of different types', async () => {
      await seedPair();
      await publishRelation({ fromId: mangaId, toId: animeId, type: 'adaptation' });
      const second = await publishRelation({ fromId: mangaId, toId: animeId, type: 'related' });
      expect(second.json().created).toBe(true);
      expect(await db.select().from(catalogMediaRelation)).toHaveLength(2);
    });

    it('rejects a self-edge with 400, not a constraint 500', async () => {
      await seedPair();
      const response = await publishRelation({
        fromId: mangaId,
        toId: mangaId,
        type: 'related',
      });
      expect(response.statusCode).toBe(400);
      expect(response.json().error).toMatch(/itself/);
    });

    it('404s when an endpoint does not exist', async () => {
      await seedPair();
      const unknown = '99999999-9999-5999-8999-999999999999';
      const response = await publishRelation({ fromId: mangaId, toId: unknown, type: 'sequel' });
      expect(response.statusCode).toBe(404);
      expect(response.json().error).toContain(unknown);
      expect(await db.select().from(catalogMediaRelation)).toHaveLength(0);
    });

    it('404s when an endpoint is tombstoned — the read route would drop the edge anyway', async () => {
      await seedPair();
      await db.update(catalogMedia).set({ deletedAt: new Date() });
      const response = await publishRelation({
        fromId: mangaId,
        toId: animeId,
        type: 'adaptation',
      });
      expect(response.statusCode).toBe(404);
    });

    it('serves a published edge back through the public read route', async () => {
      await seedPair();
      await publishRelation({ fromId: mangaId, toId: animeId, type: 'adaptation' });

      const read = await app.inject({
        method: 'GET',
        url: `/v1/catalog/relations?id=${animeId}`,
      });
      expect(read.statusCode).toBe(200);
      // Stored forward, read backwards: the type is unflipped and the direction
      // says how it was reached (ADR-0004).
      expect(read.json().relations).toMatchObject([
        { id: mangaId, type: 'adaptation', direction: 'reverse' },
      ]);
    });
  });

  describe('runtime (ADR-0012)', () => {
    it('stores the runtime and serves it back', async () => {
      await publishMedia(movie());
      const read = await app.inject({
        method: 'GET',
        url: `/v1/catalog/media/${canonicalMediaId('movie', 603)}`,
      });
      expect(read.statusCode).toBe(200);
      expect(read.json()).toMatchObject({ title: 'The Matrix', runtimeMinutes: 136 });
    });

    it('accepts a publisher that predates the field, as unknown', async () => {
      const { runtimeMinutes: _omitted, ...legacy } = movie();
      expect((await publishMedia(legacy)).statusCode).toBe(200);
      const [row] = await db.select().from(catalogMedia);
      expect(row?.runtimeMinutes).toBeNull();
    });

    it('carries the runtime through search', async () => {
      await publishMedia(movie());
      const read = await app.inject({ method: 'GET', url: '/v1/catalog/search?q=matrix' });
      expect(read.json().results[0]).toMatchObject({ runtimeMinutes: 136 });
    });

    it('404s an unknown or tombstoned work', async () => {
      await publishMedia(movie());
      await db.update(catalogMedia).set({ deletedAt: new Date() });
      const read = await app.inject({
        method: 'GET',
        url: `/v1/catalog/media/${canonicalMediaId('movie', 603)}`,
      });
      expect(read.statusCode).toBe(404);
    });
  });

  describe('PUT /v1/admin/media/:id/parts', () => {
    const seasonId = canonicalSeriesSeasonId(1396, 1);

    function season(): SlimMedia {
      return {
        id: seasonId,
        kind: 'series',
        title: 'Breaking Bad',
        synonyms: [],
        year: 2008,
        status: 'ended',
        genres: ['drama'],
        partCount: 7,
        seasonNumber: 1,
        externalIds: { tmdb: 1396 },
        description: null,
        metadata: {},
        coverUrl: null,
        bannerUrl: null,
        runtimeMinutes: 47,
      };
    }

    function publishParts(id: string, parts: unknown[], token: string | null = ADMIN_TOKEN) {
      return app.inject({
        method: 'PUT',
        url: `/v1/admin/media/${id}/parts`,
        payload: { parts },
        headers: token ? { authorization: `Bearer ${token}` } : {},
      });
    }

    function readParts(id: string) {
      return app.inject({ method: 'GET', url: `/v1/catalog/media/${id}/parts` });
    }

    const pilot = { number: 1, title: 'Pilot', runtimeMinutes: 58, airDate: '2008-01-20' };
    const catsInTheBag = {
      number: 2,
      title: "Cat's in the Bag...",
      runtimeMinutes: 48,
      airDate: '2008-01-27',
    };

    it('requires the admin token', async () => {
      await publishMedia(season());
      expect((await publishParts(seasonId, [pilot], null)).statusCode).toBe(401);
    });

    it('publishes the list and serves it back in order', async () => {
      await publishMedia(season());
      const response = await publishParts(seasonId, [catsInTheBag, pilot]);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ count: 2 });

      const read = await readParts(seasonId);
      expect(read.statusCode).toBe(200);
      expect(read.json()).toEqual({ mediaId: seasonId, parts: [pilot, catsInTheBag] });
    });

    it('replaces the whole list on a re-send', async () => {
      await publishMedia(season());
      await publishParts(seasonId, [pilot, catsInTheBag]);
      await publishParts(seasonId, [{ ...pilot, title: 'Pilot (Extended)' }]);
      expect((await readParts(seasonId)).json().parts).toEqual([
        { ...pilot, title: 'Pilot (Extended)' },
      ]);
    });

    it('keeps fractional numbers', async () => {
      await publishMedia(manga());
      const extra = { number: 10.5, title: null, runtimeMinutes: null, airDate: null };
      await publishParts(canonicalMediaId('manga', 30025), [extra]);
      expect((await readParts(canonicalMediaId('manga', 30025))).json().parts).toEqual([extra]);
    });

    it('rejects duplicate numbers', async () => {
      await publishMedia(season());
      expect((await publishParts(seasonId, [pilot, pilot])).statusCode).toBe(400);
    });

    it('rejects parts for a movie', async () => {
      await publishMedia(movie());
      const response = await publishParts(canonicalMediaId('movie', 603), [pilot]);
      expect(response.statusCode).toBe(400);
    });

    it('404s an unknown work', async () => {
      expect((await publishParts(seasonId, [pilot])).statusCode).toBe(404);
      expect((await readParts(seasonId)).statusCode).toBe(404);
    });
  });
});

describe.runIf(!available)('POST /v1/admin (postgres)', () => {
  it.skip('skipped: dev Postgres not reachable — run docker compose -f docker-compose.dev.yml up -d', () => {});
});
