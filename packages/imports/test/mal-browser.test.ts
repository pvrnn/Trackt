import { describe, expect, it, vi } from 'vitest';
import type * as FetchModule from '../src/http/fetch.js';
import type { PageFetcher } from '../src/http/fetch.js';
import { IMPORT_SOURCES } from '../src/sources.js';
import { ImportSourceSchema, isFileSource } from '../src/index.js';

/**
 * The `mal-browser` source: the same MAL pages as `mal`, but always fetched
 * through headless Chromium — the variant to try when plain HTTP is answered
 * with a (passive) challenge. These tests pin the wiring, not the browser:
 * `createImportFetcher` is mocked so no Chromium launches and no network runs.
 */

const createdWith: unknown[] = [];

vi.mock('../src/http/fetch.js', async (importOriginal) => {
  const original = await importOriginal<typeof FetchModule>();
  return {
    ...original,
    createImportFetcher: vi.fn((options: unknown) => {
      createdWith.push(options);
      const fetcher: PageFetcher = {
        async get() {
          return { status: 200, body: '[]' };
        },
      };
      return { get: fetcher.get, dispose: async () => undefined };
    }),
  };
});

const { fetchMalEntries, fetchMalBrowserEntries } = await import('../src/mal/adapter.js');

describe('the mal-browser source registration', () => {
  it('is declared like mal — same kinds, join key and fallback — and is not a file source', () => {
    const definition = IMPORT_SOURCES['mal-browser'];
    expect(definition).toMatchObject({
      id: 'mal-browser',
      label: 'MyAnimeList (browser)',
      kinds: ['anime', 'manga'],
      joinKeys: ['mal'],
      credential: null,
      access: 'scrape',
      titleFallback: true,
    });
    expect(isFileSource('mal-browser')).toBe(false);
    expect(ImportSourceSchema.parse('mal-browser')).toBe('mal-browser');
  });
});

describe('fetch mode wiring', () => {
  it('mal-browser forces the browser fetcher, whatever IMPORT_FETCH_MODE says', async () => {
    createdWith.length = 0;
    await fetchMalBrowserEntries({ profile: 'Kyoma__', credentials: {} });
    expect(createdWith).toHaveLength(1);
    expect(createdWith[0]).toMatchObject({ mode: 'browser' });
  });

  it('plain mal leaves the mode to IMPORT_FETCH_MODE', async () => {
    createdWith.length = 0;
    await fetchMalEntries({ profile: 'Kyoma__', credentials: {} });
    expect(createdWith).toHaveLength(1);
    expect(createdWith[0]).not.toHaveProperty('mode');
  });

  it('an injected fetcher wins over the mode, as in every other test', async () => {
    createdWith.length = 0;
    const fetcher: PageFetcher = {
      async get() {
        return { status: 200, body: '[]' };
      },
    };
    await fetchMalBrowserEntries({ profile: 'Kyoma__', credentials: {}, fetcher });
    expect(createdWith).toHaveLength(0);
  });
});
