import { describe, expect, it } from 'vitest';
import type { HistoryEntry } from '@trackt/shared';
import { layoutTimeline } from '../src/timeline.js';

function entry(patch: Partial<HistoryEntry> & { id: string }): HistoryEntry {
  return {
    slug: patch.id,
    kind: 'series',
    title: patch.id,
    coverUrl: null,
    status: 'completed',
    startedAt: null,
    finishedAt: null,
    loggedOn: patch.finishedAt ?? patch.startedAt ?? '2026-01-01',
    score: null,
    watched: 0,
    total: null,
    sessions: [],
    ...patch,
  };
}

const options = {
  today: '2026-03-31',
  pxPerDay: 2,
  padStart: 10,
  padEnd: 50,
  labelWidth: () => 20,
};

describe('layoutTimeline', () => {
  it('starts the axis on the first of the earliest month', () => {
    const layout = layoutTimeline(
      [entry({ id: 'a', startedAt: '2026-01-15', finishedAt: '2026-01-20' })],
      options,
    );
    expect(layout.ticks.map((tick) => tick.month)).toEqual([0, 1, 2]);
    expect(layout.ticks[0]!.x).toBe(10);
    // 14 days into January, at 2px a day.
    expect(layout.items[0]!.x).toBe(10 + 14 * 2);
  });

  it('packs into the first lane with room, otherwise opens a new one', () => {
    const layout = layoutTimeline(
      [
        entry({ id: 'a', startedAt: '2026-01-01', finishedAt: '2026-01-31' }),
        entry({ id: 'b', startedAt: '2026-01-10', finishedAt: '2026-01-12' }),
        entry({ id: 'c', startedAt: '2026-03-01', finishedAt: '2026-03-05' }),
      ],
      options,
    );
    const lanes = Object.fromEntries(layout.items.map((item) => [item.entry.id, item.lane]));
    expect(lanes).toEqual({ a: 0, b: 1, c: 0 });
    expect(layout.lanes).toBe(2);
  });

  it('gives titles still going the lanes nearest the arrow, latest start first', () => {
    const layout = layoutTimeline(
      [
        entry({
          id: 'early',
          status: 'in_progress',
          startedAt: '2026-02-01',
          sessions: [{ from: '2026-03-01', to: '2026-03-30' }],
        }),
        entry({ id: 'late', status: 'in_progress', startedAt: '2026-03-01' }),
        entry({ id: 'done', startedAt: '2026-01-01', finishedAt: '2026-01-05' }),
      ],
      options,
    );
    const lanes = Object.fromEntries(layout.items.map((item) => [item.entry.id, item.lane]));
    expect(lanes).toEqual({ late: 0, early: 1, done: 0 });
    expect(layout.items.map((item) => item.entry.id)).toEqual(['done', 'early', 'late']);
  });

  it('fills the gaps before an ongoing bar, keeping the gap on both sides', () => {
    const layout = layoutTimeline(
      [
        entry({ id: 'open', status: 'in_progress', startedAt: '2026-03-01' }),
        // x 10–30, then 48–68: 18px clear of each other and of `open` at 128.
        entry({ id: 'a', startedAt: '2026-01-01', finishedAt: '2026-01-05' }),
        entry({ id: 'b', startedAt: '2026-01-20', finishedAt: '2026-01-25' }),
        // x 110–130 runs into `open`.
        entry({ id: 'c', startedAt: '2026-02-20', finishedAt: '2026-02-22' }),
      ],
      options,
    );
    const lanes = Object.fromEntries(layout.items.map((item) => [item.entry.id, item.lane]));
    expect(lanes).toEqual({ open: 0, a: 0, b: 0, c: 1 });
    expect(layout.lanes).toBe(2);
  });

  it('runs an in-progress title to today, and a single sitting is a point', () => {
    const layout = layoutTimeline(
      [
        entry({ id: 'open', status: 'in_progress', startedAt: '2026-03-01' }),
        entry({ id: 'film', kind: 'movie', startedAt: '2026-02-02', finishedAt: '2026-02-02' }),
      ],
      options,
    );
    const open = layout.items.find((item) => item.entry.id === 'open')!;
    expect(open).toMatchObject({ ongoing: true, single: false, end: '2026-03-31', days: 31 });
    const film = layout.items.find((item) => item.entry.id === 'film')!;
    expect(film).toMatchObject({ single: true, segments: [] });
  });

  it('ends a dropped title without a finish at its last check-in', () => {
    const [item] = layoutTimeline(
      [
        entry({
          id: 'd',
          status: 'dropped',
          startedAt: '2026-01-01',
          sessions: [{ from: '2026-01-01', to: '2026-01-04' }],
        }),
      ],
      options,
    ).items;
    expect(item).toMatchObject({ ongoing: false, end: '2026-01-04', days: 4 });
  });

  it('clips sessions to the dated span, and fills the span when none remain', () => {
    const [clipped, filled] = layoutTimeline(
      [
        entry({
          id: 'a',
          startedAt: '2026-01-01',
          finishedAt: '2026-01-10',
          sessions: [
            { from: '2026-01-01', to: '2026-01-02' },
            { from: '2026-03-01', to: '2026-03-01' },
          ],
        }),
        entry({
          id: 'b',
          startedAt: '2026-02-01',
          finishedAt: '2026-02-05',
          sessions: [{ from: '2026-03-20', to: '2026-03-20' }],
        }),
      ],
      options,
    ).items;
    expect(clipped!.segments).toEqual([{ x: 0, width: 4 }]);
    expect(filled!.segments).toEqual([{ x: 0, width: 10 }]);
  });

  it('stops a title idle past the stale limit at its last check-in, with a tail', () => {
    const layout = layoutTimeline(
      [
        entry({
          id: 'idle',
          status: 'in_progress',
          startedAt: '2026-01-01',
          sessions: [{ from: '2026-01-01', to: '2026-01-03' }],
        }),
        entry({
          id: 'live',
          status: 'in_progress',
          startedAt: '2026-01-01',
          sessions: [
            { from: '2026-01-20', to: '2026-02-03' },
            { from: '2026-02-25', to: '2026-03-20' },
          ],
        }),
      ],
      { ...options, staleAfterDays: 30, staleTail: 12 },
    );
    const idle = layout.items.find((item) => item.entry.id === 'idle')!;
    expect(idle).toMatchObject({
      ongoing: false,
      stale: true,
      single: false,
      end: '2026-01-03',
      days: 3,
      barWidth: 6,
      tail: 12,
    });
    const live = layout.items.find((item) => item.entry.id === 'live')!;
    expect(live).toMatchObject({ ongoing: true, stale: false, end: '2026-03-31', tail: 0 });
  });

  it('packs on the compact width, then widens each label into the room left', () => {
    const layout = layoutTimeline(
      [
        // x 10, 18, 28 and 128 at 2px a day.
        entry({ id: 'a', kind: 'movie', startedAt: '2026-01-01', finishedAt: '2026-01-01' }),
        entry({ id: 'b', kind: 'movie', startedAt: '2026-01-05', finishedAt: '2026-01-05' }),
        entry({ id: 'c', kind: 'movie', startedAt: '2026-01-10', finishedAt: '2026-01-10' }),
        entry({ id: 'd', kind: 'movie', startedAt: '2026-03-01', finishedAt: '2026-03-01' }),
      ],
      { ...options, labelWidth: () => 100, laneGap: 2, compactWidth: () => 4 },
    );
    const byId = Object.fromEntries(layout.items.map((item) => [item.entry.id, item]));
    expect(layout.lanes).toBe(2);
    // a's diamond (14px) is its narrow footprint and still reaches b, so b opens
    // lane 1; a then widens only up to c.
    expect(byId.a).toMatchObject({ lane: 0, width: 28 - 2 - 10, compact: true });
    expect(byId.b).toMatchObject({ lane: 1, width: 100, compact: false });
    // c fits after a in lane 0 and widens up to d.
    expect(byId.c).toMatchObject({ lane: 0, width: 128 - 2 - 28, compact: true });
    expect(byId.d).toMatchObject({ lane: 0, width: 100, compact: false });
  });

  it('keeps every label whole without a compact width', () => {
    const layout = layoutTimeline(
      [
        entry({ id: 'a', kind: 'movie', startedAt: '2026-01-01', finishedAt: '2026-01-01' }),
        entry({ id: 'b', kind: 'movie', startedAt: '2026-01-05', finishedAt: '2026-01-05' }),
      ],
      { ...options, labelWidth: () => 100 },
    );
    expect(layout.lanes).toBe(2);
    expect(layout.items.every((item) => !item.compact && item.width === 100)).toBe(true);
  });

  it('ignores a check-in far from the rest, as an import stamps them all on its day', () => {
    const [paused, open] = layoutTimeline(
      [
        entry({
          id: 'paused',
          status: 'paused',
          startedAt: '2025-01-01',
          sessions: [
            { from: '2025-01-01', to: '2025-01-05' },
            { from: '2026-03-30', to: '2026-03-30' },
          ],
        }),
        entry({
          id: 'open',
          status: 'in_progress',
          startedAt: '2025-06-01',
          sessions: [{ from: '2026-03-30', to: '2026-03-30' }],
        }),
      ],
      options,
    ).items;
    expect(paused).toMatchObject({ end: '2025-01-05', days: 5, stale: false });
    expect(open).toMatchObject({ end: '2025-06-01', single: true, stale: true, ongoing: false });
  });

  it('folds one-day titles sharing a day into one item', () => {
    const day = (id: string) => entry({ id, startedAt: '2026-02-01' });
    const layout = layoutTimeline(
      [
        day('a'),
        day('b'),
        day('c'),
        entry({ id: 'x', startedAt: '2026-02-02', finishedAt: '2026-02-02' }),
        entry({ id: 'span', startedAt: '2026-02-01', finishedAt: '2026-02-10' }),
      ],
      { ...options, group: { min: 3, width: 40 } },
    );
    const ids = layout.items.map((item) => [item.entry.id, item.group?.map((e) => e.id) ?? null]);
    expect(ids).toEqual([
      ['a', ['a', 'b', 'c']],
      ['span', null],
      ['x', null],
    ]);
    expect(layout.items[0]).toMatchObject({ single: true, width: 40 });
  });

  it('places a year jump on 1 January', () => {
    const layout = layoutTimeline(
      [entry({ id: 'a', startedAt: '2025-11-01', finishedAt: '2025-11-02' })],
      options,
    );
    expect(layout.xOfYear(2026)).toBe(10 + 61 * 2);
    expect(layout.years.map((year) => year.year)).toEqual([2025, 2026]);
  });
});
