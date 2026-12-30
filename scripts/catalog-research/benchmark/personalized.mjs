import { createHash } from 'node:crypto';

export function duplicateOf(rows, larger) {
  const lookup = new Map(larger.map((r) => [r.id, r]));
  const matches = rows.filter((r) => {
    const x = lookup.get(r.id);
    return x && x.status === r.status && x.score === r.score && x.finished === r.finished;
  });
  return matches.length >= 20 && matches.length >= 0.9 * rows.length;
}

export function splits(rows, seed = 1) {
  const folds = new Map();
  const hash = (id) =>
    createHash('sha256')
      .update('trackt-picks-v' + seed + '/' + id)
      .digest('hex');
  for (const kind of new Set(rows.map((r) => r.kind))) {
    const keys = rows
      .filter((r) => r.kind === kind)
      .map((r) => [r.id, hash(r.id)])
      .sort((a, b) => a[1].localeCompare(b[1]));
    keys.forEach(([id], i) => folds.set(id, i % 5));
  }
  const result = Array.from({ length: 5 }, (_, i) => ({
    mode: 'mask',
    step: i + 1,
    train: rows.filter((r) => folds.get(r.id) !== i),
    test: rows.filter((r) => folds.get(r.id) === i),
  }));
  const dated = rows
    .filter((r) => r.status === 'completed' && r.finished != null && r.finished >= 0)
    .sort((a, b) => b.finished - a.finished || a.id.localeCompare(b.id));
  if (new Set(dated.map((r) => r.finished)).size < 5) return result;
  // Equal end dates always fall on the same side of the boundary.
  const cuts = [0.4, 0.6, 0.8].map((p) => dated[Math.floor(dated.length * p)].finished);
  cuts.push(-1);
  for (let i = 0; i < 3; i++) {
    const boundary = cuts[i];
    const train = dated
      .filter((r) => r.finished > boundary)
      .map((r) => ({ ...r, age: r.finished - boundary }));
    train.sort((a, b) => a.age - b.age || a.id.localeCompare(b.id));
    const test = dated.filter((r) => r.finished <= boundary && r.finished > cuts[i + 1]);
    if (train.length && test.length) result.push({ mode: 'time', step: i + 1, train, test });
  }
  return result;
}

export function labels(r) {
  return {
    liked: r.status !== 'dropped' && (r.favorite || r.score >= 8),
    done: r.status === 'completed',
  };
}

function percentiles(items, field) {
  const sorted = items.slice().sort((a, b) => a[field] - b[field]);
  for (let i = 0, j; i < sorted.length; i = j) {
    j = i + 1;
    while (j < sorted.length && sorted[j][field] === sorted[i][field]) j++;
    const p = sorted.length === 1 ? 0.5 : (i + j - 1) / (2 * (sorted.length - 1));
    for (let k = i; k < j; k++) sorted[k][field + 'Pct'] = p;
  }
}

export {
  vectorAffinity as affinity,
  tasteClusters as clusters,
} from '../../../packages/shared/src/taste-clusters.ts';

export function unique(ids, media) {
  const titles = new Set();
  return ids.filter((id) => {
    const title = media.get(id).title;
    if (titles.has(title)) return false;
    titles.add(title);
    return true;
  });
}

export function metrics(cases, method, k, label) {
  let hits = 0,
    targets = 0,
    wins = 0,
    ndcg = 0,
    rounds = 0;
  const users = new Map();
  const gain = (i) => 1 / Math.log2(1 + i);
  for (const c of cases) {
    const wanted = c.targets.filter((t) => t[label]);
    if (!wanted.length) continue;
    const ranks = wanted.map((t) => t.ranks[method]).filter((r) => r > 0 && r <= k);
    hits += ranks.length;
    targets += wanted.length;
    wins += Number(ranks.length > 0);
    rounds++;
    const u = users.get(c.user) ?? { hits: 0, total: 0 };
    u.hits += ranks.length;
    u.total += wanted.length;
    users.set(c.user, u);
    ndcg +=
      ranks.reduce((s, r) => s + gain(r), 0) /
      wanted.slice(0, k).reduce((s, _, i) => s + gain(i + 1), 0);
  }
  return {
    hits,
    targets,
    rounds,
    wins,
    recall: targets ? hits / targets : null,
    hr: rounds ? wins / rounds : null,
    ndcg: rounds ? ndcg / rounds : null,
    macro: users.size
      ? [...users.values()].reduce((s, u) => s + u.hits / u.total, 0) / users.size
      : null,
  };
}

// Connect shared universes across formats before splitting a user's history.
export function families(ids, tags, edges) {
  const parent = new Map(ids.map((id) => [id, id]));
  function root(id) {
    let top = id;
    while (parent.get(top) !== top) top = parent.get(top);
    parent.set(id, top);
    return top;
  }
  function join(a, b) {
    if (!parent.has(a) || !parent.has(b)) return;
    const [x, y] = [root(a), root(b)].sort();
    parent.set(y, x);
  }
  const first = new Map();
  for (const [id, names] of tags)
    for (const name of names) {
      const tag = name.trim().toLowerCase();
      if (!tag) continue;
      if (!first.has(tag)) first.set(tag, id);
      join(id, first.get(tag));
    }
  for (const edge of edges) join(edge.from_id, edge.to_id);
  return new Map(ids.map((id) => [id, root(id)]));
}

export function discovery(rows, family) {
  const groups = new Map();
  for (const x of rows) {
    const id = family.get(x.id) ?? x.id;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(x.id);
  }
  const buckets = Array.from({ length: 5 }, () => new Set());
  for (const [, ids] of [...groups].sort(
    ([a, x], [b, y]) => y.length - x.length || a.localeCompare(b),
  )) {
    const bucket = buckets.reduce((a, b) => (a.size <= b.size ? a : b));
    for (const id of ids) bucket.add(id);
  }
  return buckets.map((bucket, i) => ({
    mode: 'discovery',
    step: i + 1,
    train: rows.filter((r) => !bucket.has(r.id)),
    test: rows.filter((r) => bucket.has(r.id)),
  }));
}

export function rerank(items) {
  const scored = items.map((x) => ({ ...x }));
  for (const field of ['actual', 'cluster', 'popularity', 'bayesian']) percentiles(scored, field);
  for (const x of scored)
    x.hybrid =
      0.4 * x.actualPct + 0.3 * x.clusterPct + 0.15 * x.popularityPct + 0.15 * x.bayesianPct;
  return ['popularity', 'bayesian', 'actual', 'semantic', 'cluster', 'hybrid'].map((key) =>
    scored
      .slice()
      .sort((a, b) => b[key] - a[key] || a.id.localeCompare(b.id))
      .map((x) => x.id),
  );
}

export function preferencePairs(targets, offset) {
  const ranked = targets.filter(
    (t) =>
      t.ranks.slice(offset, offset + 6).length === 6 &&
      t.ranks.slice(offset, offset + 6).every((r) => r > 0),
  );
  const good = ranked.filter((t) => t.liked);
  const bad = ranked.filter((t) => t.low);
  return good.flatMap((a) =>
    bad.map((b) => ({
      a,
      b,
      wins: a.ranks.slice(offset, offset + 6).map((rank, i) => rank < b.ranks[i + offset]),
    })),
  );
}
