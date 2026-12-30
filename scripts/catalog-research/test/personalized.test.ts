import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  affinity,
  clusters,
  discovery,
  families,
  preferencePairs,
  duplicateOf,
  labels,
  metrics,
  rerank,
  splits,
  unique,
} from '../benchmark/personalized.mjs';

const rows = Array.from({ length: 30 }, (_, i) => ({
  id: String(i),
  kind: i % 2 ? 'movie' : 'anime',
  score: 8,
  status: 'completed',
  finished: Math.floor(i / 2),
}));

it('isolates every held-out work exactly once and keeps dates intact in rolling tests', () => {
  const folds = splits(rows);
  const mask = folds.filter((x) => x.mode === 'mask');
  assert.equal(mask.length, 5);
  assert.deepEqual(
    mask.flatMap((x) => x.test.map((r) => r.id)).sort(),
    rows.map((x) => x.id).sort(),
  );
  for (const { train, test } of folds)
    assert.ok(train.every((r) => !test.some((t) => t.id === r.id)));
  const time = folds.filter((x) => x.mode === 'time');
  assert.equal(time.length, 3);
  for (const { train, test } of time) {
    assert.ok(Math.min(...train.map((r) => r.finished)) > Math.max(...test.map((r) => r.finished)));
    assert.ok(train.every((r) => r.age === r.finished - Math.max(...test.map((t) => t.finished))));
  }
  assert.equal(new Set(time.flatMap((x) => x.test.map((r) => r.id))).size, 18);
  assert.equal(splits(rows.map((r) => ({ ...r, finished: undefined }))).length, 5);
});

it('flags near copies, not just overlapping titles, and keeps completion separate from liking', () => {
  assert.ok(duplicateOf(rows.slice(0, 22), rows));
  assert.ok(
    !duplicateOf(
      rows.map((r) => ({ ...r, score: 6 })),
      rows,
    ),
  );
  assert.deepEqual(labels({ ...rows[0], score: 5 }), { liked: false, done: true });
  assert.deepEqual(labels({ ...rows[0], status: 'dropped', favorite: true }), {
    liked: false,
    done: false,
  });
});

it('penalizes negative vectors, preserves ties for hybrid scoring and deduplicates after sorting', () => {
  assert.equal(affinity([1, 0], [1, 0], [1, 0]), 0.75);
  const item = { actual: 1, cluster: 1, semantic: 1, popularity: 0, bayesian: 0 };
  assert.deepEqual(
    rerank([
      { ...item, id: 'a' },
      { ...item, id: 'b', bayesian: 1 },
    ]),
    [
      ['a', 'b'],
      ['b', 'a'],
      ['a', 'b'],
      ['a', 'b'],
      ['a', 'b'],
      ['b', 'a'],
    ],
  );
  assert.deepEqual(
    unique(
      ['b', 'a'],
      new Map([
        ['a', { title: 'Same' }],
        ['b', { title: 'Same' }],
      ]),
    ),
    ['b'],
  );
});

it('counts unreachable positives, ignores empty trials and weights users equally in macro recall', () => {
  const target = (rank: number | null, liked = true) => ({ ranks: [rank], liked });
  const cases = [
    { user: 'x', targets: [target(2), target(null), target(3)] },
    { user: 'y', targets: [target(1)] },
    { user: 'z', targets: [target(1, false)] },
  ];
  const m = metrics(cases, 0, 2, 'liked');
  assert.equal(m.hits, 2);
  assert.equal(m.rounds, 2);
  assert.equal(m.recall, 0.5);
  assert.equal(m.hr, 1);
  assert.equal(m.macro, (1 + 1 / 3) / 2);
  const second = 1 / Math.log2(3);
  assert.equal(m.ndcg, (second / (1 + second) + 1) / 2);
  assert.equal(metrics([], 0, 2, 'liked').recall, null);
});

it('hides transitive universe links and adaptations across formats in the same fold', () => {
  const ids = rows.map((r) => r.id);
  const map = families(
    ids,
    new Map([
      ['0', ['Same']],
      ['1', ['same', 'Other']],
      ['2', ['Other']],
    ]),
    [{ from_id: '2', to_id: '3' }],
  );
  const folds = discovery(rows, map);
  const fold = folds.find((f) => f.test.some((r) => r.id === '0'));
  assert.ok(fold);
  assert.ok(ids.slice(0, 4).every((id) => fold.test.some((r) => r.id === id)));
  assert.equal(new Set(folds.flatMap((f) => f.test.map((r) => r.id))).size, rows.length);
  for (const f of folds)
    assert.ok(f.train.every((r) => !f.test.some((t) => map.get(t.id) === map.get(r.id))));
});

it('separates taste directions deterministically and collapses duplicate vectors', () => {
  const points = rows.slice(0, 8).map((x, i) => ({ id: x.id, vector: i < 4 ? [1, 0] : [0, 1] }));
  const groups = clusters(points);
  assert.deepEqual(groups, clusters(points.toReversed()));
  assert.deepEqual(
    groups.map((g) => g.size),
    [4, 4],
  );
  assert.ok(groups.every((g) => Math.abs(Math.hypot(...g.vector) - 1) < 1e-8));
  assert.equal(clusters(points.map((p) => ({ ...p, vector: [1, 0] }))).length, 1);
  assert.deepEqual(clusters([]), []);
});

it('compares only explicitly opposed labels ranked by all six methods in the same pool', () => {
  const a = { liked: true, ranks: [1, 3, 1, 3, 1, 3, 1, 1, 1, 1, 1, 1] };
  const b = { low: true, ranks: new Array(12).fill(2) };
  const neutral = { ranks: new Array(12).fill(4) };
  const missing = { low: true, ranks: [null, 4, 4, 4, 4, 4] };
  const [pair] = preferencePairs([a, b, neutral, missing], 0);
  assert.deepEqual(pair.wins, [true, false, true, false, true, false]);
  assert.equal(preferencePairs([a, b, neutral, missing], 0).length, 1);
  assert.ok(preferencePairs([a, b], 6)[0].wins.every(Boolean));
});
