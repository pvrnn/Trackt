import { hybridCandidates, pickShelves, type PickWork, type Signal } from '@trackt/db';
import { describe, expect, it } from 'vitest';
import { presentPicks } from '../../src/lib/picks-cache.js';
function signal(changes: Partial<Signal>): Signal {
  return {
    id: 'id',
    title: 'title',
    metadata: {},
    genres: ['drama'],
    kind: 'movie',
    source: 'provider',
    externalIds: {},
    seasonNumber: null,
    status: 'completed',
    score: null,
    favorite: false,
    repeats: 0,
    age: 0,
    ...changes,
  };
}

function work(id: string, changes: Partial<PickWork> = {}): PickWork {
  return {
    card: {
      id,
      kind: 'movie',
      slug: id,
      title: id,
      year: null,
      status: null,
      coverUrl: null,
      description: null,
      seasonNumber: null,
    },
    genres: ['drama'],
    metadata: { ratingMean: 70, ratingCount: 100 },
    targets: [],
    ...changes,
  };
}
const rank = (
  items: PickWork[],
  history = [signal({ id: 'f', score: 9, favorite: true, title: 'f' })],
) => hybridCandidates('movie', items, history, [], new Map(), new Set());

describe('hybrid personal shelves', () => {
  it('retrieves a distant vector match, a favorite neighbor and a high quality work outside the first 300', () => {
    const base = Array.from({ length: 400 }, (_, i) => work('ordinary-' + i, { vector: [0, 1] }));
    const pool = rank([
      ...base,
      work('f', { vector: [1, 0], targets: ['neighbor'] }),
      work('vector', { vector: [1, 0], genres: ['comedy'] }),
      work('neighbor', { genres: ['fantasy'] }),
      work('quality', { metadata: { ratingMean: 95, ratingCount: 20000 } }),
    ]);
    expect(pool.candidates.map((c) => c.id)).toEqual(
      expect.arrayContaining(['vector', 'neighbor', 'quality']),
    );
    expect(pool.candidates.find((c) => c.id === 'vector')?.semantic).toBe(1);
    expect(pool.candidates.find((c) => c.id === 'neighbor')?.proximity).toBe(1);
    expect(pool.candidates.some((c) => c.id === 'f')).toBe(false);
    expect(pool.candidates.length).toBeLessThan(400);
  });

  it('uses the nearest positive cluster and penalizes vector matches to dropped works', () => {
    const liked = Array.from({ length: 8 }, (_, i) =>
      signal({ id: 'liked' + i, title: 'liked' + i, score: 9 }),
    );
    const pool = rank(
      [
        ...liked.map((r, i) => work(r.id, { vector: i < 4 ? [1, 0] : [0, 1] })),
        work('bad', { vector: [1, 0] }),
        work('x', { vector: [0, 1] }),
        work('y', { vector: [1, 0] }),
      ],
      [...liked, signal({ id: 'bad', status: 'dropped' })],
    );
    expect(pool.candidates.map((x) => [x.id, x.semantic])).toEqual([
      ['x', 1],
      ['y', 0.75],
    ]);
  });

  it('uses six kinds of shelves, limits previews to top picks and never repeats visible cards', () => {
    const items = Array.from({ length: 110 }, (_, i) =>
      work('title-' + i, {
        genres: i >= 80 ? ['drama', 'mystery'] : ['drama'],
        metadata: { ratingCount: 100 + i, ratingMean: i < 40 ? 85 : 70 },
      }),
    );
    const pool = rank(items);
    const shelves = pickShelves(pool, pool.candidates);
    expect(shelves.map((s) => s.type)).toEqual([
      'top',
      'because',
      'gems',
      'popular',
      'genre',
      'explore',
    ]);
    expect(shelves[1]?.sourceTitle).toBe('f');
    const visible = presentPicks({ graph: {}, shelves }, false, 0);
    expect(visible.preview).toEqual(shelves[0]?.items.slice(0, 4));
    const ids = visible.shelves.flatMap((s) => s.items.map((i) => i.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(visible.shelves.every((s) => s.items.length <= 10)).toBe(true);
  });

  it('drops known titles, blocked genres and later seasons even if a favorite recommends them', () => {
    const later = work('later');
    later.card.seasonNumber = 2;
    const pool = rank(
      [
        work('f', { targets: ['later', 'filtered', 'known'] }),
        later,
        work('filtered', { genres: ['Hentai'] }),
        work('known'),
        work('ok'),
      ],
      [signal({ id: 'f', score: 10 }), signal({ id: 'known', status: 'planned' })],
    );
    expect(pool.candidates.map((x) => x.id)).toEqual(['ok']);
    expect(pool.candidates[0]?.semantic).toBeNull();
    expect(pickShelves(pool, [])).toEqual([]);
  });

  it('does not imply a viewer liked a title without positive evidence', () => {
    const pool = rank([work('one'), work('two')], []);
    expect(pickShelves(pool, pool.candidates).map((x) => x.type)).toEqual(['top']);
  });
});
