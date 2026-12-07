import { eq } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { canonicalMediaId } from '@trackt/shared';
import {
  catalogMedia,
  createCatalogDb,
  runCatalogMigrations,
  type CatalogDb,
} from '../src/db/index.js';
import { refreshLatestChapters } from '../src/latest-chapters.js';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL_CATALOG_CHAPTERS ??
  'postgres://trackt:trackt@localhost:5433/trackt_catalog_chapters_test';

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

const ongoing = {
  id: canonicalMediaId('manga', 30002),
  kind: 'manga' as const,
  title: 'Berserk',
  status: 'airing' as const,
  partCount: null,
  externalIds: { anilist: 30002, mal: 2 },
  metadata: { format: 'manga' },
};
const finished = {
  id: canonicalMediaId('manga', 30025),
  kind: 'manga' as const,
  title: 'Ping Pong',
  status: 'ended' as const,
  partCount: 55,
  externalIds: { anilist: 30025 },
};

/** MangaDex links Berserk to MangaUpdates; MangaUpdates says 386. */
function upstream(seen: string[]): typeof fetch {
  const routes: Record<string, unknown> = {
    'api.mangadex.org/manga': {
      data: [{ id: 'md-berserk', attributes: { links: { al: '30002', mu: 'njeqwry' } } }],
    },
    'api.mangadex.org/manga/md-berserk': {
      data: { id: 'md-berserk', attributes: { links: { al: '30002', mu: 'njeqwry' } } },
    },
    'api.mangadex.org/manga/md-berserk/aggregate': { volumes: {} },
    'api.mangaupdates.com/v1/series/51239621230': { latest_chapter: 386 },
  };
  return (async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const key = `${url.host}${url.pathname}`;
    seen.push(key);
    return key in routes
      ? new Response(JSON.stringify(routes[key]), { status: 200 })
      : new Response('{}', { status: 404 });
  }) as typeof fetch;
}

describe.runIf(available)('refreshLatestChapters (postgres)', () => {
  let db: CatalogDb;

  beforeAll(async () => {
    await runCatalogMigrations(TEST_DATABASE_URL);
    db = createCatalogDb(TEST_DATABASE_URL, { max: 1 });
  });

  beforeEach(async () => {
    await db.delete(catalogMedia);
    await db.insert(catalogMedia).values([ongoing, finished]);
  });

  afterAll(async () => {
    await db?.$client.end();
  });

  async function row(id: string) {
    const [found] = await db
      .select({
        metadata: catalogMedia.metadata,
        externalIds: catalogMedia.externalIds,
        partCount: catalogMedia.partCount,
        seq: catalogMedia.seq,
      })
      .from(catalogMedia)
      .where(eq(catalogMedia.id, id));
    return found!;
  }

  it('stores the latest chapter and the resolved ids on ongoing works only', async () => {
    const seen: string[] = [];
    const report = await refreshLatestChapters(db, { delayMs: 0, fetchImpl: upstream(seen) });

    expect(report).toMatchObject({ checked: 1, updated: 1, unmatched: 0, failed: [] });
    expect(await row(ongoing.id)).toMatchObject({
      partCount: null,
      metadata: { format: 'manga', latestChapter: 386 },
      externalIds: { anilist: 30002, mal: 2, mangadex: 'md-berserk', mangaupdates: 51239621230 },
    });
    expect((await row(finished.id)).metadata).toEqual({});
  });

  it('writes nothing when nothing moved', async () => {
    await refreshLatestChapters(db, { delayMs: 0, fetchImpl: upstream([]) });
    const before = await row(ongoing.id);

    const seen: string[] = [];
    const report = await refreshLatestChapters(db, { delayMs: 0, fetchImpl: upstream(seen) });

    expect(report.updated).toBe(0);
    expect((await row(ongoing.id)).seq).toBe(before.seq);
    expect(seen).not.toContain('api.mangadex.org/manga');
  });
});

describe.runIf(!available)('refreshLatestChapters (postgres)', () => {
  it.skip('skipped: catalog Postgres not reachable — run docker compose -f docker-compose.dev.yml up -d', () => {});
});
