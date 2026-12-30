import { prerequisiteGraph } from '@trackt/shared';
import type { CatalogDb } from './db/index.js';
import { sql } from 'drizzle-orm';

// Alias m is the candidate. A prequel spin-off can point back to the main work as its sequel.
export const parentIds = sql`ARRAY(
  SELECT r.from_id FROM catalog_media_relation r
  JOIN catalog_media prev ON prev.id=r.from_id
  WHERE r.to_id = m.id AND r.type IN ('sequel','spinoff')
  AND NOT (r.type='sequel' AND (prev.year > m.year IS TRUE OR EXISTS (
    SELECT 1 FROM catalog_media_relation back
    WHERE back.from_id=m.id AND back.to_id=r.from_id AND back.type='spinoff'
  )))
  UNION
  SELECT r.to_id FROM catalog_media_relation r
  JOIN catalog_media original ON original.id=r.to_id
  WHERE r.from_id=m.id AND r.type='sequel' AND original.year<m.year
)`;

export async function catalogPrerequisites(db: CatalogDb, ids: string[]) {
  return prerequisiteGraph(ids, async (batch) => {
    const rows = await db.execute<{
      id: string;
      kind: string;
      season: number | null;
      show: string | null;
      parents: string[];
    }>(sql`
          SELECT m.id, m.kind, m.season_number AS season, m.external_ids->>'tmdb' AS show,
            ${parentIds} AS parents
          FROM catalog_media m WHERE m.id IN (${sql.join(
            batch.map((id) => sql`${id}`),
            sql`,`,
          )})
        `);
    return [...rows];
  });
}
