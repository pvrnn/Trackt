/**
 * Stale-while-revalidate memo for the catalog's showcase batches. The catalog
 * ranks its whole table per request (~0.7 s), and the landing wall and auth
 * backdrop wait on it, so a visitor should never pay that: a fresh entry is
 * served as is, a stale one is served while one background call replaces it,
 * and only a cold or long-dead key waits for the catalog.
 */

/** Matches the route's `max-age`, so a shared cache and this one age together. */
export const SHOWCASE_FRESH_MS = 5 * 60_000;
/** Past this a stale batch is no longer worth serving instead of waiting. */
export const SHOWCASE_STALE_MS = 60 * 60_000;
/** Filters × offsets is unbounded; insertion order makes the first key the oldest. */
const MAX_ENTRIES = 200;

interface Entry<T> {
  value: T;
  fetchedAt: number;
}

export interface ShowcaseCacheOptions {
  now?: () => number;
  onRefreshError?: (error: unknown) => void;
}

export class ShowcaseCache<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private readonly inflight = new Map<string, Promise<T | null>>();
  private readonly now: () => number;
  private readonly onRefreshError: (error: unknown) => void;

  constructor(options: ShowcaseCacheOptions = {}) {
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
    this.entries.clear();
    this.inflight.clear();
  }

  private refresh(key: string, load: () => Promise<T | null>): Promise<T | null> {
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const run = load()
      .then((value) => {
        if (value !== null && this.inflight.get(key) === run) this.store(key, value);
        return value;
      })
      .finally(() => {
        if (this.inflight.get(key) === run) this.inflight.delete(key);
      });
    this.inflight.set(key, run);
    return run;
  }

  private store(key: string, value: T): void {
    this.entries.delete(key);
    if (this.entries.size >= MAX_ENTRIES) {
      const oldest = this.entries.keys().next();
      if (!oldest.done) this.entries.delete(oldest.value);
    }
    this.entries.set(key, { value, fetchedAt: this.now() });
  }
}
