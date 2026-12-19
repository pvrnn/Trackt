import { and, eq, inArray, count, max } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import {
  buildProviderMediaRow,
  canViewMedia,
  insertNewProviderMedia,
  media,
  mediaPart,
  progress,
  favorite,
  rating,
  userMedia,
  type Db,
} from '@trackt/db';
import { fetchCatalogMedia } from '@trackt/shared';

export type MatchMediaRow = typeof media.$inferSelect;

export interface CatalogAccess {
  catalogUrl: string | undefined;
  timeoutMs: number;
  logger: FastifyBaseLogger;
}

/** Catalog fetches in flight at once while a match list is served. */
const MATERIALIZE_CONCURRENCY = 4;

/**
 * The instance's visible rows for these ids, pulling any it has never served
 * from the central catalog first: a shortlist can name catalog works, and a
 * picker needs their cover, kind and slug — the same one-time materialization a
 * search hit gets (ADR-0002).
 */
export async function loadMatchMedia(
  db: Db,
  ids: readonly string[],
  catalog: CatalogAccess,
): Promise<Map<string, MatchMediaRow>> {
  const unique = [...new Set(ids)];
  const rows = new Map<string, MatchMediaRow>();
  if (unique.length === 0) return rows;

  for (const row of await db.select().from(media).where(inArray(media.id, unique))) {
    rows.set(row.id, row);
  }

  const missing = unique.filter((id) => !rows.has(id));
  const { catalogUrl } = catalog;
  if (catalogUrl && missing.length > 0) {
    let next = 0;
    const runners = Array.from(
      { length: Math.min(MATERIALIZE_CONCURRENCY, missing.length) },
      async () => {
        for (;;) {
          const id = missing[next++];
          if (id === undefined) return;
          try {
            const hit = await fetchCatalogMedia(catalogUrl, id, { timeoutMs: catalog.timeoutMs });
            if (!hit) continue;
            const [persisted] = await insertNewProviderMedia(db, [buildProviderMediaRow(hit)]);
            if (persisted) rows.set(id, persisted);
          } catch (error) {
            catalog.logger.warn({ err: error, id }, 'failed to materialize an import candidate');
          }
        }
      },
    );
    await Promise.all(runners);
  }

  for (const [id, row] of rows) if (!canViewMedia(row)) rows.delete(id);
  return rows;
}

export async function loadMatchLogs(db: Db, userId: string, ids: string[]) {
  if (!ids.length) return new Map<string, never>();
  const parts = db
    .select({
      id: mediaPart.mediaId,
      checked: count().as('checked'),
      furthest: max(mediaPart.number).as('furthest'),
    })
    .from(mediaPart)
    .innerJoin(progress, eq(progress.partId, mediaPart.id))
    .where(and(eq(progress.userId, userId), inArray(mediaPart.mediaId, ids)))
    .groupBy(mediaPart.mediaId)
    .as('parts');
  const rows = await db
    .select({
      log: userMedia,
      checked: parts.checked,
      furthest: parts.furthest,
      score: rating.score,
      pin: favorite.mediaId,
    })
    .from(userMedia)
    .leftJoin(parts, eq(parts.id, userMedia.mediaId))
    .leftJoin(
      rating,
      and(
        eq(rating.userId, userId),
        eq(rating.targetType, 'media'),
        eq(rating.targetId, userMedia.mediaId),
      ),
    )
    .leftJoin(favorite, and(eq(favorite.userId, userId), eq(favorite.mediaId, userMedia.mediaId)))
    .where(and(eq(userMedia.userId, userId), inArray(userMedia.mediaId, ids)));
  return new Map(
    rows.map((row) => [
      row.log.mediaId,
      {
        log: row.log,
        checked: row.checked ?? 0,
        furthest: Number(row.furthest ?? 0),
        rated: row.score !== null,
        favourite: !!row.pin,
      },
    ]),
  );
}
