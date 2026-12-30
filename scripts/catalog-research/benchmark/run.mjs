import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildApp } from '../../../apps/catalog/src/app.ts';
import { createCatalogDb } from '../../../apps/catalog/src/db/index.ts';
import { loadCatalogEnv } from '../../../packages/shared/src/env-catalog.ts';
import { analyze, render } from './report.mjs';
import { prepare, select } from './weighted.mjs';
import { fuse, methods, rank, summarize } from './ranking.mjs';

const env = loadCatalogEnv({ NODE_ENV: 'test', LOG_LEVEL: 'error' });
const db = createCatalogDb(
  process.env.CATALOG_DATABASE_URL ?? 'postgres://trackt:trackt@localhost:5433/trackt_catalog',
  { max: 1 },
);
const sql = db.$client;
const app = await buildApp({ db, env });
const out = resolve(import.meta.dirname, '../../../data/recommendation-benchmark');

async function request(options) {
  const reply = await app.inject(options);
  assert.equal(reply.statusCode, 200, reply.body.slice(0, 300));
  return reply.json();
}

const weighted = process.argv.includes('--weighted');
const columns = weighted ? ['current', 'weighted', 'anchored'] : methods;

async function prerequisites(ids) {
  const graph = {};
  for (let i = 0; i < ids.length; i += 300) {
    Object.assign(
      graph,
      await request({
        method: 'POST',
        url: '/v1/catalog/prerequisites',
        payload: { ids: ids.slice(i, i + 300) },
      }),
    );
  }
  return graph;
}

async function compare(id, targets, probe, shortlist) {
  const { results } = await request({
    method: 'GET',
    url: `/v1/catalog/recommendations?mode=hybrid&id=${id}&limit=12`,
  });
  const [source] =
    await sql`select metadata->'recommendations' as listed from catalog_media where id=${id}`;
  const currentIds = results.map((r) => r.id);
  const neighbors =
    await sql`select target_id from catalog_media_neighbor where source_id=${id} order by similarity desc,target_id`;
  assert.equal(neighbors.length, 50, `Missing neighbors for ${id}`);
  const vectorIds = neighbors.map((r) => r.target_id);
  const ids = [
    ...new Set([...currentIds, ...vectorIds, ...targets, ...Object.values(probe ?? {}).flat()]),
  ];
  const rows = await sql`
    select m.id, m.title, m.kind, m.year from catalog_media m join catalog_media s on s.id=${id}
    where m.id in ${sql(ids)} and m.id<>s.id and m.kind=s.kind
      and lower(trim(m.title))<>lower(trim(s.title)) and m.deleted_at is null
      and coalesce(m.season_number,1)<=1 and not m.genres && array['ecchi','hentai']
      and m.id not in (
        select to_id from catalog_media_relation where from_id=s.id
        union all select from_id from catalog_media_relation where to_id=s.id
      )`;
  const titles = new Map(rows.map((r) => [r.id, r.title]));
  const pool = (ids) => {
    const seen = new Set();
    return ids
      .filter((id) => {
        if (!titles.has(id)) return false;
        const title = titles.get(id).trim().toLowerCase();
        if (seen.has(title)) return false;
        seen.add(title);
        return true;
      })
      .slice(0, 12);
  };
  const a = pool(currentIds);
  const b = pool(vectorIds);
  const candidates = shortlist
    ? await shortlist(id, source.listed, [...vectorIds, ...currentIds])
    : [];
  const graph = await prerequisites([
    ...new Set([...titles.keys(), ...candidates.map((r) => r.id)]),
  ]);
  const current = rank(a, titles, graph);
  const extra = shortlist ? select(candidates, graph, current) : {};
  if (shortlist) {
    const without = select(
      candidates.map((r) => ({ ...r, score: r.score - r.parts.vector })),
      graph,
      current,
    );
    extra.noVector = without.anchored;
    const chosen = new Set([
      ...extra.strict,
      ...extra.weighted,
      ...extra.anchored,
      ...extra.anchoredStrict,
      ...extra.noVector,
    ]);
    extra.scores = Object.fromEntries(
      candidates.filter((r) => chosen.has(r.id)).map((r) => [r.id, r.parts]),
    );
  }
  const pick = (order) => rank(order, titles, graph);
  return {
    id,
    ...extra,
    provider: targets.filter((t) => source.listed?.includes(t)),
    references: targets.filter((t) => titles.has(t) && !graph[t]?.length),
    excluded: targets.filter((t) => !titles.has(t) || graph[t]?.length),
    current,
    vector: pick(b),
    combined: pick(fuse(a, b)),
    pools: [a, b],
    ...(probe ? { control: pick(pool(probe.control)), noTitle: pick(pool(probe.noTitle)) } : {}),
  };
}

async function benchmark() {
  const text = await readFile(new URL('references.tsv', import.meta.url), 'utf8');
  const fixed = text
    .trim()
    .split('\n')
    .map((line) => line.split('\t').slice(0, 4));
  const sources = fixed.map((row) => row[0]);
  const sample = await sql`select id from (
    select id,kind,row_number() over(partition by kind order by md5('trackt-v1-'||id::text),id) as n
    from catalog_media where deleted_at is null and id not in ${sql(sources)}
      and coalesce(season_number,1)<=1 and not genres && array['ecchi','hentai']
  ) x where n <= 7 order by kind,n`;
  const probes = process.argv.includes('--probe')
    ? JSON.parse(await readFile(resolve(out, 'probe.json'), 'utf8'))
    : {};
  if (process.argv.includes('--probe')) {
    assert(
      sources.every(
        (id) => probes[id]?.control?.length === 50 && probes[id]?.noTitle?.length === 50,
      ),
      'Incomplete title probe',
    );
  }
  const demos = weighted
    ? [
        'c11c8ef7-ec48-507f-b2dd-358442193942', // Iron Man
        '6c444d48-d7d8-566e-afa1-3aa964641fdf', // Inside Out
        '41e6ef18-9734-5a16-b8b6-f7739f87ebf2', // The Mandalorian
        '226ea9a1-7842-54a4-877e-cd8ebe2d31a5', // Loki
      ]
    : [];
  const shortlist = weighted
    ? await prepare(sql, [...sources, ...sample.map((r) => r.id), ...demos])
    : null;
  const cases = [];
  for (const [id, ...targets] of [...fixed, ...sample.map((r) => [r.id])]) {
    cases.push(await compare(id, targets, probes[id], shortlist));
  }
  assert.equal(new Set(cases.map((c) => c.id)).size, 60);
  for (const id of demos) cases.push({ ...(await compare(id, [], null, shortlist)), demo: true });
  const all = [
    ...new Set(
      cases.flatMap((c) => [
        c.id,
        ...Object.keys(c.scores ?? {}),
        ...c.references,
        ...c.excluded,
        ...c.pools.flat(),
        ...(c.control ?? []),
        ...(c.noTitle ?? []),
      ]),
    ),
  ];
  const facts =
    await sql`select id,kind,title,year,season_number,tags,moods,genres from catalog_media where id in ${sql(all)}`;
  assert.equal(all.length, facts.length);
  const [catalog] =
    await sql`select count(*)::int as size,max(seq)::int as version from catalog_media where deleted_at is null`;
  const summary = summarize(
    cases.filter((c) => !c.demo),
    columns,
  );
  const review = JSON.parse(await readFile(new URL('review.json', import.meta.url), 'utf8'));
  const report = analyze({
    catalog,
    methods: columns,
    summary,
    cases,
    review,
    works: Object.fromEntries(facts.map(({ id, ...work }) => [id, work])),
  });
  await mkdir(out, { recursive: true });
  await writeFile(
    resolve(out, weighted ? 'weighted.json' : 'results.json'),
    JSON.stringify(report, null, 2) + '\n',
  );
  await writeFile(resolve(out, weighted ? 'weighted.html' : 'benchmark.html'), render(report));
  console.log({
    catalog,
    methods: columns,
    summary,
    excluded: cases.flatMap((c) => c.excluded).map((id) => report.works[id].title),
  });
}

try {
  await sql`set default_transaction_read_only=on`;
  await benchmark();
} finally {
  await app.close();
  await sql.end();
}
