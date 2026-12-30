import assert from 'node:assert/strict';
import { copyFile, readFile, rename, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createCatalogDb } from '../../apps/catalog/src/db/index.ts';
import { aniListRatings } from './anilist.ts';

const cache = new URL('../../data/recommendation-benchmark/anilist-ratings.jsonl', import.meta.url);
const ratings = new Map();
for (const line of (await readFile(cache, 'utf8')).split('\n')) {
  if (!line) continue;
  const entry = JSON.parse(line);
  assert(!ratings.has(entry.id), 'Duplicate AniList record');
  ratings.set(entry.id, entry);
}

const fallbacks = process.argv.includes('--fallbacks')
  ? JSON.parse(await readFile(new URL('rating-fallbacks.json', cache), 'utf8'))
  : {};
const used = new Set();
const updates = new Map();
const files = [];
const missing = new Set();
const stamp = Date.now();
for (const kind of ['anime', 'manga']) {
  const path = fileURLToPath(
    new URL('../../apps/catalog/seed/top-' + kind + '-anilist.json', import.meta.url),
  );
  const raw = await readFile(path, 'utf8');
  const seed = JSON.parse(raw);
  for (const { id, externalIds, kind, metadata } of seed.catalog_media) {
    const anilist = externalIds.anilist;
    const entry = ratings.get(anilist);
    if (!entry && Object.hasOwn(fallbacks, anilist)) {
      const { ratingMean, ratingCount, ratingSource, sourceId } = fallbacks[anilist];
      assert(['mal', 'tmdb'].includes(ratingSource));
      assert(Number.isSafeInteger(sourceId) && sourceId > 0);
      if (externalIds[ratingSource] != null) assert.equal(externalIds[ratingSource], sourceId);
      assert(Number.isFinite(ratingMean) && ratingMean >= 0 && ratingMean <= 100);
      assert(Number.isSafeInteger(ratingCount) && ratingCount > 0);
      const votes = { ratingMean, ratingCount, ratingSource, ratingSourceId: sourceId };
      Object.assign(metadata, votes);
      updates.set(id, { id, anilist, votes });
      used.add(anilist);
      continue;
    }
    if (!entry) {
      missing.add(anilist);
      continue;
    }
    assert.equal(entry.type, kind === 'anime' ? 'ANIME' : 'MANGA', String(anilist));
    const votes = aniListRatings(entry);
    assert(Number.isSafeInteger(votes.ratingCount), 'Missing score distribution for ' + anilist);
    const { averageScore, popularity } = entry;
    assert(
      averageScore == null ||
        (Number.isInteger(averageScore) && averageScore > 0 && averageScore <= 100),
    );
    assert(popularity == null || (Number.isSafeInteger(popularity) && popularity >= 0));
    delete metadata.ratingSource;
    delete metadata.ratingSourceId;
    Object.assign(metadata, votes);
    if (averageScore != null) metadata.providerScore ??= averageScore;
    if (popularity != null && !metadata.providerPopularity)
      metadata.providerPopularity = popularity;
    updates.set(id, { id, anilist, votes, score: averageScore, popularity });
  }
  files.push({ path, raw, next: JSON.stringify(seed, null, 1) + '\n' });
}
console.log({
  unique: updates.size,
  fallbacks: [...used],
  missing: missing.size,
  unresolved: [...missing].slice(0, 20),
});
if (!process.argv.includes('--write')) process.exit(0);
assert(!missing.size, 'Incomplete cache');
const db = createCatalogDb(
  process.env.CATALOG_DATABASE_URL ?? 'postgres://trackt:trackt@localhost:5433/trackt_catalog',
  { max: 1 },
);
const sql = db.$client;
try {
  const patches = [...updates.values()];
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended('catalog-publish', 0))`;
    let changed = 0;
    for (let i = 0; i < patches.length; i += 500) {
      const batch = patches.slice(i, i + 500);
      const [result] = await tx`
      WITH patches AS (
        SELECT m.id, m.metadata - 'ratingSource' - 'ratingSourceId' || p.votes ||
          CASE WHEN m.search_score IS NULL AND p.score IS NOT NULL THEN jsonb_build_object('providerScore',p.score) ELSE '{}'::jsonb END ||
          CASE WHEN coalesce(m.search_popularity,'0')='0' AND p.popularity IS NOT NULL THEN jsonb_build_object('providerPopularity',p.popularity) ELSE '{}'::jsonb END AS meta
        FROM jsonb_to_recordset(${JSON.stringify(batch)}::jsonb) AS p(id uuid, anilist int, votes jsonb, score int,popularity int)
        JOIN catalog_media m ON m.id=p.id AND m.external_ids->>'anilist'=p.anilist::text
        WHERE m.deleted_at IS NULL
      ), updated AS (
        UPDATE catalog_media m SET metadata=p.meta,updated_at=now() FROM patches p
        WHERE m.id=p.id AND m.metadata IS DISTINCT FROM p.meta RETURNING m.id
      )
      SELECT (SELECT count(*)::int FROM patches) matched, count(*)::int changed FROM updated`;
      assert.equal(result.matched, batch.length, 'Seed and database identities differ');
      changed += result.changed;
    }
    for (const { path, raw, next } of files) {
      if (raw === next) continue;
      assert((await readFile(path, 'utf8')) === raw, 'Concurrent seed edit');
      await copyFile(path, path + '.pre-ratings-' + stamp + '.bak');
      await writeFile(path + '.' + stamp + '.tmp', next, { flag: 'wx' });
    }
    for (const { path, raw, next } of files)
      if (raw !== next) await rename(path + '.' + stamp + '.tmp', path);
    console.log({ changed });
  });
} finally {
  await sql.end();
}
