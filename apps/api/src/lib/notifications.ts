import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '@trackt/db';
import { IMPORT_SOURCES } from '@trackt/imports';
import {
  NOTIFICATION_LIMIT,
  NOTIFICATION_WINDOW_DAYS,
  NEWS_BY_MEDIA_LIMIT,
  type MediaKind,
  type Notification,
  type NotificationList,
} from '@trackt/shared';
import { loadNewsForMedia, type NewsOptions } from './news.js';

/**
 * The bell's list, derived on read from rows the instance already keeps:
 * friendship, import_run, and the catalog's news about tracked works. Only
 * read state is stored (`notification_read`), keyed by the ids made here, so
 * an id must change when its subject happens again (a re-sent request, a
 * re-made friendship) or the second one would arrive already read.
 */

/** Tracked works asked for news; each is one memoized by-media read. */
const NEWS_SOURCES = 8;

type Draft = Notification extends infer T
  ? T extends Notification
    ? Omit<T, 'read'>
    : never
  : never;

const iso = (value: unknown) => new Date(value as string).toISOString();

async function friendNotifications(db: Db, viewerId: string, since: Date): Promise<Draft[]> {
  const rows = await db.execute(sql`
    SELECT u.id, u.display_username AS username, u.name, u.image,
           f.status, f.requested_by, f.created_at, f.responded_at
    FROM friendship f
    JOIN "user" u ON u.id = CASE WHEN f.user_a_id = ${viewerId}::uuid THEN f.user_b_id ELSE f.user_a_id END
    WHERE (f.user_a_id = ${viewerId}::uuid OR f.user_b_id = ${viewerId}::uuid)
      AND u.display_username IS NOT NULL
      AND (
        (f.requested_by <> ${viewerId}::uuid AND (f.status = 'pending' OR f.created_at >= ${since.toISOString()}::timestamptz))
        OR (f.requested_by = ${viewerId}::uuid AND f.status = 'accepted' AND f.responded_at >= ${since.toISOString()}::timestamptz)
      )
  `);
  if (rows.length === 0) return [];

  const requesters = [...rows]
    .filter((row) => row.requested_by !== viewerId)
    .map((row) => row.id as string);
  const inCommon = new Map<string, number>();
  if (requesters.length > 0) {
    const counts = await db.execute(sql`
      SELECT other.user_id, count(*)::int AS count
      FROM user_media mine
      JOIN user_media other ON other.media_id = mine.media_id
      WHERE mine.user_id = ${viewerId}::uuid AND other.user_id IN ${requesters}
      GROUP BY other.user_id
    `);
    for (const row of counts) inCommon.set(row.user_id as string, Number(row.count));
  }

  return [...rows].map((row): Draft => {
    const user = {
      id: row.id as string,
      username: row.username as string,
      name: row.name as string,
      image: row.image as string | null,
    };
    if (row.requested_by === viewerId) {
      const at = iso(row.responded_at);
      return {
        kind: 'friend_accepted',
        id: `friend-accepted:${user.id}:${Date.parse(at)}`,
        at,
        user,
      };
    }
    const at = iso(row.created_at);
    return {
      kind: 'friend_request',
      id: `friend-request:${user.id}:${Date.parse(at)}`,
      at,
      user,
      titlesInCommon: inCommon.get(user.id) ?? 0,
      accepted: row.status === 'accepted',
    };
  });
}

const RunResultSchema = z.object({
  plan: z.object({ matched: z.number(), total: z.number() }),
});

async function importNotifications(db: Db, viewerId: string, since: Date): Promise<Draft[]> {
  const [runs, waiting] = await Promise.all([
    db.execute(sql`
      SELECT id, source, state, result, error_kind, done, total, finished_at
      FROM import_run
      WHERE user_id = ${viewerId}::uuid
        AND state IN ('completed', 'failed')
        AND finished_at >= ${since.toISOString()}::timestamptz
    `),
    db.execute(sql`
      SELECT source, count(*)::int AS count FROM import_match
      WHERE user_id = ${viewerId}::uuid AND resolved_at IS NULL
      GROUP BY source
    `),
  ]);
  const waitingBySource = new Map(
    [...waiting].map((row) => [row.source as string, Number(row.count)]),
  );
  // Only the newest run of a source asks for its waiting rows: they are the source's, not the run's.
  const newestRunBySource = new Map<string, string>();
  for (const row of [...runs].sort((a, b) =>
    iso(b.finished_at).localeCompare(iso(a.finished_at)),
  )) {
    if (!newestRunBySource.has(row.source as string)) {
      newestRunBySource.set(row.source as string, row.id as string);
    }
  }

  return [...runs].map((row): Draft => {
    const source = row.source as string;
    const sourceLabel = IMPORT_SOURCES[source as keyof typeof IMPORT_SOURCES]?.label ?? source;
    const base = {
      id: `import:${row.id as string}`,
      at: iso(row.finished_at),
      source,
      sourceLabel,
    };
    if (row.state === 'failed') {
      return {
        ...base,
        kind: 'import_failed',
        errorKind: (row.error_kind as string | null) ?? null,
      };
    }
    const parsed = RunResultSchema.safeParse(row.result);
    return {
      ...base,
      kind: 'import_done',
      matched: parsed.success ? parsed.data.plan.matched : Number(row.done),
      total: parsed.success ? parsed.data.plan.total : Number(row.total),
      waiting: newestRunBySource.get(source) === row.id ? (waitingBySource.get(source) ?? 0) : 0,
    };
  });
}

async function newsNotifications(
  db: Db,
  viewerId: string,
  since: Date,
  catalogUrl: string | undefined,
  options: NewsOptions,
): Promise<Draft[]> {
  if (!catalogUrl) return [];
  const tracked = await db.execute(sql`
    SELECT m.id, m.slug, m.title, m.kind, m.cover_url
    FROM user_media um
    JOIN media m ON m.id = um.media_id
    WHERE um.user_id = ${viewerId}::uuid AND um.status <> 'dropped' AND m.deleted_at IS NULL
    ORDER BY um.updated_at DESC
    LIMIT ${NEWS_SOURCES}
  `);

  // Same limit as the media page's strip, so the two share one memo entry per work.
  const strips = await Promise.all(
    [...tracked].map((row) =>
      loadNewsForMedia(catalogUrl, { id: row.id as string, limit: NEWS_BY_MEDIA_LIMIT }, options),
    ),
  );

  const seen = new Set<string>();
  const drafts: Draft[] = [];
  [...tracked].forEach((row, index) => {
    for (const article of strips[index]!.articles) {
      if (seen.has(article.id) || Date.parse(article.publishedAt) < since.getTime()) continue;
      seen.add(article.id);
      drafts.push({
        kind: 'news',
        id: `news:${article.id}`,
        at: article.publishedAt,
        article: {
          slug: article.slug,
          title: article.title,
          topic: article.topic,
          coverUrl: article.coverUrl,
        },
        media: {
          id: row.id as string,
          slug: row.slug as string,
          title: row.title as string,
          kind: row.kind as MediaKind,
          coverUrl: row.cover_url as string | null,
        },
      });
    }
  });
  return drafts;
}

export async function loadNotifications(
  db: Db,
  viewerId: string,
  catalogUrl: string | undefined,
  options: NewsOptions,
  now: Date = new Date(),
): Promise<NotificationList> {
  const since = new Date(now.getTime() - NOTIFICATION_WINDOW_DAYS * 86_400_000);
  const groups = await Promise.all([
    friendNotifications(db, viewerId, since),
    importNotifications(db, viewerId, since),
    newsNotifications(db, viewerId, since, catalogUrl, options),
  ]);
  const drafts = groups
    .flat()
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, NOTIFICATION_LIMIT);
  if (drafts.length === 0) return { notifications: [], unread: 0 };

  const readRows = await db.execute(sql`
    SELECT notification_id FROM notification_read
    WHERE user_id = ${viewerId}::uuid AND notification_id IN ${drafts.map((draft) => draft.id)}
  `);
  const read = new Set([...readRows].map((row) => row.notification_id as string));

  const notifications = drafts.map(
    (draft) => ({ ...draft, read: read.has(draft.id) }) as Notification,
  );
  return { notifications, unread: notifications.filter((item) => !item.read).length };
}

export async function markNotificationsRead(
  db: Db,
  viewerId: string,
  ids: readonly string[],
): Promise<void> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return;
  const values = sql.join(
    unique.map((id) => sql`(${viewerId}::uuid, ${id})`),
    sql`, `,
  );
  await db.execute(sql`
    INSERT INTO notification_read (user_id, notification_id) VALUES ${values}
    ON CONFLICT DO NOTHING
  `);
}
