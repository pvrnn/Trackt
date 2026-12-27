import { createServer, type Server } from 'node:http';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { createDb, media, runMigrations, seedMedia, type Db } from '@trackt/db';
import {
  SearchResultSchema,
  canonicalMediaId,
  canonicalSeriesSeasonId,
  loadEnv,
} from '@trackt/shared';
import { buildApp, type App } from '../src/app.js';

/**
 * Postgres-backed search tests against the dev compose database
 * (`docker compose -f docker-compose.dev.yml up -d`). The suite creates and
 * migrates its own `trackt_test` database and self-skips when Postgres is down,
 * so `pnpm test` stays green without Docker.
 */

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://trackt:trackt@localhost:5432/trackt_test';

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

describe.runIf(available)('GET /api/v1/search (postgres)', () => {
  let app: App;
  let db: Db;

  beforeAll(async () => {
    await runMigrations(TEST_DATABASE_URL);
    db = createDb(TEST_DATABASE_URL, { max: 1 });
    await seedMedia(db);
    // No central catalog for these tests — CATALOG_URL unset keeps search local-only.
    app = await buildApp({
      env: loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'error', CATALOG_URL: '' }),
      db,
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  async function search(query: string): Promise<{ statusCode: number; results: unknown[] }> {
    const response = await app.inject({ method: 'GET', url: `/api/v1/search?${query}` });
    return { statusCode: response.statusCode, results: response.json() };
  }

  it('filters unwatchable exact matches before limiting watch party suggestions', async () => {
    const rows = (['manga', 'webtoon', 'game', 'anime'] as const).map((kind, i) => ({
      id: '9a4a2a5b-6f04-46b4-9a01-00000000005' + i,
      kind,
      title: kind === 'anime' ? 'Pz Animation' : 'Pz',
      slug: 'party-probe-' + kind,
      source: 'provider' as const,
      moderation: 'verified' as const,
    }));
    await db.insert(media).values(rows);
    try {
      expect((await search('q=Pz&limit=1&watchable=true')).results).toMatchObject([
        { kind: 'anime' },
      ]);
      expect((await search('q=Pz&limit=1')).results).toMatchObject([{ title: 'Pz' }]);
    } finally {
      await db.delete(media).where(
        inArray(
          media.id,
          rows.map((row) => row.id),
        ),
      );
    }
  });

  it('finds an exact title', async () => {
    const { statusCode, results } = await search('q=Breaking%20Bad');
    expect(statusCode).toBe(200);
    // Breaking Bad is two season-media now (ADR-0003) with identical title and
    // rank, so the top hit is one of them in an unspecified order.
    const seasonIds = new Set([canonicalSeriesSeasonId(1396, 1), canonicalSeriesSeasonId(1396, 2)]);
    const top = results[0] as {
      id: string;
      title: string;
      kind: string;
      seasonNumber: number | null;
    };
    expect(top).toMatchObject({ title: 'Breaking Bad', kind: 'series' });
    expect(seasonIds.has(top.id)).toBe(true);
    expect(top.seasonNumber).not.toBeNull();
  });

  it('orders equally relevant local results by provider score, then anime format', async () => {
    const ids = [
      '9a4a2a5b-6f04-46b4-9a01-000000000011',
      '9a4a2a5b-6f04-46b4-9a01-000000000012',
      '9a4a2a5b-6f04-46b4-9a01-000000000013',
    ];
    await db.insert(media).values([
      {
        id: ids[0]!,
        kind: 'anime',
        title: 'Ranking Probe',
        slug: 'ranking-probe-special-low',
        source: 'provider',
        moderation: 'verified',
        metadata: { providerScore: 75, format: 'special' },
      },
      {
        id: ids[1]!,
        kind: 'anime',
        title: 'Ranking Probe',
        slug: 'ranking-probe-special-high',
        source: 'provider',
        moderation: 'verified',
        metadata: { providerScore: 90, format: 'special' },
      },
      {
        id: ids[2]!,
        kind: 'anime',
        title: 'Ranking Probe',
        slug: 'ranking-probe-tv-high',
        source: 'provider',
        moderation: 'verified',
        metadata: { providerScore: 90, format: 'tv' },
      },
    ]);

    try {
      const { results } = await search('q=Ranking%20Probe');
      expect(results.slice(0, 3).map((result) => (result as { id: string }).id)).toEqual(
        ids.toReversed(),
      );
    } finally {
      await db.delete(media).where(eq(media.id, ids[0]!));
      await db.delete(media).where(eq(media.id, ids[1]!));
      await db.delete(media).where(eq(media.id, ids[2]!));
    }
  });

  it('prefers the main work over its spin-off when the query names the franchise', async () => {
    // ADR-0010: the spin-off's shorter title trigrams better against the query
    // (0.28 vs 0.21), which is what put it first before the prefix-tier format
    // class existed. The main work is the answer to a franchise-name query.
    const ids = {
      short: '9a4a2a5b-6f04-46b4-9a01-000000000015',
      main: '9a4a2a5b-6f04-46b4-9a01-000000000016',
      season: '9a4a2a5b-6f04-46b4-9a01-000000000017',
    };
    await db.insert(media).values([
      {
        id: ids.short,
        kind: 'anime',
        title: 'Zero Probe ~Break Time~',
        slug: 'zero-probe-break-time',
        source: 'provider',
        moderation: 'verified',
        metadata: { providerScore: 65, format: 'tv short' },
      },
      {
        id: ids.main,
        kind: 'anime',
        title: 'Zero Probe -Main Line-',
        slug: 'zero-probe-main-line',
        source: 'provider',
        moderation: 'verified',
        metadata: { providerScore: 81, format: 'tv' },
      },
      {
        id: ids.season,
        kind: 'anime',
        title: 'Zero Probe -Main Line- Season 2',
        slug: 'zero-probe-main-line-season-2',
        source: 'provider',
        moderation: 'verified',
        metadata: { providerScore: 83, format: 'tv' },
      },
    ]);

    try {
      const { results } = await search('q=Zero%20Probe');
      expect(results.slice(0, 3).map((result) => (result as { id: string }).id)).toEqual([
        ids.main,
        ids.season,
        ids.short,
      ]);
    } finally {
      for (const id of Object.values(ids)) await db.delete(media).where(eq(media.id, id));
    }
  });

  it('keeps a derived format out of the penalty outside the prefix tier', async () => {
    // The format class is a franchise-query tie-break, not a global demotion: a
    // short that describes exactly what was typed still wins on popularity.
    const ids = {
      short: '9a4a2a5b-6f04-46b4-9a01-000000000018',
      main: '9a4a2a5b-6f04-46b4-9a01-000000000019',
    };
    await db.insert(media).values([
      {
        id: ids.short,
        kind: 'anime',
        title: 'Alpha Probe Times',
        slug: 'alpha-probe-times',
        source: 'provider',
        moderation: 'verified',
        metadata: { providerScore: 20, format: 'tv short' },
      },
      {
        id: ids.main,
        kind: 'anime',
        title: 'Alpha Probe Times plus',
        slug: 'alpha-probe-times-plus',
        source: 'provider',
        moderation: 'verified',
        metadata: { providerScore: 99, format: 'tv' },
      },
    ]);

    try {
      const { results } = await search('q=Probe%20Times');
      const top = results[0] as { id: string };
      expect(top.id).toBe(ids.main);
    } finally {
      for (const id of Object.values(ids)) await db.delete(media).where(eq(media.id, id));
    }
  });

  it('lets an exact match outrank a more popular prefix match', async () => {
    // The tier is the integer part of `rank` and the signals below it sum to
    // less than one, so no amount of popularity or format bonus crosses it.
    const ids = {
      exact: '9a4a2a5b-6f04-46b4-9a01-000000000020',
      prefix: '9a4a2a5b-6f04-46b4-9a01-000000000021',
    };
    await db.insert(media).values([
      {
        id: ids.exact,
        kind: 'anime',
        title: 'Tier Probe',
        slug: 'tier-probe',
        source: 'provider',
        moderation: 'verified',
        metadata: { providerScore: 10, format: 'tv short' },
      },
      {
        id: ids.prefix,
        kind: 'anime',
        title: 'Tier Probe Chronicles',
        slug: 'tier-probe-chronicles',
        source: 'provider',
        moderation: 'verified',
        metadata: { providerScore: 100, format: 'tv' },
      },
    ]);

    try {
      const { results } = await search('q=Tier%20Probe');
      expect((results[0] as { id: string }).id).toBe(ids.exact);
    } finally {
      for (const id of Object.values(ids)) await db.delete(media).where(eq(media.id, id));
    }
  });

  it('matches accented titles with or without accents', async () => {
    const id = '9a4a2a5b-6f04-46b4-9a01-000000000014';
    await db.insert(media).values({
      id,
      kind: 'anime',
      title: 'Pokémon Horizons',
      slug: 'pokemon-horizons-accent-test',
      source: 'provider',
      moderation: 'verified',
    });

    try {
      for (const query of ['pokemon horizons', 'pokémon horizons']) {
        const { results } = await search(`q=${encodeURIComponent(query)}`);
        expect(results.map((result) => (result as { id: string }).id)).toContain(id);
      }
    } finally {
      await db.delete(media).where(eq(media.id, id));
    }
  });

  it('tolerates typos via trigram matching', async () => {
    const { results } = await search('q=cowbay%20bebop');
    expect(results[0]).toMatchObject({
      id: canonicalMediaId('anime', 1),
      title: 'Cowboy Bebop',
    });
  });

  it('finds and counts a local alias with a missing space', async () => {
    const id = canonicalMediaId('anime', 20968);
    await db.insert(media).values({
      id,
      kind: 'anime',
      title: 'The Anthem of the Heart',
      slug: 'the-anthem-of-the-heart',
      synonyms: ['Kokoro ga Sakebitagatterun da.', 'Jun La voix du Coeur', 'El Himno del Corazón'],
      year: 2015,
      source: 'provider',
      moderation: 'verified',
    });

    try {
      const query = 'q=Kokoro%20ga%20Sakebitagatterunda.&sort=newest';
      const { results } = await search(query);
      expect(results).toEqual([expect.objectContaining({ id })]);
      const counts = await app.inject(`/api/v1/search/kinds?${query}`);
      expect(counts.json()).toEqual({ kinds: { anime: 1 } });
    } finally {
      await db.delete(media).where(eq(media.id, id));
    }
  });

  it('matches synonyms (original-language titles)', async () => {
    const { results } = await search(`q=${encodeURIComponent('葬送のフリーレン')}`);
    expect(results.map((r) => (r as { title: string }).title)).toContain(
      'Frieren: Beyond Journey’s End',
    );
  });

  it('filters by kind', async () => {
    const { results } = await search('q=the&kind=movie');
    expect(results.length).toBeGreaterThan(0);
    for (const result of results) expect((result as { kind: string }).kind).toBe('movie');
  });

  it('filters by release year', async () => {
    const { results } = await search('q=Breaking%20Bad&year=2008');
    expect(results.length).toBeGreaterThan(0);
    for (const result of results) expect((result as { year: number }).year).toBe(2008);

    const { results: none } = await search('q=Breaking%20Bad&year=1950');
    expect(none).toEqual([]);
  });

  it('narrows by genre (every one listed) and by status', async () => {
    const titles = async (query: string) =>
      (await search(`q=Breaking%20Bad&${query}`)).results.map(
        (r) => (r as { title: string }).title,
      );
    expect(await titles('genres=crime')).toContain('Breaking Bad');
    expect(await titles('genres=Crime,drama')).toContain('Breaking Bad');
    expect(await titles('genres=crime,comedy')).toEqual([]);
    expect(await titles('status=ended')).toContain('Breaking Bad');
    expect(await titles('status=ongoing')).toEqual([]);
    expect((await search('q=Breaking%20Bad&status=airing')).statusCode).toBe(400);
  });

  it('applies the genre and status filters to the kind counts', async () => {
    const counts = async (query: string) =>
      (
        await app.inject({ method: 'GET', url: `/api/v1/search/kinds?q=Breaking%20Bad&${query}` })
      ).json() as { kinds: Record<string, number> };
    expect((await counts('genres=crime')).kinds.series).toBeGreaterThan(0);
    expect(await counts('genres=comedy')).toEqual({ kinds: {} });
  });

  it('narrows the browse shelf by genre and status', async () => {
    const shelf = async (query: string) =>
      (await app.inject({ method: 'GET', url: `/api/v1/media/showcase?${query}` })).json() as {
        id: string;
      }[];
    const crime = await shelf('genres=crime');
    expect(crime.length).toBeGreaterThan(0);
    const rows = await db
      .select({ genres: media.genres })
      .from(media)
      .where(
        inArray(
          media.id,
          crime.map((row) => row.id),
        ),
      );
    for (const row of rows) expect(row.genres).toContain('crime');
    expect(await shelf('status=ongoing&genres=crime,comedy')).toEqual([]);
  });

  it('lists the genres on this instance, commonest first, per kind', async () => {
    const list = async (query = '') =>
      (
        (await app.inject({ method: 'GET', url: `/api/v1/search/genres${query}` })).json() as {
          genres: string[];
        }
      ).genres;
    const all = await list();
    expect(all).toEqual(expect.arrayContaining(['crime', 'drama', 'action']));
    expect(new Set(all).size).toBe(all.length);
    expect(await list('?kind=anime')).toContain('action');
    expect(await list('?kind=anime')).not.toContain('crime');
    // Typed lookups: substring matches only, the ones starting with the text first.
    const typed = await list('?q=RI');
    expect(typed.length).toBeGreaterThan(0);
    for (const genre of typed) expect(genre).toContain('ri');
    expect(typed[0]!.startsWith('ri') || !typed.some((genre) => genre.startsWith('ri'))).toBe(true);
    expect(await list('?q=zzzz')).toEqual([]);
  });

  it('respects the limit', async () => {
    const { results } = await search('q=a&limit=2');
    expect(results.length).toBeLessThanOrEqual(2);
  });

  it('hides non-verified entries from anonymous viewers, shows them once verified', async () => {
    // The seed's community webtoon is unverified with no creator, so anonymous
    // searches can't see it (creator+moderator visibility, packages/db/src/visibility.ts).
    const webtoonId = '7b0c6d3e-2f41-4a9d-9c1c-8f4d2a6b5e10';
    const { results: hidden } = await search('q=Cosmic%20Delivery%20Club');
    expect(hidden).toEqual([]);
    try {
      await db.update(media).set({ moderation: 'verified' }).where(eq(media.id, webtoonId));
      const { results } = await search('q=Cosmic%20Delivery%20Club');
      expect(results.length).toBe(1);

      await db.update(media).set({ moderation: 'rejected' }).where(eq(media.id, webtoonId));
      const { results: rejected } = await search('q=Cosmic%20Delivery%20Club');
      expect(rejected).toEqual([]);
    } finally {
      await db.update(media).set({ moderation: 'unverified' }).where(eq(media.id, webtoonId));
    }
  });

  it('returns rows matching the shared result schema', async () => {
    const { results } = await search('q=matrix');
    expect(results.length).toBeGreaterThan(0);
    for (const result of results) expect(() => SearchResultSchema.parse(result)).not.toThrow();
  });

  it('hides soft-deleted media from search and the detail page', async () => {
    const bebopId = canonicalMediaId('anime', 1);
    const { results: before } = await search('q=Cowboy%20Bebop');
    expect((before[0] as { id: string }).id).toBe(bebopId);
    const [bebopRow] = await db
      .select({ slug: media.slug })
      .from(media)
      .where(eq(media.id, bebopId));
    const slug = bebopRow!.slug;
    try {
      await db.update(media).set({ deletedAt: new Date() }).where(eq(media.id, bebopId));

      const { results } = await search('q=Cowboy%20Bebop');
      expect(results.map((r) => (r as { id: string }).id)).not.toContain(bebopId);

      const detail = await app.inject({ method: 'GET', url: `/api/v1/media/${slug}` });
      expect(detail.statusCode).toBe(404);
      const byId = await app.inject({ method: 'GET', url: `/api/v1/media/${bebopId}` });
      expect(byId.statusCode).toBe(404);
    } finally {
      await db.update(media).set({ deletedAt: null }).where(eq(media.id, bebopId));
    }
  });
});

describe.runIf(!available)('search (postgres)', () => {
  it.skip('skipped: dev Postgres not reachable — run docker compose -f docker-compose.dev.yml up -d', () => {});
});

/** Minimal central-catalog stub serving the /v1/catalog/search contract (ADR-0002). */
function catalogStub(
  handler: (query: URLSearchParams) => { results: unknown[] } | 'timeout' | 'error',
  /** Serves `/v1/catalog/search/kinds` when given; otherwise it 404s like a catalog that predates it. */
  kinds?: Record<string, number>,
  /** Serves `/v1/catalog/genres` when given, the same way. */
  genres?: { genre: string; count: number }[],
): Server {
  return createServer((req, res) => {
    const url = new URL(req.url!, 'http://localhost');
    if (url.pathname === '/v1/catalog/genres' && genres) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ genres }));
      return;
    }
    if (url.pathname === '/v1/catalog/search/kinds' && kinds) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ kinds }));
      return;
    }
    if (url.pathname !== '/v1/catalog/search') {
      res.writeHead(404).end();
      return;
    }
    const outcome = handler(url.searchParams);
    if (outcome === 'timeout') return; // never respond — exercises the client timeout
    if (outcome === 'error') {
      res.writeHead(500).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(outcome));
  });
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return `http://127.0.0.1:${address.port}`;
}

const centralOnlyId = '5b6e0f1a-2c3d-4e5f-8a9b-0c1d2e3f4a5b';
const slugCollisionHitId = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a';
const slugOwnerLocalId = '1a2b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6d';
const existingUnderOtherSlugId = '2f3e4d5c-6b7a-4980-8b1c-2d3e4f5a6b7c';
const softDeletedId = '6c7f1a2b-3d4e-4f5a-9b8c-1d2e3f4a5b6c';
const bannerHitId = '3a4b5c6d-7e8f-4a1b-9c2d-3e4f5a6b7c8d';
const sequelHitId = '4b5c6d7e-8f9a-4b2c-8d3e-4f5a6b7c8d9e';

/** Full central-catalog hit with only the fields under test varying. */
function slimHit(overrides: {
  id: string;
  kind?: string;
  title: string;
  year?: number;
  rank?: number;
  bannerUrl?: string | null;
  genres?: string[];
  status?: string | null;
}): Record<string, unknown> {
  return {
    kind: 'movie',
    synonyms: [],
    year: 2024,
    status: 'ended',
    genres: [],
    partCount: null,
    seasonNumber: null,
    externalIds: {},
    description: null,
    coverUrl: null,
    metadata: {},
    bannerUrl: null,
    rank: 0.9,
    ...overrides,
  };
}

describe.runIf(available)('GET /api/v1/search — federated with central catalog (postgres)', () => {
  let app: App;
  let db: Db;
  let server: Server | undefined;

  beforeAll(async () => {
    await runMigrations(TEST_DATABASE_URL);
    db = createDb(TEST_DATABASE_URL, { max: 1 });
    await seedMedia(db);
  });

  afterEach(async () => {
    await app?.close();
    server?.close();
  });

  afterAll(async () => {
    for (const id of [
      centralOnlyId,
      slugCollisionHitId,
      slugOwnerLocalId,
      existingUnderOtherSlugId,
      softDeletedId,
      bannerHitId,
      sequelHitId,
    ]) {
      await db.delete(media).where(eq(media.id, id));
    }
  });

  async function buildAppWithCatalog(catalogUrl: string): Promise<App> {
    return buildApp({
      env: loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'error', CATALOG_URL: catalogUrl }),
      db,
    });
  }

  it('materializes a central-only hit with a real slug and local row', async () => {
    server = catalogStub(() => ({
      results: [
        {
          id: centralOnlyId,
          kind: 'movie',
          title: 'Central Only Film',
          synonyms: [],
          year: 2024,
          status: 'ended',
          genres: ['drama'],
          partCount: null,
          seasonNumber: null,
          externalIds: { tmdb: 999999 },
          description: null,
          coverUrl: null,
          rank: 0.9,
        },
      ],
    }));
    app = await buildAppWithCatalog(await listen(server));

    const response = await app.inject({ method: 'GET', url: '/api/v1/search?q=Central%20Only' });
    expect(response.statusCode).toBe(200);
    const results = response.json() as { id: string; slug: string }[];
    const hit = results.find((r) => r.id === centralOnlyId);
    expect(hit).toMatchObject({ id: centralOnlyId, slug: 'central-only-film-2024' });

    const [row] = await db.select().from(media).where(eq(media.id, centralOnlyId));
    expect(row).toMatchObject({ source: 'provider', moderation: 'verified' });
  });

  it('returns only card fields without truncating the materialized work', async () => {
    const metadata = {
      volumes: 7,
      tags: ['Time Loop'],
      credits: [{ name: 'Author', role: 'Story' }],
    };
    const game = { igdbType: 'Expansion', editionTitle: 'Deluxe', parentTitle: 'Quest' };
    const hits = [
      { ...slimHit({ id: bannerHitId, title: 'Card Probe Manga', kind: 'manga' }), metadata },
      {
        ...slimHit({ id: sequelHitId, title: 'Card Probe Game', kind: 'game' }),
        metadata: { ...game, studios: ['Studio'] },
      },
    ].map((hit) => ({ ...hit, description: 'Full synopsis' }));
    server = catalogStub(() => ({ results: hits }));
    app = await buildAppWithCatalog(await listen(server));
    const url = '/api/v1/search?q=Card%20Probe';
    try {
      const first = await app.inject(url + '&view=card');
      expect(first.statusCode).toBe(200);
      const cards = first.json() as { id: string; metadata: unknown; description: string | null }[];
      expect(cards.find((row) => row.id === bannerHitId)?.metadata).toEqual({ volumes: 7 });
      expect(cards.find((row) => row.id === sequelHitId)?.metadata).toEqual(game);
      expect(cards.every((row) => row.description === null)).toBe(true);

      await app.close();
      app = await buildAppWithCatalog('');
      const local = await app.inject(url + '&view=card');
      expect(local.json()).toEqual(expect.arrayContaining(cards));
      const full = await app.inject(url);
      expect(full.json()).toContainEqual(
        expect.objectContaining({
          id: bannerHitId,
          metadata,
          description: 'Full synopsis',
        }),
      );
    } finally {
      await db.delete(media).where(inArray(media.id, [bannerHitId, sequelHitId]));
    }
  });

  it('carries the catalog banner through materialization to the detail page', async () => {
    const bannerUrl =
      'https://s4.anilist.co/file/anilistcdn/media/anime/banner/9253-JIhmKgBKsWUN.jpg';
    server = catalogStub(() => ({
      results: [slimHit({ id: bannerHitId, title: 'Banner Film', bannerUrl })],
    }));
    app = await buildAppWithCatalog(await listen(server));

    const search = await app.inject({ method: 'GET', url: '/api/v1/search?q=Banner%20Film' });
    expect(search.statusCode).toBe(200);

    const [row] = await db.select().from(media).where(eq(media.id, bannerHitId));
    expect(row?.bannerUrl).toBe(bannerUrl);

    const detail = await app.inject({ method: 'GET', url: `/api/v1/media/${bannerHitId}` });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({ bannerUrl });
  });

  it('returns the suffixed slug when the natural slug is already taken by another work', async () => {
    // A different local work already owns the slug the central hit would get.
    await db.insert(media).values({
      id: slugOwnerLocalId,
      kind: 'movie',
      title: 'Zzz Unrelated Slug Owner',
      slug: 'slug-collision-film-2024',
      source: 'user',
      moderation: 'verified',
    });
    server = catalogStub(() => ({
      results: [slimHit({ id: slugCollisionHitId, title: 'Slug Collision Film', year: 2024 })],
    }));
    app = await buildAppWithCatalog(await listen(server));

    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/search?q=Slug%20Collision%20Film',
    });
    expect(response.statusCode).toBe(200);
    const results = response.json() as { id: string; slug: string }[];
    const hit = results.find((r) => r.id === slugCollisionHitId);
    const expectedSlug = `slug-collision-film-2024-${slugCollisionHitId.slice(0, 8)}`;
    // The response must carry the slug that was actually persisted, not the colliding one.
    expect(hit).toMatchObject({ id: slugCollisionHitId, slug: expectedSlug });

    const [row] = await db.select().from(media).where(eq(media.id, slugCollisionHitId));
    expect(row?.slug).toBe(expectedSlug);
  });

  it('returns the existing slug when the id is already materialized under another slug', async () => {
    // The canonical id already exists locally with a slug that differs from
    // what the central hit's title would produce; the insert is skipped and
    // the response must point at the existing row's slug.
    await db.insert(media).values({
      id: existingUnderOtherSlugId,
      kind: 'movie',
      title: 'Zzz Existing Under Other Slug',
      slug: 'zzz-existing-under-other-slug',
      source: 'provider',
      moderation: 'verified',
    });
    server = catalogStub(() => ({
      results: [
        slimHit({ id: existingUnderOtherSlugId, title: 'Central Duplicate Story', year: 2020 }),
      ],
    }));
    app = await buildAppWithCatalog(await listen(server));

    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/search?q=Central%20Duplicate%20Story',
    });
    expect(response.statusCode).toBe(200);
    const results = response.json() as { id: string; slug: string; title: string }[];
    const hit = results.find((r) => r.id === existingUnderOtherSlugId);
    expect(hit).toMatchObject({
      id: existingUnderOtherSlugId,
      slug: 'zzz-existing-under-other-slug',
      title: 'Zzz Existing Under Other Slug',
    });

    // The skipped insert must not have overwritten the existing row.
    const [row] = await db.select().from(media).where(eq(media.id, existingUnderOtherSlugId));
    expect(row?.slug).toBe('zzz-existing-under-other-slug');
    expect(row?.title).toBe('Zzz Existing Under Other Slug');
  });

  it('shows a row already local once, not duplicated, when central also returns it', async () => {
    // Must be a genuinely-local row, so use the seeded season id. The old
    // whole-show key (`canonicalMediaId('series', 1396)`) is *not* in the seed:
    // central would be the only source, so the hit got materialized instead of
    // deduped — testing the wrong path, and leaving behind a season-less
    // "Breaking Bad" row that outranked the seasons in the ranking test above on
    // every subsequent run against the same database.
    const breakingBadId = canonicalSeriesSeasonId(1396, 1);
    server = catalogStub(() => ({
      results: [
        {
          id: breakingBadId,
          kind: 'series',
          title: 'Breaking Bad',
          synonyms: [],
          year: 2008,
          status: 'ended',
          genres: [],
          partCount: 7,
          seasonNumber: 1,
          externalIds: { tmdb: 1396 },
          metadata: { igdbType: 'Expansion', parentTitle: 'The Witcher 3: Wild Hunt' },
          description: null,
          coverUrl: null,
          rank: 1,
        },
      ],
    }));
    app = await buildAppWithCatalog(await listen(server));

    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/search?q=Breaking%20Bad',
    });
    const results = response.json() as { id: string; metadata?: Record<string, unknown> }[];
    expect(results.filter((r) => r.id === breakingBadId)).toHaveLength(1);
    expect(results.find((r) => r.id === breakingBadId)?.metadata).toMatchObject({
      igdbType: 'Expansion',
      parentTitle: 'The Witcher 3: Wild Hunt',
    });
  });

  it('never resurrects a soft-deleted local row from a central hit', async () => {
    // A title pulled from circulation locally, still served by the central catalog.
    await db.insert(media).values({
      id: softDeletedId,
      kind: 'movie',
      title: 'Withdrawn Film',
      slug: 'withdrawn-film-2020',
      year: 2020,
      source: 'provider',
      moderation: 'verified',
      deletedAt: new Date(),
    });
    server = catalogStub(() => ({
      results: [
        {
          id: softDeletedId,
          kind: 'movie',
          title: 'Withdrawn Film',
          synonyms: [],
          year: 2020,
          status: 'ended',
          genres: [],
          partCount: null,
          seasonNumber: null,
          externalIds: { tmdb: 424242 },
          description: null,
          coverUrl: null,
          rank: 1,
        },
      ],
    }));
    app = await buildAppWithCatalog(await listen(server));

    const response = await app.inject({ method: 'GET', url: '/api/v1/search?q=Withdrawn' });
    expect(response.statusCode).toBe(200);
    const results = response.json() as { id: string }[];
    expect(results.map((r) => r.id)).not.toContain(softDeletedId);

    // The local row stays exactly as it was: soft-deleted, not overwritten.
    const [row] = await db.select().from(media).where(eq(media.id, softDeletedId));
    expect(row?.deletedAt).not.toBeNull();
  });

  it('forwards the year filter to the central catalog', async () => {
    let seen: string | null = null;
    server = catalogStub((params) => {
      seen = params.get('year');
      return { results: [] };
    });
    app = await buildAppWithCatalog(await listen(server));

    const response = await app.inject({ method: 'GET', url: '/api/v1/search?q=Neon&year=1999' });
    expect(response.statusCode).toBe(200);
    expect(seen).toBe('1999');
  });

  it('merges both sources in the requested sort and forwards it', async () => {
    let seen: string | null = null;
    server = catalogStub((params) => {
      seen = params.get('sort');
      return {
        results: [
          slimHit({ id: sequelHitId, title: 'Breaking Bad Returns', year: 2031, rank: 4.6 }),
        ],
      };
    });
    app = await buildAppWithCatalog(await listen(server));

    const titles = async (query: string) => {
      const response = await app.inject({ method: 'GET', url: `/api/v1/search?${query}` });
      return (response.json() as { title: string }[]).map((r) => r.title);
    };
    expect((await titles('q=Breaking%20Bad'))[0]).toBe('Breaking Bad');
    expect(seen).toBeNull();
    expect((await titles('q=Breaking%20Bad&sort=newest'))[0]).toBe('Breaking Bad Returns');
    expect(seen).toBe('newest');
  });

  it('forwards genre and status, and drops hits an older catalog failed to filter', async () => {
    let seen: URLSearchParams | null = null;
    server = catalogStub((params) => {
      seen = params;
      // A catalog that predates the filters answers as if none were asked.
      return {
        results: [
          slimHit({ id: centralOnlyId, title: 'Neon Crime', genres: ['crime', 'drama'] }),
          slimHit({ id: bannerHitId, title: 'Neon Comedy', genres: ['comedy'] }),
          slimHit({ id: sequelHitId, title: 'Neon Soon', genres: ['crime'], status: 'announced' }),
        ],
      };
    });
    app = await buildAppWithCatalog(await listen(server));

    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/search?q=Neon&genres=crime&status=ended',
    });
    expect(response.statusCode).toBe(200);
    expect(seen!.get('genres')).toBe('crime');
    expect(seen!.get('status')).toBe('ended');
    // By id: an earlier test materialized this one under another title.
    expect((response.json() as { id: string }[]).map((r) => r.id)).toEqual([centralOnlyId]);
  });

  it("merges the catalog's genres with ones only local entries carry", async () => {
    const localOnlyId = '8e9f0a1b-2c3d-4e5f-9a0b-1c2d3e4f5a6b';
    await db.insert(media).values({
      id: localOnlyId,
      kind: 'movie',
      title: 'Genre Probe',
      slug: 'genre-probe',
      source: 'user',
      moderation: 'verified',
      genres: ['tokusatsu'],
    });
    try {
      server = catalogStub(() => ({ results: [] }), undefined, [
        { genre: 'drama', count: 90 },
        { genre: 'comedy', count: 40 },
      ]);
      app = await buildAppWithCatalog(await listen(server));
      const response = await app.inject({ method: 'GET', url: '/api/v1/search/genres' });
      // Provider rows are catalog copies and not counted twice; the user entry's tag is added.
      expect(response.json()).toEqual({ genres: ['drama', 'comedy', 'tokusatsu'] });
      // A catalog older than `?q=` lists every genre; the instance narrows it itself.
      const typed = await app.inject({ method: 'GET', url: '/api/v1/search/genres?q=com' });
      expect(typed.json()).toEqual({ genres: ['comedy'] });
    } finally {
      await db.delete(media).where(eq(media.id, localOnlyId));
    }
  });

  it('adds the catalog kind counts to local user entries only', async () => {
    server = catalogStub(() => ({ results: [] }), { movie: 7, vinyl: 2 });
    app = await buildAppWithCatalog(await listen(server));
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/search/kinds?q=Breaking%20Bad',
    });
    expect(response.statusCode).toBe(200);
    // The seeded Breaking Bad rows are provider copies, already in the catalog's
    // count; a kind this build does not know is dropped.
    expect(response.json()).toEqual({ kinds: { movie: 7 } });
  });

  it('counts every local row when the catalog predates kind counts', async () => {
    server = catalogStub(() => ({ results: [] }));
    app = await buildAppWithCatalog(await listen(server));
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/search/kinds?q=Breaking%20Bad',
    });
    const { kinds } = response.json() as { kinds: Record<string, number> };
    expect(kinds.series).toBeGreaterThan(0);
  });

  it('degrades to local-only results when the central catalog errors', async () => {
    server = catalogStub(() => 'error');
    app = await buildAppWithCatalog(await listen(server));

    const response = await app.inject({ method: 'GET', url: '/api/v1/search?q=Breaking%20Bad' });
    expect(response.statusCode).toBe(200);
    const results = response.json() as { title: string }[];
    expect(results.some((r) => r.title === 'Breaking Bad')).toBe(true);
  });

  it('degrades to local-only results when the central catalog times out', async () => {
    server = catalogStub(() => 'timeout');
    app = await buildApp({
      env: loadEnv({
        NODE_ENV: 'test',
        LOG_LEVEL: 'error',
        CATALOG_URL: await listen(server),
        CATALOG_SEARCH_TIMEOUT_MS: '50',
      }),
      db,
    });

    const response = await app.inject({ method: 'GET', url: '/api/v1/search?q=Breaking%20Bad' });
    expect(response.statusCode).toBe(200);
    const results = response.json() as { title: string }[];
    expect(results.some((r) => r.title === 'Breaking Bad')).toBe(true);
  });
});
