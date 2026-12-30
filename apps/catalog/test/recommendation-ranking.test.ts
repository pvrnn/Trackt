import { expect, it } from 'vitest';
import { createRanker, type Work } from '../src/recommendation-ranking.js';

function work(id: string, extra: Partial<Work> = {}): Work {
  return {
    id,
    title: id,
    name: id,
    seq: 1,
    key: null,
    kind: 'anime',
    related: new Set(),
    eligible: true,
    blocked: false,
    listed: [],
    tags: ['detective'],
    genres: ['mystery'],
    moods: ['tense'],
    settings: ['city'],
    worlds: ['modern'],
    universes: ['franchise'],
    pacing: 'slow',
    gameplay: [],
    quality: 0.5,
    popularity: 0,
    audience: 1,
    ...extra,
  };
}

it('keeps two eligible recommendations, blocks prerequisites and removes duplicate editions', () => {
  const s = work('source', {
    listed: ['related', 'first', 'second'],
    related: new Set(['related']),
  });
  const all = [
    s,
    work('related'),
    work('first', { tags: [] }),
    work('second', { moods: [] }),
    work('later', { eligible: false }),
    work('locked', { blocked: true }),
    work('best', { quality: 1, audience: 100, key: 'collection:1' }),
    work('edition', { key: 'collection:1' }),
    work('source: side'),
  ];
  const result = createRanker(all)(s);
  expect(result.map((r) => r.work.id)).toEqual(['first', 'second', 'best']);
  expect(result[2]!.score).toBeCloseTo(90);
});

it('resolves title and provider collisions in score order after pinning', () => {
  const source = work('source', { listed: ['pin1', 'pin2'] });
  const result = createRanker([
    source,
    work('pin1'),
    work('pin2'),
    work('a', { name: 'mirror', key: 'steam:1' }),
    work('b', { name: 'other', key: 'steam:2' }),
    work('c', { name: 'mirror', key: 'steam:2', quality: 1 }),
  ])(source);
  expect(result.map((r) => r.work.id)).toEqual(['pin1', 'pin2', 'c']);
});

it('allows a qualified alternate format from fifth place onward', () => {
  for (const kind of ['anime', 'movie', 'webtoon'] as const) {
    const s = work('source', { kind });
    const alt = work('other', { kind: kind === 'movie' ? 'series' : 'manga', quality: 1 });
    const rows = [s, alt, ...Array.from({ length: 8 }, (_, i) => work('same' + i, { kind }))];
    const result = createRanker(rows)(s);
    expect(result.slice(0, 4).every((r) => r.work.kind === kind)).toBe(true);
    expect(result.findIndex((r) => r.work === alt)).toBe(kind === 'webtoon' ? -1 : 4);
    if (kind === 'movie') {
      alt.universes = [];
      expect(createRanker(rows)(s).some((r) => r.work === alt)).toBe(false);
    }
  }
});

it('admits zero, one or two cross-format results by score, never forcing a weaker choice', () => {
  const s = work('source', { listed: ['p1', 'p2'] });
  const rows = [
    s,
    work('p1'),
    work('p2'),
    ...Array.from({ length: 7 }, (_, i) => work('same' + i, { quality: 1 - i / 10 })),
  ];
  const bridges = [0.95, 0.85, 0.82].map((quality, i) =>
    work('alt' + i, { kind: 'manga', quality }),
  );
  const kinds = () =>
    createRanker([...rows, ...bridges])(s)
      .slice(0, 7)
      .map((c) => c.work.id);
  expect(kinds()).toEqual(['p1', 'p2', 'same0', 'same1', 'alt0', 'alt1', 'same2']);
  bridges[0]!.quality = 0.75;
  bridges[1]!.quality = 0.65;
  bridges[2]!.quality = 0.6;
  expect(kinds().slice(4)).toEqual(['same2', 'alt0', 'same3']);
  bridges[0]!.moods = [];
  expect(kinds().slice(4)).toEqual(['same2', 'same3', 'same4']);
});
