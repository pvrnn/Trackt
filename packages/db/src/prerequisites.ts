import { sql } from 'drizzle-orm';
import type { Db } from './index.js';
import {
  fetchCatalogPrerequisites,
  prerequisiteGraph,
  type PrerequisiteGraph,
} from '@trackt/shared';

export function unlocked(id: string, parents: PrerequisiteGraph, completed: ReadonlySet<string>) {
  const seen = new Set([id]);
  const pending = [...(parents[id] ?? [])];
  while (pending.length) {
    const parent = pending.pop()!;
    if (!completed.has(parent) || parent === id || parents[parent]?.includes(parent)) return false;
    if (seen.has(parent)) continue;
    seen.add(parent);
    pending.push(...(parents[parent] ?? []));
  }
  return true;
}

export async function eligibleSuggestions<T extends { id: string }>(
  db: Db,
  env: { CATALOG_URL?: string | undefined; CATALOG_RELATIONS_TIMEOUT_MS: number },
  items: T[],
  completed: ReadonlySet<string>,
  graph?: PrerequisiteGraph,
  onUnavailable?: () => void,
  provided?: PrerequisiteGraph,
): Promise<T[]> {
  if (!items.length) return [];
  const ids = items.map((item) => item.id);
  const providers = new Set<string>();
  const local = await prerequisiteGraph(ids, async (batch) => {
    const rows = await db.execute<{
      id: string;
      kind: string;
      source: string;
      season: number | null;
      show: string | null;
      parents: string[];
    }>(sql`
          SELECT m.id, m.kind, m.source, m.season_number AS season, m.external_ids->>'tmdb' AS show,
            ARRAY(
              SELECT r.from_id FROM media_relation r
              JOIN media prev ON prev.id=r.from_id
              WHERE r.to_id = m.id AND r.type IN ('sequel','spinoff')
              AND NOT (r.type='sequel' AND (prev.year > m.year IS TRUE OR EXISTS (
                SELECT 1 FROM media_relation back
                WHERE back.from_id=m.id AND back.to_id=r.from_id AND back.type='spinoff'
              )))
              UNION
              SELECT r.to_id FROM media_relation r
              JOIN media original ON original.id=r.to_id
              WHERE r.from_id=m.id AND r.type='sequel' AND original.year<m.year
            ) AS parents
          FROM media m WHERE m.id IN (${sql.join(
            batch.map((id) => sql`${id}`),
            sql`,`,
          )})
        `);
    for (const row of rows) if (row.source === 'provider') providers.add(row.id);
    return [...rows];
  });
  const candidates = ids.filter((id) => providers.has(id));
  if (provided || (env.CATALOG_URL && candidates.length)) {
    try {
      const remote =
        provided ??
        (await fetchCatalogPrerequisites(
          env.CATALOG_URL!,
          candidates,
          env.CATALOG_RELATIONS_TIMEOUT_MS,
        ));
      for (const [id, parents] of Object.entries(remote ?? {})) {
        const stored = local[id] ?? [];
        // AniList seasons may have a number but only the catalog has their edges.
        const combined = parents.length ? stored.filter((parent) => parent !== id) : stored;
        local[id] = [...new Set([...combined, ...parents])];
      }
    } catch {
      onUnavailable?.();
      return [];
    }
  }
  if (graph) Object.assign(graph, local);
  return items.filter((item) => unlocked(item.id, local, completed));
}

export async function completedWorks(db: Db, userId: string) {
  const rows = await db.execute<{ id: string }>(sql`
    SELECT media_id AS id FROM user_media WHERE user_id=${userId} AND status='completed'
  `);
  return new Set(rows.map((row) => row.id));
}
