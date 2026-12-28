import { createHash } from 'node:crypto';
import { z } from 'zod';
import { CatalogShowcaseResponseSchema, type FetchCatalogShowcaseResult } from '@trackt/shared';

/** Matches the route's `max-age`, so a shared cache and this one age together. */
export const SHOWCASE_FRESH_MS = 5 * 60_000;
/** Past this a stale batch is no longer worth serving instead of waiting. */
export const SHOWCASE_STALE_MS = 60 * 60_000;
/** Filters × offsets is unbounded; insertion order makes the first key the oldest. */
const MAX_ENTRIES = 200;
const REDIS_READ_TIMEOUT_MS = 50;

interface Entry<T> {
  value: T;
  fetchedAt: number;
}

export interface ShowcaseRedis {
  readonly status: string;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'PX', ttl: number): Promise<unknown>;
}

interface SharedStore<T> {
  read(key: string): Promise<Entry<T> | null>;
  write(key: string, entry: Entry<T>): Promise<void>;
}

const BatchSchema = z.object({
  fetchedAt: z.number().int(),
  value: CatalogShowcaseResponseSchema.extend({
    skipped: z.array(z.object({ id: z.string().nullable(), reason: z.string() })),
  }),
});

function redisKey(key: string): string {
  return 'trackt:showcase:v1:' + createHash('sha256').update(key).digest('hex');
}

export function showcaseStore(redis: ShowcaseRedis): SharedStore<FetchCatalogShowcaseResult> {
  return {
    async read(key) {
      // 'wait' is ioredis before the first command on a lazy connection.
      if (redis.status !== 'ready' && redis.status !== 'wait') return null;
      let timer: NodeJS.Timeout | undefined;
      try {
        const raw = await Promise.race([
          redis.get(redisKey(key)),
          new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), REDIS_READ_TIMEOUT_MS);
          }),
        ]);
        return raw ? BatchSchema.parse(JSON.parse(raw)) : null;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    },
    async write(key, entry) {
      if (redis.status === 'ready') {
        await redis.set(redisKey(key), JSON.stringify(entry), 'PX', SHOWCASE_FRESH_MS);
      }
    },
  };
}

export interface ShowcaseCacheOptions<T> {
  shared?: SharedStore<T>;
  now?: () => number;
  onRefreshError?: (error: unknown) => void;
}

export class ShowcaseCache<T> {
  private generation = 0;
  private clearedAt = -Infinity;
  private readonly entries = new Map<string, Entry<T>>();
  private readonly inflight = new Map<string, Promise<T | null>>();
  private readonly now: () => number;
  private readonly onRefreshError: (error: unknown) => void;
  private readonly shared?: SharedStore<T>;

  constructor(options: ShowcaseCacheOptions<T> = {}) {
    this.shared = options.shared;
    this.now = options.now ?? Date.now;
    this.onRefreshError = options.onRefreshError ?? (() => {});
  }

  /**
   * `load` resolving to null (the catalog predates the route) is passed through
   * uncached; a rejection reaches the caller only when there is nothing to serve.
   */
  async get(key: string, load: () => Promise<T | null>): Promise<T | null> {
    const hit = this.entries.get(key);
    const age = hit ? this.now() - hit.fetchedAt : Infinity;
    if (hit && age < SHOWCASE_FRESH_MS) return hit.value;
    if (hit && age < SHOWCASE_STALE_MS) {
      this.refresh(key, load).catch(this.onRefreshError);
      return hit.value;
    }
    return this.refresh(key, load);
  }

  clear(): void {
    this.generation++;
    this.clearedAt = this.now();
    this.entries.clear();
    this.inflight.clear();
  }

  private refresh(key: string, load: () => Promise<T | null>): Promise<T | null> {
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const run = this.populate(key, load, this.generation).finally(() => {
      if (this.inflight.get(key) === run) this.inflight.delete(key);
    });
    this.inflight.set(key, run);
    return run;
  }

  private async populate(
    key: string,
    load: () => Promise<T | null>,
    generation: number,
  ): Promise<T | null> {
    if (this.shared) {
      const hit = await this.shared.read(key);
      if (hit && hit.fetchedAt > this.clearedAt && generation === this.generation) {
        const age = this.now() - hit.fetchedAt;
        if (age >= 0 && age < SHOWCASE_FRESH_MS) {
          this.store(key, hit);
          return hit.value;
        }
      }
    }
    const value = await load();
    if (value !== null && generation === this.generation) {
      const entry = { value, fetchedAt: this.now() };
      this.store(key, entry);
      void this.shared?.write(key, entry).catch(() => {});
    }
    return value;
  }

  private store(key: string, entry: Entry<T>): void {
    this.entries.delete(key);
    if (this.entries.size >= MAX_ENTRIES) {
      const oldest = this.entries.keys().next();
      if (!oldest.done) this.entries.delete(oldest.value);
    }
    this.entries.set(key, entry);
  }
}
