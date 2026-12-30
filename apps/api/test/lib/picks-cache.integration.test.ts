import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { Redis } from 'ioredis';
import { expect, it, vi } from 'vitest';
import { loadEnv } from '@trackt/shared';
import type { Db } from '@trackt/db';
import { createPicksCache } from '../../src/lib/picks-cache.js';

// Use a disposable Redis so the BullMQ consumer cannot claim development jobs.
const url = process.env.TEST_REDIS_URL_PICKS;
it.runIf(url)(
  'isolates viewers, shares cold loads, refreshes stale entries and debounces writes',
  async () => {
    const redis = new Redis(url!);
    const app = Fastify();
    const first = randomUUID(),
      second = randomUUID(),
      id = randomUUID();
    const env = loadEnv({ NODE_ENV: 'test', REDIS_URL: url!, CATALOG_URL: '' });
    let preferredKinds: string[] | null = null;
    const db = {
      select: () => ({ from: () => ({ where: async () => [{ preferredKinds }] }) }),
      execute: async () => [{ id, known: false, completed: false }],
    } as unknown as Db;
    app.decorate('deps', { db, env, picksRedis: redis });
    const generate = vi.fn(async (userId: string) => ({
      graph: {},
      shelves: [
        {
          kind: 'movie' as const,
          genre: null,
          items: [
            {
              id,
              title: userId,
              kind: 'movie' as const,
              slug: 'a',
              year: null,
              status: null,
              coverUrl: null,
              description: null,
              seasonNumber: null,
            },
          ],
        },
      ],
    }));
    const read = createPicksCache(app, generate);
    try {
      await redis.ping();
      await Promise.all([read(first), read(first)]);
      expect(generate).toHaveBeenCalledTimes(1);
      expect((await read(second)).shelves[0]?.items[0]?.title).toBe(second);
      expect((await read(first)).shelves[0]?.items[0]?.title).toBe(first);
      expect(generate).toHaveBeenCalledTimes(2);
      const key = 'recommendations:v3:offline:' + first;
      expect(await redis.ttl(key)).toBeGreaterThan(6 * 86400);
      const entry = JSON.parse((await redis.get(key))!);
      entry.createdAt -= 86400001;
      entry.shelves[0].items[0].title = 'stale';
      await redis.set(key, JSON.stringify(entry));
      expect((await read(first)).shelves[0]?.items[0]?.title).toBe('stale');
      await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(3), { timeout: 3000 });
      for (let i = 0; i < 20; i++) app.deps.refreshPicks!(second);
      await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(4), { timeout: 5000 });
      expect((await read(first)).shelves[0]?.items[0]?.title).toBe(first);
      preferredKinds = ['movie'];
      await read(first);
      expect(generate).toHaveBeenLastCalledWith(first, ['movie']);
      await read(first);
      expect(generate).toHaveBeenCalledTimes(5);
      redis.disconnect();
      await read(second);
      expect(generate).toHaveBeenCalledTimes(6);
    } finally {
      await app.close();
      redis.disconnect();
    }
  },
  12000,
);
