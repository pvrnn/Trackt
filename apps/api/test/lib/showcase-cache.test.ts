import { describe, expect, it, vi } from 'vitest';
import {
  SHOWCASE_FRESH_MS,
  SHOWCASE_STALE_MS,
  ShowcaseCache,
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
