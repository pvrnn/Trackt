import { sql } from 'drizzle-orm';
import { visibleMediaSql, type Db } from '@trackt/db';
import {
  PROFILE_GRAPH_GENRE_LIMIT,
  PROFILE_GRAPH_TITLE_LIMIT,
  type LogStatus,
  type MediaKind,
  type ProfileGraph,
} from '@trackt/shared';

/**
 * The profile nebula. Past the cap, the watchlist goes first and then the
 * titles touched longest ago, so the cut keeps what the subject actually tracks.
 */
export async function loadProfileGraph(
  db: Db,
  userId: string,
  limit = PROFILE_GRAPH_TITLE_LIMIT,
): Promise<ProfileGraph> {
  const visible = visibleMediaSql(sql.raw('m.'));
  const [library, edges] = await Promise.all([
    db.execute(sql`
      SELECT m.id, m.slug, m.kind, m.title, m.genres, um.status,
             CASE WHEN um.status = 'planned' THEN NULL
                  ELSE COALESCE(um.started_at, um.finished_at, um.created_at::date)::text
             END AS since,
             count(*) OVER ()::int AS total
      FROM user_media um
      JOIN media m ON m.id = um.media_id
      WHERE um.user_id = ${userId} AND ${visible}
      ORDER BY (um.status = 'planned'), um.updated_at DESC, m.id
      LIMIT ${limit}
    `),
    // Titles outside the cap or hidden by visibility drop out below, by index lookup.
    db.execute(sql`
      SELECT DISTINCT r.from_id, r.to_id FROM media_relation r
      JOIN user_media a ON a.media_id = r.from_id AND a.user_id = ${userId}
      JOIN user_media b ON b.media_id = r.to_id AND b.user_id = ${userId}
    `),
  ]);
  const rows = [...library];
  if (rows.length === 0) return { genres: [], titles: [], relations: [], total: 0 };

  const counts = new Map<string, number>();
  for (const row of rows) {
    for (const genre of new Set(row.genres as string[])) {
      counts.set(genre, (counts.get(genre) ?? 0) + 1);
    }
  }
  // A genre only one title carries links nothing, so it would be a dead leaf.
  const genres = [...counts]
    .filter(([, count]) => count >= 2)
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .slice(0, PROFILE_GRAPH_GENRE_LIMIT)
    .map(([name, count]) => ({ name, count }));
  const genreIndex = new Map(genres.map((genre, index) => [genre.name, index]));

  const titleIndex = new Map<string, number>();
  const titles = rows.map((row, index) => {
    titleIndex.set(row.id as string, index);
    return {
      id: row.id as string,
      slug: row.slug as string,
      kind: row.kind as MediaKind,
      title: row.title as string,
      status: row.status as LogStatus,
      since: (row.since as string | null) ?? null,
      genres: [...new Set(row.genres as string[])]
        .map((genre) => genreIndex.get(genre))
        .filter((index) => index !== undefined),
    };
  });

  const seen = new Set<string>();
  const relations: [number, number][] = [];
  for (const edge of edges) {
    const a = titleIndex.get(edge.from_id as string);
    const b = titleIndex.get(edge.to_id as string);
    if (a === undefined || b === undefined) continue;
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    relations.push([a, b]);
  }

  return { genres, titles, relations, total: Number(rows[0]!.total) };
}
