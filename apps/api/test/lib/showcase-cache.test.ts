import { describe, expect, it, vi } from 'vitest';
import {
  SHOWCASE_FRESH_MS,
  SHOWCASE_STALE_MS,
  ShowcaseCache,
  showcaseStore,
} from '../../src/lib/showcase-cache.js';

function setup() {
  let now = 0;
  const onRefreshError = vi.fn();
  const cache = new ShowcaseCache<string>({ now: () => now, onRefreshError });
  return { cache, onRefreshError, advance: (ms: number) => (now += ms) };
}

describe('ShowcaseCache', () => {
  it('serves a fresh entry without calling the loader again', async () => {
    const { cache, advance } = setup();
    const load = vi.fn().mockResolvedValue('a');
    expect(await cache.get('k', load)).toBe('a');
    advance(SHOWCASE_FRESH_MS - 1);
    expect(await cache.get('k', load)).toBe('a');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('serves a stale entry at once and replaces it in the background', async () => {
    const { cache, advance } = setup();
    await cache.get('k', () => Promise.resolve('old'));
    advance(SHOWCASE_FRESH_MS);
    let release!: (value: string) => void;
    const load = vi.fn(() => new Promise<string>((resolve) => (release = resolve)));
    expect(await cache.get('k', load)).toBe('old');
    expect(await cache.get('k', load)).toBe('old');
    expect(load).toHaveBeenCalledTimes(1);
    release('new');
    await vi.waitFor(async () => expect(await cache.get('k', load)).toBe('new'));
  });

  it('keeps the stale entry when the background refresh fails', async () => {
    const { cache, advance, onRefreshError } = setup();
    await cache.get('k', () => Promise.resolve('old'));
    advance(SHOWCASE_FRESH_MS);
    const failure = new Error('catalog down');
    expect(await cache.get('k', () => Promise.reject(failure))).toBe('old');
    await vi.waitFor(() => expect(onRefreshError).toHaveBeenCalledWith(failure));
    expect(await cache.get('k', () => Promise.resolve('unused'))).toBe('old');
  });

  it('waits for the loader once an entry is too old to serve', async () => {
    const { cache, advance } = setup();
    await cache.get('k', () => Promise.resolve('old'));
    advance(SHOWCASE_STALE_MS);
    expect(await cache.get('k', () => Promise.resolve('new'))).toBe('new');
    await expect(cache.get('other', () => Promise.reject(new Error('x')))).rejects.toThrow('x');
  });

  it('shares one call among concurrent cold misses', async () => {
    const { cache } = setup();
    const load = vi.fn().mockResolvedValue('a');
    const results = await Promise.all([cache.get('k', load), cache.get('k', load)]);
    expect(results).toEqual(['a', 'a']);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('ignores a pending load from before a catalog publication', async () => {
    const { cache } = setup();
    const before = cache.get('k', async () => 'old');
    cache.clear();
    await before;
    expect(await cache.get('k', async () => 'new')).toBe('new');
  });

  it('does not cache a null answer', async () => {
    const { cache } = setup();
    const load = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce('a');
    expect(await cache.get('k', load)).toBeNull();
    expect(await cache.get('k', load)).toBe('a');
  });
});

describe('shared showcase batches', () => {
  const batch = { results: [], skipped: [{ id: null, reason: 'unknown kind' }] };

  function setupShared() {
    const data = new Map<string, string>();
    const redis = {
      status: 'ready',
      get: vi.fn(async (key: string) => data.get(key) ?? null),
      set: vi.fn(async (key: string, value: string) => {
        data.set(key, value);
      }),
    };
    const cache = (now = 0) => new ShowcaseCache({ shared: showcaseStore(redis), now: () => now });
    return { redis, cache };
  }

  it('shares isolated batches without renewing their lifetime', async () => {
    const { cache, redis } = setupShared();
    const load = vi.fn().mockResolvedValue(batch);
    await cache().get('private-url', load);
    expect(redis.set).toHaveBeenCalledWith(
      expect.stringMatching(/^trackt:showcase:v1:[0-9a-f]{64}$/),
      expect.any(String),
      'PX',
      SHOWCASE_FRESH_MS,
    );
    expect(await cache(SHOWCASE_FRESH_MS - 1).get('private-url', load)).toEqual(batch);
    expect(redis.set).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledTimes(1);
    await cache().get('other', load);
    await cache(SHOWCASE_FRESH_MS).get('private-url', load);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('ignores a shared batch cached before a catalog publication', async () => {
    const { cache } = setupShared();
    const local = cache();
    await local.get('k', async () => batch);
    local.clear();
    const fresh = { results: [], skipped: [] };
    expect(await local.get('k', async () => fresh)).toEqual(fresh);
  });

  it('treats broken data and failed commands as misses and never writes null', async () => {
    const { cache, redis } = setupShared();
    redis.get
      .mockResolvedValueOnce('{')
      .mockResolvedValueOnce('{"fetchedAt":0,"value":{}}')
      .mockRejectedValueOnce(new Error('down'));
    redis.set.mockRejectedValueOnce(new Error('down'));
    const load = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValue(batch);
    const local = cache();
    expect(await local.get('k', load)).toBeNull();
    expect(await local.get('k', load)).toBeNull();
    expect(await local.get('k', load)).toEqual(batch);
    expect(await local.get('k', load)).toEqual(batch);
    expect(redis.set).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('bounds slow reads, shares the fallback and does not wait on writes', async () => {
    const { cache, redis } = setupShared();
    redis.get.mockReturnValue(new Promise(() => {}));
    redis.set.mockReturnValue(new Promise(() => {}));
    const local = cache();
    const load = vi.fn().mockResolvedValue(batch);
    expect(await Promise.all([local.get('k', load), local.get('k', load)])).toEqual([batch, batch]);
    expect(redis.get).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledTimes(1);
  }, 1000);
});
