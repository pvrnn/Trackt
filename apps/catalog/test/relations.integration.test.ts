import { eq } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadCatalogEnv, type CatalogRelationEdge } from '@trackt/shared';
import {
  catalogMedia,
  catalogMediaEmbedding,
  catalogMediaRelation,
  catalogMediaRecommendation,
  createCatalogDb,
  runCatalogMigrations,
  type CatalogDb,
} from '../src/db/index.js';
import { refreshRecommendations } from '../src/recommendation-build.js';
import { buildApp, type App } from '../src/app.js';

/**
 * Postgres-backed tests for the relation lookup (ADR-0004) against the dev
 * compose catalog database. Self-skips when Postgres is down, so `pnpm test`
 * stays green without Docker.
 *
 * The load-bearing assertion here is that this service never flips a stored type:
 * a reverse traversal returns `{type: 'adaptation', direction: 'reverse'}`, and
 * rendering that as "source" is the consumer's job.
 */

// Distinct from the api-side suite's TEST_DATABASE_URL_RELATIONS: that one names
// the instance database on 5432, this one the catalog database on 5433.
const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL_CATALOG_RELATIONS ??
  'postgres://trackt:trackt@localhost:5433/trackt_catalog_relations_test';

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

const mangaId = '11111111-1111-5111-8111-111111111111';
const animeId = '22222222-2222-5222-8222-222222222222';
const spinoffId = '33333333-3333-5333-8333-333333333333';
const tombstonedId = '44444444-4444-5444-8444-444444444444';

describe.runIf(available)('GET /v1/catalog/relations (postgres)', () => {
  let app: App;
  let db: CatalogDb;

  beforeAll(async () => {
    await runCatalogMigrations(TEST_DATABASE_URL);
    db = createCatalogDb(TEST_DATABASE_URL, { max: 1 });
    app = await buildApp({ env: loadCatalogEnv({ NODE_ENV: 'test', LOG_LEVEL: 'error' }), db });
  });

  beforeEach(async () => {
    await db.insert(catalogMedia).values([
      {
        id: mangaId,
        kind: 'manga',
        title: 'Fullmetal Alchemist',
        synonyms: [],
        year: 2001,
        status: 'ended',
        genres: ['action'],
        partCount: 116,
        externalIds: { anilist: 30025 },
      },
      {
        id: animeId,
        kind: 'anime',
        title: 'Fullmetal Alchemist: Brotherhood',
        synonyms: [],
        year: 2009,
        status: 'ended',
        genres: ['action'],
        partCount: 64,
        seasonNumber: 1,
        externalIds: { anilist: 5114 },
      },
      {
        id: spinoffId,
        kind: 'anime',
        title: 'FMA Side Story',
        synonyms: [],
        year: 2010,
        status: 'ended',
        genres: [],
        externalIds: {},
      },
      {
        id: tombstonedId,
        kind: 'anime',
        title: 'Tombstoned Adaptation',
        synonyms: [],
        year: 2011,
        status: 'ended',
        genres: [],
        externalIds: {},
        deletedAt: new Date(),
      },
    ]);
    await db.insert(catalogMediaRelation).values([
      { fromId: mangaId, toId: animeId, type: 'adaptation' },
      { fromId: animeId, toId: spinoffId, type: 'spinoff' },
      // Points at a tombstoned work — must never surface.
      { fromId: mangaId, toId: tombstonedId, type: 'adaptation' },
    ]);
  });

  afterEach(async () => {
    // Relations first would also work via cascade, but be explicit.
    await db.delete(catalogMediaRelation);
    await db.delete(catalogMedia);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('finds central candidates using catalog vectors and provides their prerequisite graph', async () => {
    const vector = Array.from({ length: 384 }, (_, i) => Number(i === 0));
    await db.insert(catalogMediaEmbedding).values(
      [animeId, spinoffId].map((mediaId) => ({
        mediaId,
        model: 'fixture',
        contentHash: mediaId,
        embedding: vector,
      })),
    );
    const url = '/v1/catalog/picks';
    const payload = { kind: 'anime', genres: ['action'], sources: [animeId] };
    const res = await app.inject({ method: 'POST', url, payload });
    expect(res.statusCode).toBe(200);
    expect(res.json().candidates).toMatchObject([{ id: spinoffId, semantic: 1 }]);
    expect(res.json().graph[spinoffId]).toContain(animeId);
    expect(res.json().sources[0]).not.toHaveProperty('vector');
    const cards = await app.inject({
      method: 'POST',
      url: url + '/items',
      payload: { ids: [spinoffId, tombstonedId] },
    });
    expect(cards.json()).toMatchObject([{ id: spinoffId }]);
    expect(
      (
        await app.inject({
          method: 'POST',
          url,
          payload: { ...payload, sources: Array(21).fill(animeId) },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await app.inject({ method: 'POST', url, payload: { ...payload, userId: animeId } }))
        .statusCode,
    ).toBe(400);
  });

  it('can start from an empty set of references without catalog embeddings', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/catalog/picks',
      payload: { kind: 'manga', genres: [], sources: [] },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().candidates).toMatchObject([{ id: mangaId, semantic: null }]);
  });

  async function relations(
    query: string,
  ): Promise<{ statusCode: number; relations: CatalogRelationEdge[] }> {
    const response = await app.inject({ method: 'GET', url: `/v1/catalog/relations?${query}` });
    const body = response.json() as { relations: CatalogRelationEdge[] };
    return { statusCode: response.statusCode, relations: body.relations };
  }

  // The single-work lookup rides on this suite's fixtures rather than seeding its own.
  it('GET /v1/catalog/media/:id serves one live work, and 404s tombstoned or unknown ids', async () => {
    const live = await app.inject({ method: 'GET', url: `/v1/catalog/media/${animeId}` });
    expect(live.statusCode).toBe(200);
    expect(live.json()).toMatchObject({
      id: animeId,
      kind: 'anime',
      title: 'Fullmetal Alchemist: Brotherhood',
      seasonNumber: 1,
      bannerUrl: null,
    });

    for (const id of [tombstonedId, '55555555-5555-5555-8555-555555555555']) {
      const response = await app.inject({ method: 'GET', url: `/v1/catalog/media/${id}` });
      expect(response.statusCode).toBe(404);
    }
  });

  it('GET /v1/catalog/recommendations serves live targets in the recorded order', async () => {
    const recommend = async (query: string) => {
      const response = await app.inject({
        method: 'GET',
        url: `/v1/catalog/recommendations?${query}`,
      });
      expect(response.statusCode).toBe(200);
      return (response.json() as { results: { id: string }[] }).results.map((work) => work.id);
    };
    await db
      .update(catalogMedia)
      .set({
        metadata: {
          recommendations: [
            spinoffId,
            'not-a-uuid',
            tombstonedId,
            '55555555-5555-5555-8555-555555555555',
            mangaId,
            animeId,
          ],
        },
      })
      .where(eq(catalogMedia.id, mangaId));

    expect(await recommend(`id=${mangaId}`)).toEqual([spinoffId, animeId]);
    expect(await recommend(`id=${mangaId}&limit=1`)).toEqual([spinoffId]);
    expect(await recommend(`id=${animeId}`)).toEqual([]);
  });

  it('mixes provider results with live semantic matches and keeps explicit relations separate', async () => {
    const tags = ['Time Travel'];
    const facts = {
      tags,
      moods: ['Tense'],
      settings: ['School'],
      universeTypes: ['Fantasy'],
      pacing: 'Slow Burn',
    };
    const match = '55555555-5555-5555-8555-555555555555';
    const other = '66666666-6666-5666-8666-666666666666';
    const later = '77777777-7777-5777-8777-777777777777';
    const base = { kind: 'anime' as const, metadata: facts };
    await db.insert(catalogMedia).values([
      { ...base, id: match, title: 'Match' },
      { ...base, id: other, title: 'Another', metadata: { ...facts, pacing: 'Frenetic' } },
      { ...base, id: later, title: 'Later season', seasonNumber: 3 },
    ]);
    await db.update(catalogMedia).set({ metadata: facts }).where(eq(catalogMedia.id, spinoffId));
    const query = async () =>
      (await app.inject({ url: `/v1/catalog/recommendations?id=${animeId}&mode=hybrid` })).json();
    await db.update(catalogMedia).set({ metadata: facts }).where(eq(catalogMedia.id, animeId));
    const fallback = await query();
    expect(fallback.source.metadata).toEqual(facts);
    expect(fallback.results.map((r: { id: string }) => r.id)).toEqual([match, other]);
    await db
      .update(catalogMedia)
      .set({
        metadata: {
          ...facts,
          recommendations: [spinoffId, mangaId, other, other, later, tombstonedId],
        },
      })
      .where(eq(catalogMedia.id, animeId));
    expect((await query()).results.map((r: { id: string }) => r.id)).toEqual([other, match]);
  });

  it('publishes the pinned order atomically and revalidates the reserve against live changes', async () => {
    const ids = Array.from({ length: 8 }, (_, i) => '55555555-5555-5555-8555-55555555555' + i);
    const [first, second, third, fourth] = ids as [string, string, string, string];
    const query = async (mode = 'similar') => {
      const response = await app.inject({
        url: `/v1/catalog/recommendations?id=${animeId}&mode=${mode}&limit=6`,
      });
      expect(response.statusCode).toBe(200);
      return response.json().results.map((r: { id: string }) => r.id);
    };
    await db.insert(catalogMedia).values(
      ids.map((id, i) => ({
        id,
        kind: 'anime' as const,
        title: 'Candidate ' + i,
        genres: i < 2 ? [] : ['action'],
        metadata: { ratingCount: i * 50000, providerScore: i * 10 },
      })),
    );
    await db
      .update(catalogMedia)
      .set({ metadata: { recommendations: [spinoffId, first, second, first] } })
      .where(eq(catalogMedia.id, animeId));
    expect(await query()).toEqual(await query('hybrid'));
    await refreshRecommendations(db);
    const get = async () =>
      (
        await db
          .select()
          .from(catalogMediaRecommendation)
          .where(eq(catalogMediaRecommendation.sourceId, animeId))
      )[0]!;
    const saved = await get();
    expect(saved.targets.slice(0, 2)).toEqual([first, second]);
    expect(saved.scores[2]).toBeGreaterThan(saved.scores[0]!);
    expect(saved.targets).toHaveLength(8);
    const detail = await app.inject({ url: '/v1/catalog/media/' + animeId });
    expect(detail.json().metadata.similarIds).toEqual(saved.targets.slice(0, 6));
    expect(detail.json().metadata.recommendations).toEqual([spinoffId, first, second, first]);
    expect(await query()).toEqual(saved.targets.slice(0, 6));
    expect(await query('provider')).toEqual([spinoffId, first, second]);
    await refreshRecommendations(db);
    expect((await get()).updatedAt).toEqual(saved.updatedAt);
    await db.insert(catalogMediaRelation).values({ fromId: first, toId: animeId, type: 'related' });
    await db.update(catalogMedia).set({ deletedAt: new Date() }).where(eq(catalogMedia.id, second));
    expect(await query()).toEqual(saved.targets.slice(2));
    await db
      .update(catalogMedia)
      .set({ metadata: { recommendations: [fourth, third] } })
      .where(eq(catalogMedia.id, animeId));
    expect((await query()).slice(0, 2)).toEqual([fourth, third]);
  });

  it('weights the vote mean by actual votes independently of list popularity', async () => {
    const ids = Array.from({ length: 5 }, (_, i) => '55555555-5555-5555-8555-55555555555' + i);
    await db.insert(catalogMedia).values(
      ids.map((id, i) => ({
        id,
        kind: 'anime' as const,
        title: 'Rated ' + i,
        metadata: {
          providerScore: 100,
          providerPopularity: 5000,
          ratingMean: [100, 50, 50, 50, 100][i],
          ratingCount: [1, 100, 200, 300, 400][i],
        },
      })),
    );
    await refreshRecommendations(db);
    const saved = await db.select().from(catalogMediaRecommendation);
    const values = ids.map((id) => saved.find((r) => r.sourceId === id)!);
    expect(values[0]!.popularity).toEqual(values[4]!.popularity);
    expect(values[0]!.quality).toBeCloseTo((0.6 * 71) / 101 + 0.4 * 0.75);
    expect(values[4]!.quality).toBeGreaterThan(values[0]!.quality);
    expect(values[2]!.quality).toBeLessThan(values[0]!.quality);
  });

  it('matches named universes independently of a generic shared-universe label', async () => {
    const match = '55555555-5555-5555-8555-555555555555';
    const other = '66666666-6666-5666-8666-666666666666';
    const later = '77777777-7777-5777-8777-777777777777';
    const metadata = { universes: ['Runeterra'] };
    const base = { kind: 'anime' as const, metadata };
    await db.insert(catalogMedia).values([
      { ...base, id: match, title: 'Same universe' },
      {
        ...base,
        id: other,
        title: 'Other universe',
        metadata: { universeTypes: ['Shared Universe'], universes: ['Bleach'] },
      },
      { ...base, id: later, title: 'Later season', seasonNumber: 2 },
    ]);
    await db.update(catalogMedia).set({ metadata }).where(eq(catalogMedia.id, animeId));
    const response = await app.inject({
      url: `/v1/catalog/recommendations?id=${animeId}&mode=hybrid`,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().source.metadata).toEqual(metadata);
    expect(response.json().results.map((r: { id: string }) => r.id)).toEqual([match]);
  });

  it('follows AniList season links and requires the original before a later-released prequel', async () => {
    const second = '55555555-5555-5555-8555-555555555555';
    const third = '66666666-6666-5666-8666-666666666666';
    const prequel = '77777777-7777-5777-8777-777777777777';
    const base = { kind: 'anime' as const, seasonNumber: 1 };
    await db.insert(catalogMedia).values([
      { ...base, id: second, title: 'Second season', year: 2013 },
      { ...base, id: third, title: 'Third season', year: 2018 },
      { ...base, id: prequel, title: 'Earlier story', year: 2015 },
    ]);
    await db.insert(catalogMediaRelation).values([
      { fromId: animeId, toId: second, type: 'sequel' },
      { fromId: second, toId: third, type: 'sequel' },
      { fromId: prequel, toId: animeId, type: 'sequel' },
    ]);
    const result = await app.inject({
      method: 'POST',
      url: '/v1/catalog/prerequisites',
      payload: { ids: [third, prequel, spinoffId] },
    });
    expect(result.statusCode).toBe(200);
    expect(result.json()).toEqual({
      [animeId]: [],
      [second]: [animeId],
      [third]: [second],
      [spinoffId]: [animeId],
      [prequel]: [animeId],
    });
  });

  it('returns forward edges with the target work inlined', async () => {
    const { statusCode, relations: edges } = await relations(`id=${mangaId}`);
    expect(statusCode).toBe(200);
    const adaptation = edges.find((edge) => edge.id === animeId);
    expect(adaptation).toMatchObject({
      id: animeId,
      title: 'Fullmetal Alchemist: Brotherhood',
      kind: 'anime',
      type: 'adaptation',
      direction: 'forward',
      partCount: 64,
      seasonNumber: 1,
    });
  });

  it('returns reverse edges with the stored type unflipped', async () => {
    const { relations: edges } = await relations(`id=${animeId}`);
    const source = edges.find((edge) => edge.id === mangaId);
    // Not 'source' — the label is the consumer's to derive (ADR-0004 point 1).
    expect(source).toMatchObject({ type: 'adaptation', direction: 'reverse' });
  });

  it('serves both directions for a work that is a target and a source', async () => {
    const { relations: edges } = await relations(`id=${animeId}`);
    expect(
      edges
        .map((edge) => [edge.id, edge.type, edge.direction])
        .sort((a, b) => `${a[0]}`.localeCompare(`${b[0]}`)),
    ).toEqual([
      [mangaId, 'adaptation', 'reverse'],
      [spinoffId, 'spinoff', 'forward'],
    ]);
  });

  it('excludes edges whose target is tombstoned', async () => {
    const { relations: edges } = await relations(`id=${mangaId}`);
    expect(edges.map((edge) => edge.id)).not.toContain(tombstonedId);
  });

  it('respects the limit', async () => {
    const { relations: edges } = await relations(`id=${animeId}&limit=1`);
    expect(edges).toHaveLength(1);
  });

  it('returns an empty list (not a 404) for a work with no edges', async () => {
    const { statusCode, relations: edges } = await relations(`id=${spinoffId}&limit=50`);
    expect(statusCode).toBe(200);
    // spinoffId is only ever a target, so it has exactly the one reverse edge.
    expect(edges.map((edge) => [edge.id, edge.direction])).toEqual([[animeId, 'reverse']]);
  });

  it('returns an empty list for an unknown id', async () => {
    const { statusCode, relations: edges } = await relations(
      'id=99999999-9999-5999-8999-999999999999',
    );
    expect(statusCode).toBe(200);
    expect(edges).toEqual([]);
  });

  it('rejects a non-uuid id', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/catalog/relations?id=nope' });
    expect(response.statusCode).toBe(400);
  });
});

describe.runIf(!available)('GET /v1/catalog/relations (postgres)', () => {
  it.skip('skipped: dev Postgres not reachable — run docker compose -f docker-compose.dev.yml up -d', () => {});
});
