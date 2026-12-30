import { createHash } from 'node:crypto';
import { qualityScores } from '../../../packages/shared/src/media-scores.ts';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { buildApp } from '../../../apps/catalog/src/app.ts';
import { createCatalogDb } from '../../../apps/catalog/src/db/index.ts';
import { loadCatalogEnv } from '../../../packages/shared/src/env-catalog.ts';
import { prepare } from './weighted.mjs';

import { adjust, fields, rankExperiment, evaluateTail } from './experiment.mjs';
import { renderExperiment } from './experiment-report.mjs';

const out = new URL('../../../data/recommendation-benchmark/', import.meta.url);
const baseline = JSON.parse(await readFile(new URL('weighted.json', out)));
const db = createCatalogDb(
  process.env.CATALOG_DATABASE_URL ?? 'postgres://trackt:trackt@localhost:5433/trackt_catalog',
  { max: 1 },
);
const sql = db.$client;
const app = await buildApp({ db, env: loadCatalogEnv({ NODE_ENV: 'test', LOG_LEVEL: 'error' }) });

async function stories(snapshot) {
  const digest = createHash('sha256');
  const order = [];
  for await (const batch of sql`SELECT id,coalesce(description,'') as text FROM catalog_media
    WHERE deleted_at IS NULL AND (id in ${sql(snapshot.sources)} OR
    (coalesce(season_number,1)<=1 AND NOT genres && array['ecchi','hentai']))
    ORDER BY id`.cursor(1000)) {
    for (const row of batch) {
      order.push(row.id);
      digest.update(row.id + row.text + '\0');
    }
  }
  assert.equal(digest.digest('hex'), snapshot.fingerprint, 'Re-encode the changed synopses');
  return order;
}

async function currentQuality() {
  const ratings = await sql`select id,kind,search_rating_count votes,
    case when metadata ? 'ratingMean' then metadata->>'ratingMean' else search_score end rating,
    coalesce(season_number,1)<=1 AND NOT genres && array['ecchi','hentai'] AS eligible
    from catalog_media where deleted_at is null order by id`;
  const quality = qualityScores(ratings);
  const cohorts = {};
  for (const row of ratings) {
    const { prior, priorVotes } = quality.get(row.id);
    const group = (cohorts[row.kind] ??= { prior, priorVotes, size: 0, known: 0, rated: 0 });
    group.size++;
    if (row.votes !== null) group.known++;
    if (Number(row.votes) > 0 && row.rating !== null) group.rated++;
  }
  return { quality, cohorts };
}

async function version() {
  const [live] =
    await sql`select count(*)::int as size,max(seq)::int as version from catalog_media where deleted_at is null`;
  return live;
}

try {
  const pinnedOnly = process.argv.includes('--pinned');
  const name = pinnedOnly ? 'pinned' : 'four';
  const snapshot = JSON.parse(
    await readFile(new URL(pinnedOnly ? 'stories.json' : 'cosines.json', out)),
  );
  const { sources } = snapshot;
  assert.deepEqual(
    sources,
    baseline.cases.map((c) => c.id),
  );
  await sql`set default_transaction_read_only=on`;
  const catalog = await version();
  if (!pinnedOnly) {
    assert.deepEqual(catalog, snapshot.catalog);
    assert.deepEqual(catalog, baseline.catalog);
  }
  const order = pinnedOnly ? await stories(snapshot) : snapshot.order;
  const { quality, cohorts } = pinnedOnly ? await currentQuality() : {};
  const columns = pinnedOnly ? ['story'] : fields;
  const offsets = new Map(order.map((id, i) => [id, i]));
  const arrays = {};
  for (const field of columns) {
    const data = await readFile(new URL('cosine-' + (pinnedOnly ? 'pinned' : field) + '.bin', out));
    assert.equal(data.byteLength, 4 * order.length * sources.length);
    arrays[field] = new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4);
  }
  const all = await prepare(sql, sources, {
    adjust: (groups) => adjust(groups, quality),
    exhaustive: true,
  });
  const blocked = new Set();
  for (let i = 0; i < order.length; i += 300) {
    const ids = order.slice(i, i + 300);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/catalog/prerequisites',
      payload: { ids },
    });
    assert.equal(res.statusCode, 200);
    const graph = res.json();
    for (const id of ids) if (graph[id]?.length) blocked.add(id);
  }
  const cases = [];
  const keep = new Set(sources);
  for (const [
    i,
    { id, references, excluded, provider, current, demo },
  ] of baseline.cases.entries()) {
    const [source] =
      await sql`select metadata->'recommendations' as listed from catalog_media where id=${id}`;
    const rows = (await all(id, source.listed, [])).filter((r) => !blocked.has(r.id));
    for (const row of rows) {
      const offset = offsets.get(row.id);
      assert.notEqual(offset, undefined);
      row.cos = Object.fromEntries(columns.map((f) => [f, arrays[f][i * order.length + offset]]));
      if (!pinnedOnly) assert(Number.isFinite(row.cos.global));
    }
    const ranked = rankExperiment(rows, current, pinnedOnly);
    if (pinnedOnly) {
      for (const ids of Object.values(ranked.pinned)) {
        assert.equal(new Set(ids).size, 6);
        assert.deepEqual(ids.slice(0, 2), ranked.pinned.A.slice(0, 2));
      }
    }
    const eligible = new Set(rows.map((r) => r.id));
    const valid = references.filter((t) => eligible.has(t));
    for (const x of [...references, ...excluded, ...Object.keys(ranked.scores)]) keep.add(x);
    cases.push({
      id,
      references: valid,
      excluded: [...excluded, ...references.filter((t) => !eligible.has(t))],
      provider,
      demo,
      size: rows.length,
      stories: rows.filter((r) => Number.isFinite(r.cos.story)).length,
      ...ranked,
    });
  }
  const facts =
    await sql`select id,title,kind,year,genres,tags,moods,settings,universe_types,description,
  case when metadata ? 'ratingMean' then metadata->>'ratingMean' else search_score end as mean, metadata->>'ratingSource' as rating_source, metadata->>'pacing' as pacing,search_score,search_popularity,search_rating_count,universes
  from catalog_media where id in ${sql([...keep])}`;
  assert.equal(facts.length, keep.size);
  const works = Object.fromEntries(
    facts.map(({ id, ...work }) => [id, { ...work, adjusted: quality?.get(id) }]),
  );
  assert.deepEqual(catalog, await version(), 'Catalog changed during benchmark');
  assert.equal(cases.filter((c) => !c.demo).length, 60);
  const report = {
    catalog,
    model: snapshot.model,
    pinnedOnly,
    cohorts,
    evaluation: pinnedOnly ? evaluateTail(cases) : undefined,
    counts: pinnedOnly ? { story: snapshot.count } : snapshot.counts,
    indexed: order.length,
    cases,
    works,
  };
  await writeFile(new URL(name + '.json', out), JSON.stringify(report));
  await writeFile(new URL(name + '.html', out), renderExperiment(report));
  console.log({
    catalog,
    works: keep.size,
    cases: cases.length,
    refs: cases.flatMap((c) => c.references).length,
  });
} finally {
  await app.close();
  await sql.end();
}
