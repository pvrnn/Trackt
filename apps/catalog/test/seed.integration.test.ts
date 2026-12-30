import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cosineDistance, eq } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { canonicalMediaId, canonicalSeriesSeasonId, type SlimMedia } from '@trackt/shared';
import {
  catalogMedia,
  catalogMediaEmbedding,
  catalogMediaNeighbor,
  createCatalogDb,
  runCatalogMigrations,
  type CatalogDb,
} from '../src/db/index.js';
import { retireFoldedDuplicates, seedCatalog } from '../src/seed.js';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL_CATALOG_SEED ??
  'postgres://trackt:trackt@localhost:5433/trackt_catalog_seed_test';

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

function media(overrides: Partial<SlimMedia> & Pick<SlimMedia, 'id' | 'kind'>): SlimMedia {
  return {
    title: 'Work',
    synonyms: [],
    year: 2022,
    status: 'ended',
    genres: ['animation'],
    partCount: null,
    seasonNumber: null,
    externalIds: {},
    description: null,
    coverUrl: null,
    metadata: {},
    bannerUrl: null,
    runtimeMinutes: null,
    ...overrides,
  };
}

const anime = media({
  id: canonicalMediaId('anime', 120377),
  kind: 'anime',
  externalIds: { anilist: 120377, tmdb: 105248 },
  metadata: { tmdb: { id: 105248, kind: 'series', seasonNumber: 1 } },
});
const foldedSeason = media({
  id: canonicalSeriesSeasonId(105248, 1),
  kind: 'series',
  seasonNumber: 1,
  externalIds: { tmdb: 105248 },
});
const otherSeason = media({
  id: canonicalSeriesSeasonId(105248, 2),
  kind: 'series',
  seasonNumber: 2,
  externalIds: { tmdb: 105248 },
});
const animeFilm = media({
  id: canonicalMediaId('anime', 21519),
  kind: 'anime',
  externalIds: { anilist: 21519, tmdb: 372058 },
  metadata: { tmdb: { id: 372058, kind: 'movie' } },
});
const foldedFilm = media({
  id: canonicalMediaId('movie', 372058),
  kind: 'movie',
  externalIds: { tmdb: 372058 },
});
const unrelatedFilm = media({
  id: canonicalMediaId('movie', 603),
  kind: 'movie',
  externalIds: { tmdb: 603 },
});

describe.runIf(available)('retireFoldedDuplicates (postgres)', () => {
  let db: CatalogDb;

  beforeAll(async () => {
    await runCatalogMigrations(TEST_DATABASE_URL);
    db = createCatalogDb(TEST_DATABASE_URL, { max: 1 });
  });

  beforeEach(async () => {
    await db.delete(catalogMedia);
  });

  afterAll(async () => {
    await db?.$client.end();
  });

  async function liveIds(): Promise<string[]> {
    const rows = await db
      .select({ id: catalogMedia.id, deletedAt: catalogMedia.deletedAt })
      .from(catalogMedia);
    return rows
      .filter((row) => row.deletedAt === null)
      .map((row) => row.id)
      .sort();
  }

  it.runIf(process.env.TEST_CATALOG_EMBEDDINGS === '1')(
    'indexes changed text only, handles French queries and refreshes neighbors without an LLM',
    async () => {
      const cli = async (...args: string[]) =>
        (
          await promisify(execFile)('uv', ['run', 'embeddings.py', ...args], {
            env: { ...process.env, CATALOG_DATABASE_URL: TEST_DATABASE_URL },
          })
        ).stdout;
      const space = {
        ...unrelatedFilm,
        title: 'Starship',
        description: 'Astronauts explore distant planets and galaxies in a spaceship.',
      };
      const food = {
        ...foldedFilm,
        title: 'The Kitchen',
        description: 'A chef bakes cakes in a small bakery.',
      };
      await seedCatalog(db, { catalog_media: [space, food], catalog_media_relation: [] });
      expect(await cli()).toContain('updated=2');
      expect(await cli()).toContain('updated=0');
      const exported = (await cli('--export')).trim().split('\n').slice(1);
      expect(exported).toHaveLength(2);
      for (const line of exported) {
        const [id, , , extra] = line.split('\t');
        const features = JSON.parse(Buffer.from(extra!, 'hex').toString('utf8'));
        expect(features.genres).toEqual(id === food.id ? food.genres : space.genres);
        expect(features.metadata).toBeDefined();
        expect(features.targets).toEqual([]);
      }
      expect(
        (
          await cli(
            '--query',
            'des astronautes explorent une galaxie en vaisseau spatial',
            '--kind',
            'movie',
          )
        ).split('\n')[0],
      ).toContain('Starship');
      await cli('--neighbors');
      expect(await db.select().from(catalogMediaNeighbor)).toHaveLength(2);
      await db
        .update(catalogMedia)
        .set({ description: 'A violinist plays in an orchestra.' })
        .where(eq(catalogMedia.id, food.id));
      expect(await cli()).toContain('updated=1');
      await db
        .update(catalogMedia)
        .set({ deletedAt: new Date() })
        .where(eq(catalogMedia.id, food.id));
      expect(await cli()).toContain('removed=1');
      expect(await db.select().from(catalogMediaNeighbor)).toHaveLength(0);
    },
    120_000,
  );

  it('keeps catalog embeddings searchable by cosine distance and cascades neighbor deletion', async () => {
    await seedCatalog(db, {
      catalog_media: [foldedFilm, unrelatedFilm],
      catalog_media_relation: [],
    });
    const first = [1, ...Array<number>(383).fill(0)];
    const second = [0, 1, ...Array<number>(382).fill(0)];
    await db.insert(catalogMediaEmbedding).values([
      { mediaId: foldedFilm.id, model: 'test', contentHash: 'first', embedding: first },
      { mediaId: unrelatedFilm.id, model: 'test', contentHash: 'second', embedding: second },
    ]);
    const result = await db
      .select()
      .from(catalogMediaEmbedding)
      .orderBy(cosineDistance(catalogMediaEmbedding.embedding, second));
    expect(result.map((r) => r.mediaId)).toEqual([unrelatedFilm.id, foldedFilm.id]);
    await db.insert(catalogMediaNeighbor).values([
      { sourceId: foldedFilm.id, targetId: unrelatedFilm.id, similarity: 0 },
      { sourceId: unrelatedFilm.id, targetId: foldedFilm.id, similarity: 0 },
    ]);
    await expect(
      db.insert(catalogMediaNeighbor).values({
        sourceId: foldedFilm.id,
        targetId: foldedFilm.id,
        similarity: 1,
      }),
    ).rejects.toThrow();
    await db.delete(catalogMedia).where(eq(catalogMedia.id, foldedFilm.id));
    expect(await db.select().from(catalogMediaNeighbor)).toHaveLength(0);
    expect(await db.select().from(catalogMediaEmbedding)).toHaveLength(1);
  });

  it('publishes canonical genres and projects series terms from standard metadata', async () => {
    await seedCatalog(db, {
      catalog_media: [
        {
          ...otherSeason,
          genres: ['Sci-Fi & Fantasy', 'Sport', 'sports'],
          metadata: {
            showTags: ['Magic', 'Dragons'],
            tags: ['Magic'],
            showMoods: ['Tense'],
            showSettings: ['School'],
            showUniverseTypes: ['Fantasy'],
            universes: ['Runeterra'],
            showRecommendations: [anime.id],
            credits: [{ role: 'Cast', name: 'Actor', providerId: 10, order: 0 }],
          },
        },
      ],
      catalog_media_relation: [],
    });
    const [row] = await db.select().from(catalogMedia);
    expect(row).toMatchObject({
      genres: ['science fiction and fantasy', 'sports'],
      tags: ['Magic', 'Dragons'],
      moods: ['Tense'],
      settings: ['School'],
      universeTypes: ['Fantasy'],
      universes: ['Runeterra'],
    });
    expect(row?.metadata).toEqual({
      tags: ['Magic', 'Dragons'],
      moods: ['Tense'],
      settings: ['School'],
      universeTypes: ['Fantasy'],
      universes: ['Runeterra'],
      recommendations: [anime.id],
      credits: [{ role: 'Cast', name: 'Actor' }],
    });
    await seedCatalog(db, {
      catalog_media: [{ ...otherSeason, metadata: { tags: ['Updated'], settings: null } }],
      catalog_media_relation: [],
    });
    expect((await db.select().from(catalogMedia))[0]).toMatchObject({
      tags: ['Updated'],
      settings: [],
      universes: ['Runeterra'],
    });
  });

  it('soft-deletes exactly the TMDB rows an anime row has absorbed, and is idempotent', async () => {
    await seedCatalog(db, {
      catalog_media: [anime, foldedSeason, otherSeason, animeFilm, foldedFilm, unrelatedFilm],
      catalog_media_relation: [],
    });

    expect(await retireFoldedDuplicates(db)).toBe(2);
    expect(await liveIds()).toEqual(
      [anime.id, otherSeason.id, animeFilm.id, unrelatedFilm.id].sort(),
    );
    expect(await retireFoldedDuplicates(db)).toBe(0);
  });
});
