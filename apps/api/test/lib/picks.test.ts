import { tasteVectors } from '@trackt/db';
import { describe, expect, it } from 'vitest';
import { canonicalSeriesSeasonId, prerequisiteGraph } from '@trackt/shared';
import { unlocked } from '../../src/lib/prerequisites.js';
import { tastes } from '../../src/lib/picks.js';

const movie = {
  id: '1',
  metadata: {},
  seasonNumber: null,
  externalIds: {},
  source: 'provider',
  kind: 'movie',
  title: 'Example',
  status: 'completed',
  genres: ['drama'],
  age: 0,
  score: null,
  repeats: 0,
  favorite: false,
} as const;
function signal(changes: Partial<Parameters<typeof tastes>[0][number]> = {}) {
  return { ...movie, genres: ['drama'], ...changes };
}
describe('recommendation profiles', () => {
  it('normalizes each positive and negative vector separately by kind and skips missing or neutral evidence', () => {
    const groups = tasteVectors(
      [
        signal({ id: 'a', favorite: true }),
        signal({ id: 'b' }),
        signal({ id: 'c', status: 'dropped' }),
        signal({ id: 'd', kind: 'anime', score: 9 }),
        signal({ id: 'e', status: 'planned' }),
        signal({ id: 'unmatched' }),
      ],
      new Map([
        ['a', [1, 0]],
        ['b', [0, 1]],
        ['c', [0, 1]],
        ['d', [1, 0]],
        ['e', [0, 1]],
      ]),
    );
    expect(groups).toEqual([
      {
        kind: 'movie',
        negative: false,
        samples: 2,
        embedding: [expect.closeTo(3 / Math.sqrt(10)), expect.closeTo(1 / Math.sqrt(10))],
      },
      { kind: 'movie', negative: true, samples: 1, embedding: [0, 1] },
      { kind: 'anime', negative: false, samples: 1, embedding: [1, 0] },
    ]);
  });

  it('omits empty and cancelling taste directions', () => {
    expect(tasteVectors([signal()], new Map())).toEqual([]);
    expect(
      tasteVectors(
        [signal(), signal({ id: '2' })],
        new Map([
          ['1', [1, 0]],
          ['2', [-1, 0]],
        ]),
      ),
    ).toEqual([]);
  });

  it('uses published features for stale snapshots and keeps negative tastes and dimensions separate', () => {
    const [profile] = tastes(
      [
        signal({ metadata: { moods: ['Dark'], credits: [{ role: 'Cast', name: 'Actor' }] } }),
        signal({
          id: '2',
          status: 'dropped',
          metadata: { settings: ['Space'], pacing: 'Frenetic' },
        }),
      ],
      new Map([
        [
          '1',
          {
            genres: ['science fiction'],
            metadata: {
              tags: ['Discovery'],
              moods: ['Hopeful'],
              settings: ['School'],
              universeTypes: ['Space'],
              universes: ['Star Wars'],
              pacing: 'Slow Burn',
            },
          },
        ],
      ]),
    );
    expect(profile!.traits.has('moods/dark')).toBe(false);
    expect(profile!.credits.has('Actor')).toBe(false);
    expect(profile!.tags.get('discovery')).toBeGreaterThan(0);
    for (const key of [
      'moods/hopeful',
      'settings/school',
      'universeTypes/space',
      'universes/star wars',
      'pacing/slow burn',
    ]) {
      expect(profile!.traits.get(key)).toBeGreaterThan(0);
    }
    expect(profile!.traits.get('settings/space')).toBeLessThan(0);
    expect(profile!.traits.get('pacing/frenetic')).toBeLessThan(0);
  });

  it('requires earlier TMDB seasons even when one has never been materialized', async () => {
    const [first, second, third] = [1, 2, 3].map((n) => canonicalSeriesSeasonId(42, n)) as [
      string,
      string,
      string,
    ];
    const graph = await prerequisiteGraph([third], async (ids) =>
      ids.includes(third)
        ? [{ id: third, kind: 'series', season: 3, show: '42', parents: [] }]
        : [],
    );
    expect(unlocked(third, graph, new Set([second]))).toBe(false);
    expect(unlocked(third, graph, new Set([first]))).toBe(false);
    expect(unlocked(third, graph, new Set([first, second]))).toBe(true);
  });

  it('keeps chosen kinds without history and excludes unselected kinds with history', () => {
    const profiles = tastes([signal(), signal({ kind: 'anime' })], undefined, ['game', 'anime']);
    expect(profiles.map((profile) => profile.kind)).toEqual(['anime', 'game']);
    expect(profiles[0]?.preferred).toEqual(['drama']);
    expect(profiles[1]?.preferred).toEqual([]);
  });

  it('ignores a plan and a type with only negative evidence', () => {
    expect(
      tastes([signal({ status: 'planned' }), signal({ kind: 'anime', status: 'dropped' })]),
    ).toEqual([]);
  });
  it('weights recent activity, favourites and repeat views, penalising low scores and drops', () => {
    const [profile] = tastes([
      signal(),
      signal({ age: 365, genres: ['old'] }),
      signal({ score: 1, genres: ['low'] }),
      signal({ status: 'dropped', genres: ['drop'] }),
      signal({
        favorite: true,
        metadata: {
          studios: ['Studio'],
          writers: ['Writer'],
          credits: [{ name: 'Author', role: 'Story' }],
          tags: ['Time Travel'],
        },
        repeats: 1,
        genres: ['top'],
      }),
    ]);
    const score = (g: string) => profile!.genres.get(g)!;
    expect(profile!.credits.get('Studio')).toBeGreaterThan(0);
    expect(profile!.credits.get('Writer')).toBeGreaterThan(0);
    expect(profile!.credits.get('Author')).toBeGreaterThan(0);
    expect(profile!.tags.get('time travel')).toBeGreaterThan(0);
    expect(score('top')).toBeGreaterThan(score('drama'));
    expect(score('drama')).toBeGreaterThan(score('old'));
    expect(score('low')).toBeLessThan(0);
    expect(score('drop')).toBeLessThan(0);
  });
});
