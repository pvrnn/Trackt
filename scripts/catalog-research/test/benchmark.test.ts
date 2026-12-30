import assert from 'node:assert/strict';
import { it } from 'node:test';
import { fuse, rank, summarize, sharedWord } from '../benchmark/ranking.mjs';
import { adjust, calibrate, rankExperiment, evaluateTail } from '../benchmark/experiment.mjs';
import { renderExperiment } from '../benchmark/experiment-report.mjs';
import { evidence, exclude, select } from '../benchmark/weighted.mjs';

it('promotes consensus and gives equal solo ranks to the current list first', () => {
  assert.deepEqual(fuse(['a', 'b', 'c'], ['x', 'b', 'z']), ['b', 'a', 'x', 'c', 'z']);
  assert.deepEqual(fuse([], ['a', 'b']), ['a', 'b']);
});

it('skips prerequisites and duplicate titles before taking six results', () => {
  const ids = 'abcdefghi'.split('');
  const titles = new Map(ids.map((id) => [id, id]));
  titles.set('b', ' A ');
  assert.deepEqual(rank(ids, titles, { c: ['a'], d: ['d'] }), ['a', 'e', 'f', 'g', 'h', 'i']);
});

it('separates coverage on the entire sample from hits on annotated cases', () => {
  const cases = [
    { current: ['a', 'b'], vector: ['c'], combined: ['a', 'c'], references: ['a', 'c'] },
    { current: ['a'], vector: ['z'], combined: ['a'], references: [] },
  ];
  assert.deepEqual(summarize(cases).combined, {
    slots: 3,
    full: 0,
    distinct: 2,
    found: 2,
    hitCases: 1,
    first: 1,
    sharedWithCurrent: 2,
  });
  assert.equal(sharedWord('Knives Out', 'Locked Out'), true);
  assert.equal(sharedWord('The Thing', 'The Fly'), false);
});

const work = {
  id: 'a',
  kind: 'movie',
  genres: ['crime'],
  tags: ['heist'],
  universes: ['Ocean'],
  moods: ['tense'],
  settings: [],
  universe_types: [],
  listed: [],
  audience: 0,
  title: 'ocean',
  key: 'collection:1',
};

it('gates cross-format discoveries on format, universe and thematic similarity', () => {
  const series = { ...work, kind: 'series' };
  assert.ok(evidence(work, series));
  assert.ok(evidence(series, work));
  assert.equal(evidence(work, { ...series, universes: [] }), null);
  assert.equal(evidence(work, { ...series, tags: [] }), null);
  const anime = { ...work, kind: 'anime' };
  const manga = { ...work, kind: 'manga', universes: [] };
  assert.ok(evidence(anime, manga));
  assert.ok(evidence(manga, anime));
  assert.equal(evidence(anime, { ...manga, moods: [] }), null);
  assert.equal(evidence({ ...work, kind: 'webtoon' }, anime), null);
  assert.equal(evidence({ ...work, kind: 'game' }, series), null);
});

it('excludes related works, collection siblings and named spin-offs without banning an entire universe', () => {
  const other = { ...work, id: 'b', title: 'another', key: 'collection:2' };
  assert.equal(exclude(work, other, new Set(['b'])), true);
  assert.equal(exclude(work, { ...other, key: work.key }, new Set()), true);
  assert.equal(exclude(work, { ...other, title: 'ocean: prelude' }, new Set()), true);
  assert.equal(exclude(work, other, new Set()), false);
});

it('reserves the first five slots, deduplicates editions, and only replaces sixth when earned', () => {
  const rows = 'abcdefghij'
    .split('')
    .map((id, i) => ({ id, title: id, score: 60 - i, cross: false, key: i < 2 ? 'steam:1' : id }));
  const cross = { id: 'x', title: 'other', score: 85, cross: true, key: 'x' };
  const graph = { c: ['prequel'] };
  const pool = [...rows, cross, { ...cross, id: 'y', title: 'also', score: 84 }];
  const result = select(pool, graph, ['c', 'j', 'i', 'a']);
  assert.deepEqual(result.strict, ['a', 'd', 'e', 'f', 'g', 'h']);
  assert.deepEqual(result.weighted, ['a', 'd', 'e', 'f', 'g', 'x']);
  assert.deepEqual(result.anchored, ['j', 'i', 'a', 'd', 'e', 'x']);
  assert.deepEqual(select([...rows, { ...cross, score: 40 }], graph, []).weighted, result.strict);
  assert.deepEqual(select([rows[0], cross], {}, []).weighted, ['a']);
  assert.deepEqual(select([...rows, { ...cross, score: 25 }], graph, []).weighted, result.strict);
});

it('matches cosine ranks to direct points with fair ties and no imputation of missing vectors', () => {
  const rows = [0.86, null, 0.93, 0.86].map((story, i) => ({
    cos: { story },
    scaled: {},
    parts: { direct: [10, 99, 2, 6][i] },
  }));
  calibrate(rows, 'story', (p) => p.direct);
  assert.deepEqual(
    rows.map((row) => row.scaled.story),
    [4, undefined, 10, 4],
  );
});

it('keeps content and popularity budgets equal across engines for identical evidence', () => {
  for (const kind of ['movie', 'game']) {
    const source = {
      ...work,
      kind,
      listed: ['b'],
      gameplay: ['battle'],
      pacing: 'slow',
      universe_types: ['old'],
      settings: ['city'],
    };
    const target = { ...source, id: 'b', audience: 1000, search_score: '100' };
    const apply = adjust(new Map([[kind, [{ audience: 5 }, target]]]));
    const parts = evidence(source, target);
    apply(parts, target);
    const result = rankExperiment(
      [
        {
          id: 'b',
          title: 'work',
          parts,
          cos: { global: 1, story: 1, mood: 1, world: 1, themes: 1 },
        },
      ],
      [],
    );
    for (const score of Object.values(result.scores.b.points)) {
      assert.equal(score.audience, 8);
      assert.equal(score.rating, 5);
      assert.equal(score.content, 20);
      assert.equal(
        Object.values(score).reduce((a, b) => a + b, 0),
        100,
      );
    }
  }
});

it('lets C fall back to A, keeps A independent of E5, and protects two slots on request', () => {
  const rows = Array.from({ length: 8 }, (_, i) => ({
    id: String(i),
    title: String(i),
    parts: { direct: i, world: 0, setting: 0, mood: 0, themes: 0 },
    cos: { global: 1 - i / 10, story: null, mood: null, themes: null, world: null },
  }));
  const r = rankExperiment(rows, ['4', '3']);
  assert.deepEqual(r.free.A, ['7', '6', '5', '4', '3', '2']);
  assert.deepEqual(r.free.B, ['0', '1', '2', '3', '4', '5']);
  assert.deepEqual(r.free.C, r.free.A);
  assert.deepEqual(r.free.D, r.free.A);
  for (const list of Object.values(r.pinned)) assert.deepEqual(list.slice(0, 2), ['4', '3']);
});

it('escapes embedded catalog titles in the offline experiment', () => {
  const title = '</script><script>unexpected()</script>';
  const html = renderExperiment({ title });
  assert.equal(html.includes(title), false);
  assert.equal(
    JSON.parse(html.match(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/)[1])
      .title,
    title,
  );
});

it('anchors two eligible slots and allocates 10 or 20 story points within a common budget', () => {
  for (const kind of ['anime', 'game']) {
    const source = {
      ...work,
      kind,
      listed: ['b'],
      gameplay: ['battle'],
      pacing: 'slow',
      universe_types: ['old'],
      settings: ['city'],
    };
    const target = { ...source, id: 'b', audience: 1000, search_score: '0' };
    const apply = adjust(
      new Map([[kind, [{ audience: 5 }, target]]]),
      new Map([['b', { quality: 1 }]]),
    );
    const parts = evidence(source, target);
    apply(parts, target);
    const rows = ['b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id, i) => ({
      id,
      title: id,
      cos: { story: 1 - i / 10 },
      parts: { ...parts, provider: i ? 0 : 10 },
    }));
    const r = rankExperiment(rows, ['h', 'g'], true);
    assert.deepEqual(Object.keys(r.pinned), ['A', 'A+', 'C']);
    for (const [key, ids] of Object.entries(r.pinned)) {
      assert.deepEqual(ids.slice(0, 2), ['h', 'g']);
      const score = r.scores.b.points[key];
      assert.equal(score.content, key === 'A+' ? 10 : 20);
      assert.equal(score.rating, 5);
      assert.equal(
        Object.values(score).reduce((a, b) => a + b),
        100,
      );
    }
  }
});

it('isolates relevance in the four unpinned positions and ignores demonstrations', () => {
  const c = {
    references: ['a', 'c'],
    pinned: {
      A: ['a', 'b', 'c', 'd', 'e', 'f'],
      'A+': ['a', 'b', 'd', 'c', 'e', 'f'],
      C: ['a', 'b', 'd', 'e', 'f', 'g'],
    },
  };
  const summary = evaluateTail([c, { ...c, demo: true }, { ...c, references: ['b'] }]);
  assert.deepEqual(summary.A, { ndcg: 1, measured: 1, found: 1, remaining: 1 });
  assert.equal(summary['A+'].ndcg, 1 / Math.log2(3));
  assert.equal(summary.C.ndcg, 0);
});
