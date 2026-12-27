import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { presentPicks } from '../../src/lib/picks-cache.js';

it('rotates a stable four-card preview every six hours without changing the full shelves', () => {
  const items = Array.from({ length: 50 }, (_, n) => ({
    id: randomUUID(),
    title: String(n),
    slug: String(n),
    kind: 'movie' as const,
    year: null,
    status: null,
    coverUrl: null,
    description: null,
    seasonNumber: null,
  }));
  const pool = { graph: {}, shelves: [{ kind: 'movie' as const, genre: null, items }] };
  const first = presentPicks(pool, true, 0);
  expect(first.preview).toEqual(items.slice(0, 4));
  expect(presentPicks(pool, true, 21599999)).toEqual(first);
  const next = presentPicks(pool, true, 21600000);
  expect(next.preview).not.toEqual(first.preview);
  expect(next.shelves).toEqual(first.shelves);
  expect(first.shelves[0]?.items).toHaveLength(10);
});
