import { describe, expect, it } from 'vitest';
import { LOG_DATE_FLOOR, type UpNextEntry } from '@trackt/shared';
import { upNextPartKey } from '../src/home.js';
import {
  PART_BLOCK_SIZE,
  firstUnwatched,
  listedPartCount,
  partBlocks,
  partLayout,
  partWindow,
  partsUpTo,
  progressUpTo,
  stampedDates,
  validateLogDates,
  volumeBounds,
  volumeBlocks,
  volumeCount,
} from '../src/media.js';

describe('firstUnwatched', () => {
  it('offers part 1 when nothing is watched', () => {
    expect(firstUnwatched(new Set(), 12)).toBe(1);
  });

  it('offers the first gap, not the highest watched plus one', () => {
    expect(firstUnwatched(new Set([1, 2, 4, 5]), 12)).toBe(3);
  });

  it('stops at the known part count so it never offers E13 of 12', () => {
    // The server rejects a check-in past the count; the button must not offer it.
    expect(firstUnwatched(new Set([1, 2, 3]), 3)).toBeNull();
  });

  it('may extend one past the highest watched part when the total is unknown', () => {
    // The media page passes `listLength + 1` in that case.
    expect(firstUnwatched(new Set([1, 2, 3]), 4)).toBe(4);
  });

  it('handles an empty range', () => {
    expect(firstUnwatched(new Set(), 0)).toBeNull();
  });
});

describe('progressUpTo', () => {
  it('is zero when nothing is watched', () => {
    expect(progressUpTo(new Set())).toBe(0);
  });

  it('counts the unbroken run from part 1', () => {
    expect(progressUpTo(new Set([1, 2, 3]))).toBe(3);
  });

  it('stops at the first gap rather than counting what is ticked', () => {
    // The distinction the slider exists for: three parts seen, position two —
    // showing three would claim part 3 had been watched.
    expect(progressUpTo(new Set([1, 2, 9]))).toBe(2);
  });

  it('is zero when part 1 is missing, however much else is ticked', () => {
    expect(progressUpTo(new Set([2, 3, 4]))).toBe(0);
  });
});

describe('partsUpTo', () => {
  it('is the 1-based range a position implies', () => {
    expect(partsUpTo(4)).toEqual([1, 2, 3, 4]);
  });

  it('is empty at zero — and at a negative, which no caller should send', () => {
    expect(partsUpTo(0)).toEqual([]);
    expect(partsUpTo(-3)).toEqual([]);
  });
});

describe('partBlocks', () => {
  it('leaves a season alone — 26 rows is a list, not a wall', () => {
    expect(partBlocks(26, 4)).toEqual([]);
    expect(partBlocks(PART_BLOCK_SIZE, 0)).toEqual([]);
  });

  it('chops a long work into blocks of 40, the last one short', () => {
    const blocks = partBlocks(312, 112);
    expect(blocks).toHaveLength(8);
    expect(blocks[0]).toMatchObject({ index: 1, from: 1, to: 40, size: 40 });
    expect(blocks[7]).toMatchObject({ index: 8, from: 281, to: 312, size: 32 });
  });

  it('folds the position into each block: done, complete, partial', () => {
    const blocks = partBlocks(312, 112);
    // 112 read: blocks 1-2 finished, block 3 part-way, the rest untouched.
    expect(blocks[1]).toMatchObject({ done: 40, complete: true, partial: false });
    expect(blocks[2]).toMatchObject({ done: 32, complete: false, partial: true });
    expect(blocks[3]).toMatchObject({ done: 0, complete: false, partial: false });
  });

  it('is all-empty at position zero and all-complete at the end', () => {
    expect(partBlocks(312, 0).every((block) => block.done === 0)).toBe(true);
    expect(partBlocks(312, 312).every((block) => block.complete)).toBe(true);
  });
});

describe('volumeCount', () => {
  it('reads the provider total off the metadata', () => {
    expect(volumeCount({ volumes: 5 })).toBe(5);
  });

  it('refuses anything that is not a positive whole volume count', () => {
    expect(volumeCount({})).toBeNull();
    expect(volumeCount({ volumes: null })).toBeNull();
    expect(volumeCount({ volumes: 0 })).toBeNull();
    expect(volumeCount({ volumes: '5' })).toBeNull();
    expect(volumeCount({ volumes: 5.5 })).toBeNull();
  });
});

describe('listedPartCount', () => {
  const work = (kind: 'manga' | 'anime', partCount: number | null, latestChapter?: unknown) =>
    ({
      kind,
      partCount,
      metadata: latestChapter === undefined ? {} : { latestChapter },
    }) as Parameters<typeof listedPartCount>[0];

  it('lists the final count when there is one', () => {
    expect(listedPartCount(work('manga', 55, 80), [])).toBe(55);
  });

  it('lists an ongoing print work up to its latest chapter, or past it to the highest check-in', () => {
    expect(listedPartCount(work('manga', null, 386), [1, 2])).toBe(386);
    expect(listedPartCount(work('manga', null, 386), new Set([387]))).toBe(387);
  });

  it('is null with no count and no usable latest chapter, or for a kind without one', () => {
    expect(listedPartCount(work('manga', null), [3])).toBeNull();
    expect(listedPartCount(work('manga', null, '386'), [])).toBeNull();
    expect(listedPartCount(work('anime', null, 12), [])).toBeNull();
  });
});

describe('volumeBounds', () => {
  it('splits a work into the volumes it was published in', () => {
    // Ping Pong: 55 chapters in 5 volumes.
    expect(volumeBounds(55, 5)).toEqual([
      { from: 1, to: 11 },
      { from: 12, to: 22 },
      { from: 23, to: 33 },
      { from: 34, to: 44 },
      { from: 45, to: 55 },
    ]);
  });

  it('gives the leading volumes the remainder rather than a short last one', () => {
    const bounds = volumeBounds(47, 6)!;
    expect(bounds.map((b) => b.to - b.from + 1)).toEqual([8, 8, 8, 8, 8, 7]);
    expect(bounds.at(-1)).toEqual({ from: 41, to: 47 });
  });

  it('declines when the totals cannot describe volumes', () => {
    // More volumes than chapters, or a single volume, has no map worth drawing.
    expect(volumeBounds(3, 5)).toBeNull();
    expect(volumeBounds(55, 1)).toBeNull();
  });
});

describe('volumeBlocks', () => {
  it('is the volumes with the position folded in', () => {
    const blocks = volumeBlocks(55, 5, 23);
    expect(blocks).toHaveLength(5);
    expect(blocks[1]).toMatchObject({ done: 11, complete: true, partial: false });
    expect(blocks[2]).toMatchObject({ done: 1, complete: false, partial: true });
    expect(blocks[3]).toMatchObject({ done: 0, complete: false, partial: false });
  });

  it('is empty when the volume count says nothing', () => {
    expect(volumeBlocks(55, 1, 0)).toEqual([]);
  });
});

describe('partLayout', () => {
  const manga = (metadata: Record<string, unknown>) =>
    ({ kind: 'manga', metadata }) as Parameters<typeof partLayout>[0];

  it('groups a print work by the volume count its catalog row states', () => {
    expect(partLayout(manga({ volumes: 5 }), 55, 12)).toMatchObject({ volumes: 5 });
    expect(partLayout(manga({ volumes: 5 }), 55, 12).blocks.map((b) => b.index)).toEqual([
      1, 2, 3, 4, 5,
    ]);
  });

  it('falls back to blocks of forty when no volume count is carried', () => {
    // A webtoon or a one-volume manga: a block of forty is not a volume.
    const layout = partLayout(manga({}), 312, 0);
    expect(layout.volumes).toBeNull();
    expect(layout.blocks).toHaveLength(8);
  });

  it('never reads a volume count off a work that has no volumes', () => {
    const anime = { kind: 'anime', metadata: { volumes: 5 } } as Parameters<typeof partLayout>[0];
    expect(partLayout(anime, 312, 0)).toMatchObject({ volumes: null });
  });

  it('has no blocks while the count is unknown', () => {
    expect(partLayout(manga({ volumes: 5 }), null, 7)).toEqual({ volumes: null, blocks: [] });
  });
});

describe('partWindow', () => {
  it('puts two behind the position and three ahead', () => {
    expect(partWindow(81, 120, 112)).toEqual([110, 111, 112, 113, 114, 115]);
  });

  it('starts at the block when the position is outside it', () => {
    expect(partWindow(121, 160, 112)).toEqual([121, 122, 123, 124, 125, 126]);
  });

  it('does not run past the end of a short last block', () => {
    expect(partWindow(281, 312, 311)).toEqual([309, 310, 311, 312]);
  });

  it('clamps to the block start rather than showing parts before it', () => {
    expect(partWindow(1, 40, 1)).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe('upNextPartKey', () => {
  const entry = (id: string, next: number) =>
    ({
      id,
      slug: 'neon-harbor',
      kind: 'series',
      title: 'Neon Harbor',
      coverUrl: null,
      next,
      total: 24,
      partKind: 'episode',
    }) as UpNextEntry;

  it('changes once the same title advances to its next part', () => {
    // The regression this exists for: keyed on the id alone, the card stayed
    // marked done after the summary refetched and could never be tapped again.
    expect(upNextPartKey(entry('m1', 18))).not.toBe(upNextPartKey(entry('m1', 19)));
  });

  it('separates two titles sitting on the same part number', () => {
    expect(upNextPartKey(entry('m1', 3))).not.toBe(upNextPartKey(entry('m2', 3)));
  });

  it('is stable for the same title and part', () => {
    expect(upNextPartKey(entry('m1', 18))).toBe(upNextPartKey(entry('m1', 18)));
  });
});

/**
 * The client mirror of the server's date rules (ADR-0007). It feeds the
 * optimistic patch, so a divergence shows as a value that flickers to something
 * else the moment the invalidation lands.
 */
describe('stampedDates', () => {
  const TODAY = '2026-08-15';
  const none = { startedAt: null, finishedAt: null };

  it('starts an untouched log on today', () => {
    expect(stampedDates('in_progress', none, TODAY)).toEqual({
      startedAt: TODAY,
      finishedAt: null,
    });
  });

  it('never overwrites a start date that is already there', () => {
    const existing = { startedAt: '2026-01-04', finishedAt: null };
    expect(stampedDates('completed', existing, TODAY)).toEqual({
      startedAt: '2026-01-04',
      finishedAt: TODAY,
    });
  });

  it('clears the finish date when a completed log re-opens', () => {
    const done = { startedAt: '2026-01-04', finishedAt: '2026-02-11' };
    expect(stampedDates('in_progress', done, TODAY)).toEqual({
      startedAt: '2026-01-04',
      finishedAt: null,
    });
  });

  it('leaves the finish date alone for paused and dropped', () => {
    const done = { startedAt: '2026-01-04', finishedAt: '2026-02-11' };
    for (const status of ['paused', 'dropped'] as const) {
      expect(stampedDates(status, done, TODAY)).toEqual(done);
    }
  });

  it('stamps a start date for dropped, but never a finish one', () => {
    expect(stampedDates('dropped', none, TODAY)).toEqual({ startedAt: TODAY, finishedAt: null });
  });

  it('clears both for planned and for a removed log', () => {
    const done = { startedAt: '2026-01-04', finishedAt: '2026-02-11' };
    expect(stampedDates('planned', done, TODAY)).toEqual(none);
    expect(stampedDates(null, done, TODAY)).toEqual(none);
  });
});

/**
 * The log-date form's checks, shared because both clients now have one: web's
 * two typed `YYYY-MM-DD` fields and the app's native pickers can produce
 * different mistakes, and neither may accept what the other rejects.
 */
describe('validateLogDates', () => {
  const TODAY = '2026-08-15';

  it('accepts a sound pair, a half-open log, and no dates at all', () => {
    expect(
      validateLogDates({ startedAt: '2026-01-04', finishedAt: '2026-02-11' }, TODAY),
    ).toBeNull();
    expect(validateLogDates({ startedAt: '2026-01-04', finishedAt: null }, TODAY)).toBeNull();
    expect(validateLogDates({ startedAt: null, finishedAt: null }, TODAY)).toBeNull();
  });

  it('accepts the boundaries themselves — today, and the floor', () => {
    expect(validateLogDates({ startedAt: TODAY, finishedAt: TODAY }, TODAY)).toBeNull();
    expect(validateLogDates({ startedAt: LOG_DATE_FLOOR, finishedAt: null }, TODAY)).toBeNull();
  });

  it('rejects a date in the future, on either field', () => {
    expect(validateLogDates({ startedAt: '2026-08-16', finishedAt: null }, TODAY)).toMatch(
      /future/,
    );
    expect(validateLogDates({ startedAt: null, finishedAt: '2027-01-01' }, TODAY)).toMatch(
      /future/,
    );
  });

  it('rejects a year below the floor — the two-digit-year typo', () => {
    expect(validateLogDates({ startedAt: '0026-01-04', finishedAt: null }, TODAY)).toMatch(
      /1900-01-01/,
    );
  });

  it('rejects a finish date before its start', () => {
    expect(validateLogDates({ startedAt: '2026-02-11', finishedAt: '2026-01-04' }, TODAY)).toMatch(
      /before/,
    );
  });
});
