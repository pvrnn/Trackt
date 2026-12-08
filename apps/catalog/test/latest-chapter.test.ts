import { describe, expect, it } from 'vitest';
import {
  chaptersFromStatus,
  lookupLatestChapter,
  mangaUpdatesIdFromLink,
  maxAggregateChapter,
  pickLatestChapter,
} from '../src/lib/latest-chapter.js';

describe('pickLatestChapter', () => {
  it('takes the highest plausible reading, as a whole chapter', () => {
    expect(pickLatestChapter([2, 327, null, undefined])).toBe(327);
    expect(pickLatestChapter([370.2, 272])).toBe(370);
  });

  it('drops readings no serial could have', () => {
    expect(pickLatestChapter([0, -3, Number.NaN, 99_999])).toBeNull();
    expect(pickLatestChapter([])).toBeNull();
  });
});

describe('chaptersFromStatus', () => {
  it('reads a stated chapter or episode count', () => {
    expect(chaptersFromStatus('652 Chapters (Ongoing)')).toBe(652);
    expect(chaptersFromStatus('Prologue + 317 Chapters + S1 Review (Ongoing)')).toBe(317);
    expect(chaptersFromStatus('1,024 Episodes (Ongoing)')).toBe(1024);
  });

  it('ignores a volume count', () => {
    expect(chaptersFromStatus('43 Volumes (Ongoing)')).toBeNull();
    expect(chaptersFromStatus(null)).toBeNull();
  });
});

describe('mangaUpdatesIdFromLink', () => {
  it('decodes a base-36 series id', () => {
    expect(mangaUpdatesIdFromLink('njeqwry')).toBe(51239621230);
  });

  it('refuses a legacy numeric id and anything else', () => {
    expect(mangaUpdatesIdFromLink('4')).toBeNull();
    expect(mangaUpdatesIdFromLink('series.html?id=4')).toBeNull();
    expect(mangaUpdatesIdFromLink(undefined)).toBeNull();
  });
});

describe('maxAggregateChapter', () => {
  it('reads the highest chapter across volumes', () => {
    const aggregate = {
      volumes: {
        '1': { chapters: { '1': {}, '2': {} } },
        none: { chapters: { '386': {}, '385.5': {}, Extra: {} } },
      },
    };
    expect(maxAggregateChapter(aggregate)).toBe(386);
  });

  it('is null for an empty or malformed aggregate', () => {
    expect(maxAggregateChapter({ volumes: [] })).toBeNull();
    expect(maxAggregateChapter(null)).toBeNull();
  });
});

describe('lookupLatestChapter', () => {
  const berserk = {
    title: 'Berserk',
    synonyms: ['ベルセルク'],
    externalIds: { anilist: 30002, mal: 2 },
  };

  function fakeFetch(routes: Record<string, unknown>, seen: string[] = []): typeof fetch {
    return (async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const key = `${url.host}${url.pathname}`;
      seen.push(url.search ? `${key}${url.search}` : key);
      return key in routes
        ? new Response(JSON.stringify(routes[key]), { status: 200 })
        : new Response('{}', { status: 404 });
    }) as typeof fetch;
  }

  it('maps through MangaDex links and keeps the highest reading', async () => {
    const seen: string[] = [];
    const result = await lookupLatestChapter(berserk, {
      fetchImpl: fakeFetch(
        {
          'api.mangadex.org/manga': {
            data: [
              { id: 'other', attributes: { links: { al: '1' } } },
              { id: 'md-berserk', attributes: { links: { al: '30002', mu: 'njeqwry' } } },
            ],
          },
          'api.mangadex.org/manga/md-berserk/aggregate': {
            volumes: { none: { chapters: { '380': {} } } },
          },
          'api.mangaupdates.com/v1/series/51239621230': {
            latest_chapter: 2,
            status: '386 Chapters (Ongoing)',
          },
        },
        seen,
      ),
    });

    expect(result).toEqual({
      latestChapter: 386,
      externalIds: { mangadex: 'md-berserk', mangaupdates: 51239621230 },
    });
    expect(seen[0]).toContain('title=Berserk');
  });

  it('skips the search once the ids are stored', async () => {
    const seen: string[] = [];
    await lookupLatestChapter(
      { ...berserk, externalIds: { ...berserk.externalIds, mangadex: 'md-berserk' } },
      {
        fetchImpl: fakeFetch(
          {
            'api.mangadex.org/manga/md-berserk': {
              data: { id: 'md-berserk', attributes: { links: { mu: 'njeqwry' } } },
            },
            'api.mangadex.org/manga/md-berserk/aggregate': { volumes: {} },
            'api.mangaupdates.com/v1/series/51239621230': { latest_chapter: 386 },
          },
          seen,
        ),
      },
    );
    expect(seen.some((url) => url.includes('title='))).toBe(false);
  });

  it('reports nothing when no MangaDex entry links back to the work', async () => {
    const result = await lookupLatestChapter(berserk, {
      fetchImpl: fakeFetch({
        'api.mangadex.org/manga': { data: [{ id: 'x', attributes: { links: { al: '9' } } }] },
      }),
    });
    expect(result).toEqual({ latestChapter: null, externalIds: {} });
  });
});
