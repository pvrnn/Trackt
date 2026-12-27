import { isDeepStrictEqual } from 'node:util';
import { gt, sql } from 'drizzle-orm';
import { loadCatalogEnv, normalizeGenres, normalizeMediaMetadata } from '@trackt/shared';
import { catalogMedia, createCatalogDb, runCatalogMigrations } from './db/index.js';

const { DATABASE_URL } = loadCatalogEnv();
await runCatalogMigrations(DATABASE_URL);
const db = createCatalogDb(DATABASE_URL);

try {
  let after: string | undefined;
  let updated = 0;
  for (;;) {
    const batch = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('catalog-publish', 0))`);
      const rows = await tx
        .select({
          id: catalogMedia.id,
          metadata: catalogMedia.metadata,
          genres: catalogMedia.genres,
        })
        .from(catalogMedia)
        .where(after ? gt(catalogMedia.id, after) : undefined)
        .orderBy(catalogMedia.id)
        .limit(500)
        .for('update');
      const changes = rows.flatMap(({ id, metadata, genres }) => {
        const next = {
          id,
          metadata: normalizeMediaMetadata(metadata),
          genres: normalizeGenres(genres),
        };
        return isDeepStrictEqual(metadata, next.metadata) && isDeepStrictEqual(genres, next.genres)
          ? []
          : [next];
      });
      if (changes.length) {
        await tx.execute(sql`
          UPDATE catalog_media AS m SET metadata = r.metadata, genres = r.genres
          FROM jsonb_to_recordset(${JSON.stringify(changes)}::jsonb)
            AS r(id uuid, metadata jsonb, genres text[])
          WHERE m.id = r.id
        `);
      }
      return { last: rows.at(-1)?.id, changed: changes.length };
    });
    if (!batch.last) break;
    after = batch.last;
    updated += batch.changed;
  }
  console.log(`Normalized ${updated} catalog works`);
} finally {
  await db.$client.end();
}
