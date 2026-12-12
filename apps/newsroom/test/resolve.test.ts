import { describe, expect, it } from 'vitest';
import type { CatalogSearchHit } from '@trackt/shared';
import { pickMatch } from '../src/pipeline/resolve.js';

function hit(overrides: Partial<CatalogSearchHit>): CatalogSearchHit {
  return {
    id: crypto.randomUUID(),
    kind: 'series',
    title: 'Stranger Things',
    synonyms: [],
    year: 2016,
    status: 'ended',
    genres: [],
    partCount: 8,
    seasonNumber: 1,
    externalIds: {},
    metadata: {},
    description: null,
    coverUrl: null,
    bannerUrl: null,
    runtimeMinutes: null,
    rank: 1,
    ...overrides,
  };
}

const seasons = [
  hit({ seasonNumber: 1, year: 2016 }),
  hit({ seasonNumber: 4, year: 2022 }),
  hit({ seasonNumber: 2, year: 2017 }),
  hit({ title: "Stranger Things: Tales from '85", seasonNumber: 1, year: 2026 }),
];

const proposal = {
  title: 'Stranger Things',
  kind: 'series' as const,
  year: null,
  seasonNumber: null,
  role: 'subject' as const,
};

describe('pickMatch', () => {
  it('picks the named season, then the stated year, then the latest season', () => {
    expect(pickMatch({ ...proposal, seasonNumber: 2 }, seasons)?.seasonNumber).toBe(2);
    expect(pickMatch({ ...proposal, year: 2016 }, seasons)?.seasonNumber).toBe(1);
    expect(pickMatch(proposal, seasons)?.seasonNumber).toBe(4);
  });

  it('never takes a spin-off or a different kind for the work', () => {
    expect(pickMatch({ ...proposal, kind: 'anime' }, seasons)).toBeNull();
    expect(pickMatch({ ...proposal, title: 'Stranger' }, seasons)).toBeNull();
  });

  it('links a remake only when the year tells it from the original', () => {
    const original = hit({ kind: 'game', title: 'Marathon', year: 1994, seasonNumber: null });
    const remake = hit({ kind: 'game', title: 'Marathon', year: 2026, seasonNumber: null });
    const game = { ...proposal, kind: 'game' as const, title: 'Marathon' };
    expect(pickMatch(game, [original, remake])).toBeNull();
    expect(pickMatch({ ...game, year: 2026 }, [original, remake])).toBe(remake);
    expect(pickMatch(game, [remake])).toBe(remake);
  });

  it('matches a synonym', () => {
    const anime = hit({
      kind: 'anime',
      title: 'Shingeki no Kyojin',
      synonyms: ['Attack on Titan'],
    });
    expect(pickMatch({ ...proposal, kind: 'anime', title: 'Attack on Titan' }, [anime])).toBe(
      anime,
    );
  });
});
