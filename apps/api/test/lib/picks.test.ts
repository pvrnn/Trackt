import { describe, expect, it } from 'vitest';
import { tastes } from '../../src/lib/picks.js';

const movie = {
  id: '1',
  metadata: {},
  seasonNumber: null,
  externalIds: {},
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
