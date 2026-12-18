import { describe, expect, it } from 'vitest';
import { findCatalogMatches } from '../src/catalog.js';
import type { ImportEntry } from '../src/types.js';

/**
 * The catalog lookup, without a database or a network. What matters here is
 * politeness (the catalog allows 300 requests a minute) and honesty (a 429 is
 * waited out, never turned into "not in catalog").
 */

const hit = (overrides: Record<string, unknown> = {}) => ({
  id: '3f7e1d3a-1a1f-5a0e-9a06-000000000042',
  kind: 'movie',
  title: 'Donkey Skin',
  synonyms: ["Peau d'âne"],
  year: 1970,
  status: 'ended',
  genres: [],
  partCount: null,
  seasonNumber: null,
  externalIds: {},
  metadata: {},
  description: null,
  coverUrl: null,
  bannerUrl: null,
  rank: 1,
  ...overrides,
});

const entry = (overrides: Partial<ImportEntry> = {}): ImportEntry => ({
  source: 'letterboxd',
  kind: 'movie',
  externalId: 'donkey-skin',
  title: 'Donkey Skin',
  year: 1970,
  seasonNumber: null,
  status: 'completed',
  score: 7,
  progress: 0,
  repeats: 0,
  startedAt: null,
  finishedAt: null,
  notes: null,
  favourite: false,
  externalIds: {},
  ...overrides,
});

function stub(routes: ((title: string) => Response | Error)[]) {
  let call = 0;
  return (async (url: URL) => {
    const title = url.searchParams.get('q') ?? '';
    const route = routes[Math.min(call++, routes.length - 1)];
    const answer = route?.(title) ?? new Response('{}');
    if (answer instanceof Error) throw answer;
    return answer;
  }) as unknown as typeof fetch;
}

const ok = (results: unknown[]) =>
  new Response(JSON.stringify({ results }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

describe('central catalog lookup', () => {
  it('matches a title and year the instance does not carry', async () => {
    const outcome = await findCatalogMatches([entry()], {
      catalogUrl: 'http://catalog.test',
      fetchImpl: stub([() => ok([hit(), hit({ id: 'other', title: 'Skin', year: 2019 })])]),
      spacingMs: 0,
    });
    expect(outcome.matches).toHaveLength(1);
    expect(outcome.matches[0]?.hit.title).toBe('Donkey Skin');
  });

  it('accepts a catalog alias with a missing space when the release year agrees', async () => {
    const aliasHit = hit({
      kind: 'anime',
      title: 'The Anthem of the Heart',
      synonyms: ['Kokoro ga Sakebitagatterun da.', 'Jun La voix du Coeur'],
      year: 2015,
    });
    const outcome = await findCatalogMatches(
      [entry({ kind: 'anime', title: 'Kokoro ga Sakebitagatterunda.', year: 2015 })],
      { catalogUrl: 'http://catalog.test', fetchImpl: stub([() => ok([aliasHit])]), spacingMs: 0 },
    );
    expect(outcome.matches).toEqual([
      expect.objectContaining({ hit: expect.objectContaining({ id: aliasHit.id }) }),
    ]);
  });

  it('finds a manga-list entry the catalog files as a webtoon', async () => {
    const asked: (string | null)[] = [];
    const fetchImpl = (async (url: URL) => {
      const kind = url.searchParams.get('kind');
      asked.push(kind);
      // A same-title manga in the first answer must not win over the pinned id.
      return ok([
        hit({
          kind,
          title: 'Solo Leveling',
          year: 2018,
          externalIds: kind === 'webtoon' ? { mal: 121496 } : {},
        }),
      ]);
    }) as unknown as typeof fetch;
    const outcome = await findCatalogMatches(
      [
        entry({
          source: 'mal',
          kind: 'manga',
          externalId: '121496',
          title: 'Solo Leveling',
          year: 2018,
          externalIds: { mal: 121496 },
        }),
      ],
      { catalogUrl: 'http://catalog.test', fetchImpl, spacingMs: 0 },
    );
    expect(asked).toEqual(['manga', 'webtoon']);
    expect(outcome.matches[0]?.hit.kind).toBe('webtoon');
  });

  it('waits out a 429 instead of calling the work absent', async () => {
    const outcome = await findCatalogMatches([entry()], {
      catalogUrl: 'http://catalog.test',
      fetchImpl: stub([
        () => new Response('{}', { status: 429, statusText: 'Too Many Requests' }),
        () => ok([hit()]),
      ]),
      spacingMs: 0,
    });
    expect(outcome.matches).toHaveLength(1);
    expect(outcome.failed).toBe(0);
  });

  it('reports the lookups it gave up on, because "not in catalog" would be a lie', async () => {
    const permanent = () => new Response('{}', { status: 429, statusText: 'Too Many Requests' });
    const outcome = await findCatalogMatches([entry()], {
      catalogUrl: 'http://catalog.test',
      fetchImpl: stub([permanent]),
      spacingMs: 0,
      maxAttempts: 2,
    });
    expect(outcome.failed).toBe(1);
    expect(outcome.warnings.map((w) => w.code)).toContain('partial-source');
    expect(outcome.warnings[0]?.message).toContain('re-run');
  });

  it('refuses two catalog works with one title and year', async () => {
    const outcome = await findCatalogMatches([entry()], {
      catalogUrl: 'http://catalog.test',
      fetchImpl: stub([() => ok([hit(), hit({ id: '3f7e1d3a-1a1f-5a0e-9a06-000000000099' })])]),
      spacingMs: 0,
    });
    expect(outcome.matches).toHaveLength(0);
    expect(outcome.warnings.map((w) => w.code)).toContain('ambiguous-title-match');
  });

  it('asks about a yearless row, but only accepts an exact title', async () => {
    // Steam's GetOwnedGames states no year at all, so a year is not evidence the
    // source withheld: the title has to be the same string instead.
    const outcome = await findCatalogMatches(
      [entry({ source: 'steam', kind: 'game', year: null })],
      {
        catalogUrl: 'http://catalog.test',
        fetchImpl: stub([
          () =>
            ok([
              hit({ kind: 'game' }),
              hit({ id: 'other', kind: 'game', title: 'Donkey Skin 2', year: 1975 }),
            ]),
        ]),
        spacingMs: 0,
      },
    );

    expect(outcome.looked).toBe(1);
    expect(outcome.matches).toHaveLength(1);
    expect(outcome.matches[0]?.hit.title).toBe('Donkey Skin');
  });

  it('takes a hit its own provider id pins, whatever the title says', async () => {
    // TV Time names a show by its TVDB id and states no year; the catalog row
    // carries the same id under another title.
    const outcome = await findCatalogMatches(
      [
        entry({
          source: 'tvtime',
          kind: 'series',
          title: 'Married at First Sight (FR)',
          year: null,
          seasonNumber: 2,
          externalIds: { tvdb: 4242 },
        }),
      ],
      {
        catalogUrl: 'http://catalog.test',
        fetchImpl: stub([
          () =>
            ok([
              hit({
                id: '3f7e1d3a-1a1f-5a0e-9a06-0000000000a1',
                kind: 'series',
                title: 'Mariés au premier regard',
                seasonNumber: 1,
                externalIds: { tvdb: 4242 },
              }),
              hit({
                id: '3f7e1d3a-1a1f-5a0e-9a06-0000000000a2',
                kind: 'series',
                title: 'Mariés au premier regard',
                seasonNumber: 2,
                externalIds: { tvdb: 4242 },
              }),
              hit({
                id: '3f7e1d3a-1a1f-5a0e-9a06-0000000000a3',
                kind: 'series',
                title: 'Married at First Sight (FR)',
                seasonNumber: 2,
                externalIds: { tvdb: 1 },
              }),
            ]),
        ]),
        spacingMs: 0,
      },
    );

    expect(outcome.matches.map((match) => [match.hit.id, match.matchScore])).toEqual([
      ['3f7e1d3a-1a1f-5a0e-9a06-0000000000a2', 1],
    ]);
    expect(outcome.warnings).toEqual([]);
  });

  it('refuses a near title for a yearless row, which has nothing to corroborate it', async () => {
    const outcome = await findCatalogMatches(
      [entry({ source: 'steam', kind: 'game', year: null, title: 'Donkey Ski' })],
      {
        catalogUrl: 'http://catalog.test',
        fetchImpl: stub([() => ok([hit({ kind: 'game' })])]),
        spacingMs: 0,
      },
    );

    expect(outcome.looked).toBe(1);
    expect(outcome.matches).toHaveLength(0);
  });

  it('refuses two catalog rows answering to a yearless title', async () => {
    const outcome = await findCatalogMatches(
      [entry({ source: 'steam', kind: 'game', year: null, title: 'Prey' })],
      {
        catalogUrl: 'http://catalog.test',
        fetchImpl: stub([
          () =>
            ok([
              hit({
                id: '3f7e1d3a-1a1f-5a0e-9a06-000000000006',
                kind: 'game',
                title: 'Prey',
                year: 2006,
              }),
              hit({
                id: '3f7e1d3a-1a1f-5a0e-9a06-000000000017',
                kind: 'game',
                title: 'Prey',
                year: 2017,
              }),
            ]),
        ]),
        spacingMs: 0,
      },
    );

    expect(outcome.matches).toHaveLength(0);
    expect(outcome.warnings.map((warning) => warning.code)).toContain('ambiguous-title-match');
    expect(outcome.uncertain.size).toBe(1);
  });

  it('never asks about a row with no title at all', async () => {
    let asked = 0;
    const counting = (async () => {
      asked += 1;
      return ok([]);
    }) as unknown as typeof fetch;
    const outcome = await findCatalogMatches([entry({ title: '   ' })], {
      catalogUrl: 'http://catalog.test',
      fetchImpl: counting,
      spacingMs: 0,
    });
    expect(outcome.looked).toBe(0);
    expect(asked).toBe(0);
  });
});
