import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildApp } from '../../../apps/catalog/src/app.ts';
import { createCatalogDb } from '../../../apps/catalog/src/db/index.ts';
import { loadCatalogEnv } from '../../../packages/shared/src/env-catalog.ts';

const name = process.argv.includes('--pinned') ? 'pinned' : 'four';
const report = JSON.parse(
  await readFile(
    new URL('../../../data/recommendation-benchmark/' + name + '.json', import.meta.url),
  ),
);
const db = createCatalogDb(
  process.env.CATALOG_DATABASE_URL ?? 'postgres://trackt:trackt@localhost:5433/trackt_catalog',
  { max: 1 },
);
const sql = db.$client;
const app = await buildApp({ db, env: loadCatalogEnv({ NODE_ENV: 'test', LOG_LEVEL: 'error' }) });
try {
  await sql`set default_transaction_read_only=on`;
  const [snapshot] =
    await sql`select count(*)::int as size,max(seq)::int as version from catalog_media where deleted_at is null`;
  assert.deepEqual(snapshot, report.catalog, 'Regenerate the benchmark for the current snapshot');
  const times = [];
  let matches = 0,
    hits = 0;
  for (const c of report.cases) {
    const expected = c.pinned.A;
    const [saved] =
      await sql`select targets,scores from catalog_media_recommendation where source_id=${c.id}`;
    assert(saved, 'Missing recommendations for ' + c.id);
    const start = performance.now();
    const res = await app.inject({
      url: '/v1/catalog/recommendations?mode=similar&limit=6&id=' + c.id,
    });
    times.push(performance.now() - start);
    assert.equal(res.statusCode, 200);
    const out = res.json().results;
    assert.deepEqual(
      out.map((r) => r.id),
      saved.targets.slice(0, 6),
    );
    if (!c.demo) hits += out.filter((r) => c.references.includes(r.id)).length;
    if (out.every((r, i) => r.id === expected[i]) && out.length === expected.length) {
      matches++;
      for (const [i, id] of expected.entries()) {
        const points = Object.values(c.scores[id].points.A).reduce((a, b) => a + b, 0);
        assert(Math.abs(points - saved.scores[i]) < 0.0001, 'Score mismatch ' + id);
      }
    } else
      console.log(
        report.works[c.id].title,
        expected.map((id) => report.works[id].title),
        out.map((r) => r.title),
      );
  }
  times.sort((a, b) => a - b);
  console.log({
    matches,
    cases: times.length,
    hits,
    medianMs: times[Math.floor(times.length / 2)],
  });
  assert.equal(matches, times.length);
} finally {
  await app.close();
  await sql.end();
}
