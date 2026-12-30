import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, chmod } from 'node:fs/promises';
import { buildApp } from '../../../apps/catalog/src/app.ts';
import { createCatalogDb } from '../../../apps/catalog/src/db/index.ts';
import { loadCatalogEnv } from '../../../packages/shared/src/env-catalog.ts';
import { SHOWCASE_LIMIT } from '../../../packages/shared/src/api.ts';
import {
  createDb,
  history,
  eligibleSuggestions,
  unlocked,
  tasteVectors,
  tastes,
  rankedShelf,
  tasteScore,
} from '../../../packages/db/src/index.ts';
import { loadRelations } from '../../../apps/api/src/lib/relations.ts';
import {
  mediaAudience,
  popularityScores,
  qualityScores,
} from '../../../packages/shared/src/media-scores.ts';
import {
  affinity,
  duplicateOf,
  labels,
  metrics,
  rerank,
  splits,
  unique,
  clusters,
  discovery,
  families,
  preferencePairs,
} from './personalized.mjs';

const db = createDb('postgres://trackt:trackt@localhost:5432/trackt', { max: 1 });
const catalog = createCatalogDb('postgres://trackt:trackt@localhost:5433/trackt_catalog', {
  max: 1,
});
const sql = db.$client;
const central = catalog.$client;
const app = await buildApp({
  db: catalog,
  env: loadCatalogEnv({ NODE_ENV: 'test', LOG_LEVEL: 'error' }),
});
const requests = new Map();
async function request(path, ids) {
  const url = '/v1/catalog/' + path;
  if (!ids && requests.has(url)) return requests.get(url);
  const res = await app.inject(
    ids ? { method: 'POST', url, payload: { ids } } : { method: 'GET', url },
  );
  assert.equal(res.statusCode, 200, res.body.slice(0, 120));
  const data = res.json();
  if (!ids) requests.set(url, data);
  return data;
}

const graph = {};
const tags = new Map();
let family;
const media = new Map(),
  vectors = new Map(),
  scores = new Map();
async function loadPool() {
  const items =
    await sql`select id,kind,title,year,genres,metadata,cover_url is not null as covered,season_number as "seasonNumber",
 not exists(select 1 from unnest(genres) g where lower(g) in ('ecchi','hentai')) as allowed
 from media where moderation='verified' and deleted_at is null order by id`;
  for (const item of items) media.set(item.id, item);
  const ids = [...media.keys()];
  const ratings = await central`select id,kind,search_rating_count votes,
    case when metadata ? 'ratingMean' then metadata->>'ratingMean' else search_score end rating,
    coalesce(season_number,1)<=1 AND NOT genres && array['ecchi','hentai'] AS eligible
    from catalog_media where deleted_at is null order by id`;
  const quality = qualityScores(ratings);
  await eligibleSuggestions(db, { CATALOG_RELATIONS_TIMEOUT_MS: 10000 }, items, new Set(), graph);
  for (let i = 0; i < ids.length; i += 300) {
    const batch = ids.slice(i, i + 300);
    const remote = await request('prerequisites', batch);
    for (const [id, parents] of Object.entries(remote)) {
      const existing = graph[id] ?? [];
      graph[id] = [
        ...new Set([...existing.filter((x) => !parents.length || x !== id), ...parents]),
      ];
    }
    const rows =
      await central`select m.id,m.universes,e.embedding::text as vector,r.popularity from catalog_media m
  left join catalog_media_embedding e on e.media_id=m.id
  left join catalog_media_recommendation r on r.source_id=m.id where m.id in ${central(batch)} and m.deleted_at is null`;
    for (const x of rows) {
      if (x.vector) {
        const v = JSON.parse(x.vector);
        const norm = Math.hypot(...v);
        assert.ok(norm > 0 && v.length === 384);
        vectors.set(
          x.id,
          v.map((n) => n / norm),
        );
      }
      tags.set(x.id, x.universes ?? []);
      scores.set(x.id, { popularity: x.popularity ?? 0, bayesian: quality.get(x.id).bayesian });
    }
  }
  const edges =
    await central`select from_id,to_id from catalog_media_relation where type in ('sequel','spinoff','adaptation','remake')`;
  family = families(ids, tags, edges);
}

async function context(train, preferred) {
  const sources = train
    .filter(
      (r) =>
        (!preferred || preferred.includes(r.kind)) &&
        r.status !== 'dropped' &&
        (r.score === null || r.score >= 7) &&
        (r.status === 'completed' || r.favorite || r.score >= 7),
    )
    .slice(0, 3);
  const boosts = new Map(),
    sequels = new Set(),
    fresh = new Map(),
    popular = new Map();
  const boost = (id, n) => boosts.set(id, Math.max(n, boosts.get(id) ?? 0));
  for (const source of sources) {
    if (source.source === 'provider') {
      const reply = await request('recommendations?mode=hybrid&id=' + source.id);
      if (reply.source) fresh.set(source.id, reply.source);
      reply.results
        .filter((x) => x.id !== source.id)
        .slice(0, 12)
        .filter((x) => media.has(x.id))
        .forEach((x, i) => {
          fresh.set(x.id, { genres: x.genres, metadata: x.metadata });
          boost(x.id, 6 / (i + 1));
        });
    }
    const relations = await loadRelations(db, undefined, source, {
      timeoutMs: 10000,
      logger: app.log,
    });
    for (const x of relations) {
      if (x.relation === 'sequel') {
        if (source.status !== 'completed') continue;
        sequels.add(x.id);
        boost(x.id, 12);
      } else boost(x.id, ['adaptation', 'source'].includes(x.relation) ? 8 : 4);
    }
  }
  for (const p of tastes(train, undefined, preferred)) {
    const query = new URLSearchParams({ kind: p.kind, limit: String(SHOWCASE_LIMIT + 1) });
    if (p.preferred.length) query.set('genres', p.preferred[0]);
    const reply = await request('showcase?' + query);
    popular.set(
      p.kind,
      reply.results.slice(0, SHOWCASE_LIMIT).map((x) => x.id),
    );
  }
  return {
    boosts,
    sequels,
    fresh,
    popular,
    profiles: tastes(train, fresh, preferred),
    groups: tasteVectors(train, vectors),
  };
}

const report = { created: new Date().toISOString().slice(0, 10), titles: [], users: [], cases: [] };
const keys = new Map();
function key(id) {
  if (!keys.has(id)) {
    const x = media.get(id);
    keys.set(id, report.titles.length);
    report.titles.push(
      x.title +
        (x.seasonNumber ? ' · S' + x.seasonNumber : '') +
        (x.year ? ' (' + x.year + ')' : ''),
    );
  }
  return keys.get(id);
}
function low(x) {
  return !x.favorite && x.score != null && x.score <= 5;
}

async function evaluate(user, preferred, { mode, step, train, test }, repeat = 1) {
  const hidden = new Set(test.map((x) => x.id));
  assert.ok(train.every((x) => !hidden.has(x.id)));
  if (mode === 'discovery') {
    const masked = new Set(test.map((x) => family.get(x.id)));
    assert.ok(train.every((x) => !masked.has(family.get(x.id))));
  }
  const { boosts, sequels, fresh, popular, profiles, groups } = await context(train, preferred);
  const completed = new Set(train.filter((x) => x.status === 'completed').map((x) => x.id));
  for (const kind of new Set(test.map((x) => x.kind))) {
    const targets = test.filter(
      (x) =>
        x.kind === kind &&
        (mode !== 'discovery' || tags.get(x.id)?.length) &&
        (labels(x).liked || labels(x).done || low(x)),
    );
    if (!targets.length) continue;
    const profile = profiles.find((p) => p.kind === kind);
    const known = train.filter((x) => x.kind === kind);
    const pos = groups.find((g) => g.kind === kind && !g.negative);
    const neg = groups.find((g) => g.kind === kind && g.negative);
    const entry = {
      user,
      mode,
      repeat,
      step,
      kind,
      train: known.length,
      samples: pos?.samples ?? 0,
    };
    if (!profile || !pos) {
      report.cases.push({ ...entry, cold: true, targets: targets.map(labels) });
      continue;
    }
    const ids = new Set(known.map((x) => x.id)),
      titles = new Set(known.map((x) => x.title));
    const blocked = (x) => {
      if (ids.has(x.id)) return 'Déjà connu';
      if (!x.allowed) return 'Contenu filtré';
      if (!sequels.has(x.id)) {
        if (x.seasonNumber > 1) return 'Saison non débloquée';
        if (titles.has(x.title)) return 'Titre déjà connu';
      }
      if (!unlocked(x.id, graph, completed)) return 'Prérequis manquant';
      return null;
    };
    const ranked = await rankedShelf(db, profile, popular.get(kind), known, boosts, sequels, fresh);
    const a = ranked.filter((x) => unlocked(x.id, graph, completed)).map((x) => x.id);
    const shortlist = new Set(a);
    const full = [...media.values()].filter((x) => x.kind === kind && !blocked(x));
    const eligible = new Set(full.map((x) => x.id));
    assert.ok(a.every((id) => eligible.has(id)));
    const liked = known.filter((x) => labels(x).liked && vectors.has(x.id));
    const groupsOfTaste = clusters(liked.map((x) => ({ id: x.id, vector: vectors.get(x.id) })));
    const centers = groupsOfTaste.length ? groupsOfTaste.map((g) => g.vector) : [pos.embedding];
    const shelfRank = new Map(popular.get(kind).map((id, i) => [id, 1 / (1 + i)]));
    const audience = full.map((x) =>
      mediaAudience(x.metadata.providerPopularity, x.metadata.ratingCount),
    );
    const reach = popularityScores(audience);
    const items = full.flatMap((x, i) => {
      const v = vectors.get(x.id);
      if (!v) return [];
      const newer = fresh.get(x.id);
      const item = newer
        ? { genres: newer.genres, metadata: { ...x.metadata, ...newer.metadata } }
        : x;
      const actual =
        tasteScore(profile, item) +
        (reach.get(audience[i]) ?? 0) +
        (boosts.get(x.id) ?? 0) +
        Number(x.covered) +
        (shelfRank.get(x.id) ?? 0);
      return [
        {
          id: x.id,
          ...scores.get(x.id),
          actual,
          semantic: affinity(v, pos.embedding, neg?.embedding),
          cluster: Math.max(...centers.map((c) => affinity(v, c, neg?.embedding))),
        },
      ];
    });
    const rank = new Map(a.map((id, i) => [id, -i]));
    const shared = items
      .filter((x) => shortlist.has(x.id))
      .map((x) => ({ ...x, actual: rank.get(x.id) }));
    const orders = [...rerank(shared), ...rerank(items)].map((order) => unique(order, media));
    assert.deepEqual(
      orders[2],
      unique(
        a.filter((id) => vectors.has(id)),
        media,
      ),
    );
    const ranks = orders.map((order) => new Map(order.map((id, i) => [id, i + 1])));
    const wanted = targets.map((x) => ({
      id: key(x.id),
      ...labels(x),
      low: low(x),
      universe: tags.get(x.id)?.[0],
      eligible: eligible.has(x.id),
      reason: blocked(media.get(x.id)),
      pool: shortlist.has(x.id),
      vector: vectors.has(x.id),
      ranks: ranks.map((map) => map.get(x.id) ?? null),
    }));
    report.cases.push({
      ...entry,
      pool: shared.length,
      full: items.length,
      targets: wanted,
      clusters: groupsOfTaste.map((g) => ({ size: g.size, examples: g.examples.map(key) })),
      lists: orders.map((order) => order.slice(0, 50).map(key)),
    });
  }
}
async function accounts() {
  const users =
    await sql`select id,preferred_kinds as preferred,email ~* '@(example[.](com|org|net)|.*[.]test|.*[.]invalid|localhost)$' as reserved from "user" order by id`;
  report.accounts = users.length;
  const profiles = [];
  for (const user of users) {
    const rows = await history(db, user.id);
    if (rows.length < 20) continue;
    const dates =
      await sql`select media_id, current_date-finished_at as age from user_media where user_id=${user.id} and finished_at is not null`;
    const ends = new Map(dates.map((x) => [x.media_id, x.age]));
    for (const x of rows) x.finished = ends.get(x.id);
    profiles.push({ rows, reserved: user.reserved, preferred: user.preferred });
  }
  return profiles.sort(
    (a, b) => Number(a.reserved) - Number(b.reserved) || b.rows.length - a.rows.length,
  );
}

try {
  await sql`set default_transaction_read_only=on`;
  await central`set default_transaction_read_only=on`;
  await loadPool();
  report.media = media.size;
  report.vectors = vectors.size;
  const profiles = await accounts();
  const included = [];
  for (const { rows, preferred, reserved } of profiles) {
    const user = 'P' + String(report.users.length + 1).padStart(2, '0');
    const copy = included.find(
      (x) => x.rows.length >= rows.length && duplicateOf(rows, x.rows),
    )?.user;
    if (!copy) included.push({ user, rows });
    report.users.push({
      user,
      count: rows.length,
      reserved,
      copy,
      dated: rows.filter((r) => r.status === 'completed' && r.finished >= 0).length,
    });
    for (const split of [...splits(rows), ...discovery(rows, family)])
      await evaluate(user, preferred, split);
    if (!copy && !reserved) {
      for (let repeat = 2; repeat <= 5; repeat++) {
        for (const split of splits(rows, repeat).filter((s) => s.mode === 'mask'))
          await evaluate(user, preferred, split, repeat);
      }
    }
    console.log(
      user,
      rows.length,
      reserved,
      copy ?? '-',
      report.cases.filter((c) => c.user === user).length,
    );
  }
  const out = new URL('../../../data/recommendation-benchmark/', import.meta.url);
  await mkdir(out, { recursive: true });
  const html = await readFile(new URL('personalized.html', import.meta.url), 'utf8');
  const file = new URL('personalized.html', out);
  await writeFile(
    file,
    html
      .replace('/*METRICS*/', () => metrics.toString() + '\n' + preferencePairs.toString())
      .replace('<!--DATA-->', () => JSON.stringify(report).replaceAll('<', '\\u003c')),
    { mode: 0o600 },
  );
  await chmod(file, 0o600);
  for (const mode of ['mask', 'discovery', 'time']) {
    const cases = report.cases.filter(
      (c) =>
        c.repeat === 1 &&
        c.mode === mode &&
        !c.cold &&
        report.users.some((u) => u.user === c.user && !u.copy && !u.reserved),
    );
    console.log(
      mode,
      [0, 1, 2, 3, 4, 5].map((i) => metrics(cases, i, 10, 'liked').hits),
      metrics(cases, 0, 10, 'liked').targets,
    );
  }
} finally {
  await app.close();
  await sql.end();
  await central.end();
}
