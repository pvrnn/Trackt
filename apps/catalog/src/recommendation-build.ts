import { sql } from 'drizzle-orm';
import { mediaAudience, qualityScores } from '@trackt/shared';
import { catalogMediaRecommendation, type CatalogDb } from './db/index.js';
import { createRanker, RECOMMENDATION_VERSION, type Work } from './recommendation-ranking.js';
import { parentIds } from './prerequisites.js';

function strings(value: unknown) {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string' && v.length > 0)
    : [];
}

export async function refreshRecommendations(
  db: CatalogDb,
  progress?: (done: number, total: number) => void,
) {
  return db.transaction(
    async (tx) => {
      const [lock] = await tx.execute<{ ok: boolean }>(
        sql`SELECT pg_try_advisory_xact_lock(hashtext('catalog_recommendations')) as ok`,
      );
      if (!lock?.ok) throw new Error('Another recommendation refresh is in progress');
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('catalog-publish', 0))`);
      const rows = await tx.execute<
        Record<string, unknown> &
          Work & { rating: string | null; reach: string | null; votes: string | null }
      >(sql`
      SELECT m.id, m.seq, m.title, lower(trim(m.title)) as name, m.kind, m.genres,
        m.tags,m.settings,m.universes,m.universe_types as worlds,m.moods,
        m.metadata->>'pacing' AS pacing,m.metadata->'gameplayMechanics' AS gameplay,
        m.metadata->'recommendations' AS listed,
        m.search_popularity AS reach,m.search_rating_count AS votes,CASE WHEN m.metadata ? 'ratingMean' THEN m.metadata->>'ratingMean'
          ELSE m.search_score END AS rating,
        CASE m.kind
          WHEN 'series' THEN 'tv:' || (m.external_ids->>'tmdb')
          WHEN 'game' THEN 'steam:' || (m.external_ids->>'steam')
          WHEN 'movie' THEN 'collection:' || (m.metadata->'collection'->>'provider') || ':' || (m.metadata->'collection'->>'id')
        END AS key,
        coalesce(m.season_number,1)<=1 AND NOT m.genres && array['ecchi','hentai'] AS eligible,
        cardinality(${parentIds})>0 AS blocked
      FROM catalog_media m WHERE m.deleted_at IS NULL ORDER BY m.id
    `);
      const works = new Map<string, Work>();
      const quality = qualityScores(rows);
      for (const row of rows) {
        row.seq = Number(row.seq);
        row.listed = strings(row.listed);
        row.gameplay = strings(row.gameplay);
        row.related = new Set();
        row.popularity = 0;
        row.quality = quality.get(row.id)!.quality;
        row.audience = mediaAudience(row.reach, row.votes);
        works.set(row.id, row);
      }
      const edges = await tx.execute<{ from_id: string; to_id: string }>(
        sql`select from_id,to_id from catalog_media_relation`,
      );
      for (const edge of edges) {
        works.get(edge.from_id)?.related.add(edge.to_id);
        works.get(edge.to_id)?.related.add(edge.from_id);
      }
      const rank = createRanker(rows);
      const table = catalogMediaRecommendation;
      let done = 0;
      for (let i = 0; i < rows.length; i += 500) {
        const values = rows.slice(i, i + 500).map((source) => {
          const list = rank(source);
          return {
            sourceId: source.id,
            sourceSeq: source.seq,
            version: RECOMMENDATION_VERSION,
            popularity: source.popularity,
            quality: source.quality,
            targets: list.map((c) => c.work.id),
            scores: list.map((c) => c.score),
          };
        });
        // Publish the six IDs with the media entry. The catalog trigger bumps seq on each changed row.
        const changed = await tx.execute<{ id: string; seq: string }>(sql`
          UPDATE catalog_media m
          SET metadata = m.metadata || jsonb_build_object('similarIds', p.ids), updated_at = now()
          FROM jsonb_to_recordset(${JSON.stringify(values.map((v) => ({ id: v.sourceId, ids: v.targets.slice(0, 6) })))}::jsonb)
            AS p(id uuid, ids jsonb)
          WHERE m.id=p.id AND m.metadata->'similarIds' IS DISTINCT FROM p.ids
          RETURNING m.id,m.seq
        `);
        const sequences = new Map(changed.map((r) => [r.id, Number(r.seq)]));
        for (const row of values) row.sourceSeq = sequences.get(row.sourceId) ?? row.sourceSeq;
        await tx
          .insert(table)
          .values(values)
          .onConflictDoUpdate({
            target: table.sourceId,
            set: {
              sourceSeq: sql`excluded.source_seq`,
              version: sql`excluded.version`,
              popularity: sql`excluded.popularity`,
              quality: sql`excluded.quality`,
              targets: sql`excluded.targets`,
              scores: sql`excluded.scores`,
              updatedAt: sql`now()`,
            },
            setWhere: sql`(catalog_media_recommendation.source_seq,catalog_media_recommendation.version,catalog_media_recommendation.popularity,
            catalog_media_recommendation.quality,catalog_media_recommendation.targets,catalog_media_recommendation.scores)
          IS DISTINCT FROM (excluded.source_seq,excluded.version,excluded.popularity,excluded.quality,excluded.targets,excluded.scores)`,
          });
        done += values.length;
        progress?.(done, rows.length);
      }
      await tx.execute(
        sql`delete from catalog_media_recommendation r using catalog_media m where m.id=r.source_id and m.deleted_at is not null`,
      );
      return done;
    },
    { isolationLevel: 'repeatable read' },
  );
}
