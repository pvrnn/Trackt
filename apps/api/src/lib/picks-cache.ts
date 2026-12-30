import { Queue, Worker } from 'bullmq';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { visibleMediaSql, type Db } from '@trackt/db';
import {
  CatalogVersionSchema,
  PicksSchema,
  PrerequisiteGraphSchema,
  QUEUES,
  type Picks,
  type MediaKind,
} from '@trackt/shared';
import { loadPreferredKinds } from './me.js';
import { unlocked } from './prerequisites.js';

const DAY = 86_400_000;
const PoolSchema = PicksSchema.pick({ shelves: true }).extend({
  graph: PrerequisiteGraphSchema,
  central: z.boolean().optional(),
});
export type PicksPool = z.infer<typeof PoolSchema>;
const Entry = PoolSchema.extend({ createdAt: z.number(), version: z.number().nullable() });

export function presentPicks(pool: PicksPool, chatEnabled: boolean, now = Date.now()): Picks {
  const main = pool.shelves.filter((s) => (s.type ? s.type === 'top' : !s.genre));
  const slot = Math.floor(now / (DAY / 4));
  const preview = [];
  // Rotate through the best matches more often than the long tail.
  for (let rank = 0; rank < 4; rank++) {
    for (const shelf of main) {
      if (rank >= shelf.items.length || preview.length === 4) continue;
      const window = Math.min(shelf.items.length, slot % 4 === 3 ? 50 : 12);
      const start = (slot % 4 === 3 ? 12 + Math.floor(slot / 4) : slot) % window;
      preview.push(shelf.items[(start + rank) % window]!);
    }
  }
  const used = new Set<string>();
  const shelves = pool.shelves
    .map((s) => {
      const items = s.items.filter((i) => !used.has(i.id)).slice(0, 10);
      for (const i of items) used.add(i.id);
      return { ...s, items };
    })
    .filter((s) => s.items.length);
  return { chatEnabled, shelves, ...(preview.length ? { preview } : {}) };
}

export async function filterCachedPicks(
  db: Db,
  userId: string,
  pool: PicksPool,
): Promise<PicksPool> {
  const ids = new Set(pool.shelves.flatMap((s) => s.items.map((i) => i.id)));
  for (const parents of Object.values(pool.graph)) for (const parent of parents) ids.add(parent);
  if (!ids.size) return pool;
  const rows = await db.execute<{ id: string; completed: boolean; known: boolean }>(sql`
    SELECT requested.id, u.status='completed' AS completed,
      (u.media_id IS NOT NULL OR f.media_id IS NOT NULL OR r.target_id IS NOT NULL OR EXISTS(
        SELECT 1 FROM progress p JOIN media_part mp ON mp.id=p.part_id
        WHERE p.user_id=${userId} AND mp.media_id=m.id
      )) AS known
    FROM unnest(string_to_array(${[...ids].join(',')}, ',')::uuid[]) AS requested(id)
    LEFT JOIN media m ON m.id=requested.id
    LEFT JOIN user_media u ON u.media_id=m.id AND u.user_id=${userId}
    LEFT JOIN favorite f ON f.media_id=m.id AND f.user_id=${userId}
    LEFT JOIN rating r ON r.target_id=m.id AND r.target_type='media' AND r.user_id=${userId}
    WHERE (m.id IS NULL AND ${!!pool.central}) OR ${visibleMediaSql(sql.raw('m.'))}
  `);
  const completed = new Set(rows.filter((r) => r.completed).map((r) => r.id));
  const unseen = new Set(rows.filter((r) => !r.known).map((r) => r.id));
  return {
    graph: pool.graph,
    central: pool.central,
    shelves: pool.shelves.map((s) => ({
      ...s,
      items: s.items.filter((i) => unseen.has(i.id) && unlocked(i.id, pool.graph, completed)),
    })),
  };
}

export function createPicksCache(
  app: FastifyInstance,
  generate: (
    userId: string,
    preferredKinds: MediaKind[] | null,
  ) => Promise<PicksPool & { cacheable?: boolean }>,
  onCatalogChange?: () => void,
) {
  const { picksRedis: redis, db, env } = app.deps;
  if (!redis || !db)
    return async (id: string) => generate(id, db ? await loadPreferredKinds(db, id) : null);
  const connection = { url: env.REDIS_URL };
  const queue = new Queue<{ userId: string }>(QUEUES.picks, {
    connection,
    defaultJobOptions: {
      removeOnComplete: true,
      removeOnFail: 50,
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
    },
  });
  const warn = (err: unknown) => app.log.warn({ err }, 'recommendation cache unavailable');
  const key = (id: string, kinds: MediaKind[] | null) =>
    `recommendations:v3:${env.CATALOG_URL ? 'central' : 'offline'}:${id}${kinds ? ':' + kinds.join(',') : ''}`;
  let version: number | null = null;
  async function checkVersion() {
    if (!env.CATALOG_URL) return;
    try {
      const response = await fetch(new URL('/v1/catalog/version', env.CATALOG_URL), {
        signal: AbortSignal.timeout(3000),
      });
      if (response.ok) {
        const next = CatalogVersionSchema.parse(await response.json()).version;
        if (next !== version) onCatalogChange?.();
        version = next;
      }
    } catch (err) {
      warn(err);
    }
  }
  void checkVersion();
  const timer = setInterval(() => void checkVersion(), 300_000);
  timer.unref();
  const running = new Map<string, Promise<PicksPool & { cacheable?: boolean }>>();
  function rebuild(userId: string, kinds: MediaKind[] | null) {
    const cacheKey = key(userId, kinds);
    const pending = running.get(cacheKey);
    if (pending) return pending;
    const createdAt = Date.now();
    const snapshot = version;
    const job = generate(userId, kinds)
      .then(async (pool) => {
        if (pool.cacheable !== false && redis?.status === 'ready') {
          if (pool.shelves.length)
            await redis
              .set(
                cacheKey,
                JSON.stringify({ ...pool, createdAt, version: snapshot }),
                'PX',
                7 * DAY,
              )
              .catch(warn);
          else await redis.del(cacheKey).catch(warn);
        }
        return pool;
      })
      .finally(() => running.delete(cacheKey));
    running.set(cacheKey, job);
    return job;
  }
  // The API owns the ranking dependencies. Its consumer stays available when imports sleep.
  const worker = new Worker<{ userId: string }>(
    QUEUES.picks,
    async (job) => {
      const { userId } = job.data;
      const kinds = await loadPreferredKinds(db, userId);
      const pending = running.get(key(userId, kinds));
      if (pending && job.name !== 'daily') await pending;
      const pool = await rebuild(userId, kinds);
      if (pool.cacheable === false) throw new Error('Prerequisite lookup unavailable');
    },
    { connection, concurrency: 2 },
  );
  worker.on('error', warn);
  worker.on('failed', (_, err) => warn(err));
  queue.on('error', warn);
  app.addHook('onClose', async () => {
    clearInterval(timer);
    await Promise.all([worker.close(), queue.close()]);
  });
  const refresh = (userId: string, debounce = true) => {
    if (redis.status !== 'ready') return;
    void queue
      .add(
        'refresh',
        { userId },
        {
          delay: debounce ? 2500 : 0,
          deduplication: {
            id: userId,
            ttl: 2500,
            extend: debounce,
            replace: debounce,
          },
        },
      )
      .catch(warn);
  };
  app.deps.refreshPicks = refresh;
  return async (userId: string) => {
    const kinds = await loadPreferredKinds(db, userId);
    if (redis.status !== 'ready') return rebuild(userId, kinds);
    const raw = await redis.get(key(userId, kinds)).catch(warn);
    let pool;
    if (raw) {
      try {
        pool = Entry.parse(JSON.parse(raw));
      } catch (err) {
        warn(err);
      }
    }
    const age = pool ? Date.now() - pool.createdAt : 0;
    void queue
      .add('daily', { userId }, { jobId: 'daily-' + userId, delay: DAY, removeOnFail: true })
      .catch(warn);
    if (!pool || age >= 7 * DAY || (version !== null && pool.version !== version))
      return rebuild(userId, kinds);
    if (age >= DAY) refresh(userId, false);
    const filtered = await filterCachedPicks(db, userId, pool);
    if (!filtered.shelves.some((s) => s.items.length)) return rebuild(userId, kinds);
    return filtered;
  };
}
