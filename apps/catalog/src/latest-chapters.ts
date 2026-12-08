import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { catalogMedia, type CatalogDb } from './db/index.js';
import { lookupLatestChapter, type LatestChapterOptions } from './lib/latest-chapter.js';

export interface LatestChaptersReport {
  checked: number;
  updated: number;
  unmatched: number;
  failed: { id: string; error: string }[];
}

export interface RefreshLatestChaptersOptions extends LatestChapterOptions {
  /** Pause between works, so neither upstream sees more than a few requests a second. */
  delayMs?: number;
  limit?: number;
  log?: (line: string) => void;
}

/**
 * Store `metadata.latestChapter` on every ongoing manga and webtoon that has no
 * chapter total. `partCount` is left alone: it is the final count the instance
 * validates check-ins against, and a lagging running count must not reject the
 * chapter someone just read.
 *
 * A row is written only when something changed — every write bumps `seq`.
 */
export async function refreshLatestChapters(
  db: CatalogDb,
  { delayMs = 500, limit, log = () => {}, ...lookupOptions }: RefreshLatestChaptersOptions = {},
): Promise<LatestChaptersReport> {
  const query = db
    .select({
      id: catalogMedia.id,
      title: catalogMedia.title,
      synonyms: catalogMedia.synonyms,
      externalIds: catalogMedia.externalIds,
      metadata: catalogMedia.metadata,
    })
    .from(catalogMedia)
    .where(
      and(
        inArray(catalogMedia.kind, ['manga', 'webtoon']),
        inArray(catalogMedia.status, ['airing', 'publishing']),
        isNull(catalogMedia.partCount),
        isNull(catalogMedia.deletedAt),
      ),
    )
    .orderBy(sql`(${catalogMedia.metadata}->>'providerPopularity')::int desc nulls last`);
  const rows = limit === undefined ? await query : await query.limit(limit);

  const report: LatestChaptersReport = { checked: 0, updated: 0, unmatched: 0, failed: [] };
  for (const [index, row] of rows.entries()) {
    if (index > 0 && delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    report.checked += 1;
    try {
      const { latestChapter, externalIds } = await lookupLatestChapter(row, lookupOptions);
      if (latestChapter === null) report.unmatched += 1;

      const metadataPatch =
        latestChapter !== null && row.metadata.latestChapter !== latestChapter
          ? { latestChapter }
          : {};
      const idsPatch = Object.fromEntries(
        Object.entries(externalIds).filter(([key, value]) => row.externalIds[key] !== value),
      );
      if (Object.keys(metadataPatch).length === 0 && Object.keys(idsPatch).length === 0) continue;

      await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('catalog-publish', 0))`);
        await tx
          .update(catalogMedia)
          .set({
            metadata: sql`${catalogMedia.metadata} || ${JSON.stringify(metadataPatch)}::jsonb`,
            externalIds: sql`${catalogMedia.externalIds} || ${JSON.stringify(idsPatch)}::jsonb`,
          })
          .where(eq(catalogMedia.id, row.id));
      });
      report.updated += 1;
      log(`${row.title}: ${String(row.metadata.latestChapter ?? '–')} → ${latestChapter ?? '–'}`);
    } catch (error) {
      report.failed.push({ id: row.id, error: (error as Error).message });
      log(`${row.title}: failed (${(error as Error).message})`);
    }
  }
  return report;
}
