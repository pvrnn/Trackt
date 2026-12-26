import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_SEED_DIR, KIND_ORDER, workPaths } from './config.mjs';
import { readCache } from './http.mjs';
import { loadResults } from './results.mjs';
import { validateEntry } from './schema.mjs';
import { loadVocabulary } from './vocabulary.mjs';

function randomGenerator(seed) {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let result = value;
    result = Math.imul(result ^ (result >>> 15), result | 1);
    result ^= result + Math.imul(result ^ (result >>> 7), result | 61);
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(items, random) {
  const output = [...items];
  for (let index = output.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [output[index], output[other]] = [output[other], output[index]];
  }
  return output;
}

async function identityCacheCheck(work, entry, paths) {
  const externalId = work.externalIds[entry.identity.provider];
  let key;
  if (work.kind === 'movie') key = `tmdb:movie-enrichment-v1:${externalId}`;
  else if (work.kind === 'series')
    key = `tmdb:season-enrichment-v1:${externalId}:${work.seasonNumber}`;
  else if (work.kind === 'game') key = `igdb:game-enrichment-v1:${externalId}`;
  else key = `anilist:media-enrichment-v1:${externalId}`;
  const provider =
    work.kind === 'game'
      ? 'igdb'
      : work.kind === 'anime' || work.kind === 'manga' || work.kind === 'webtoon'
        ? 'anilist'
        : 'tmdb';
  const cached = await readCache(paths.cacheDir, provider, key);
  if (!cached) return { checked: false, warning: `Cache missing for ${key}` };
  const body = cached.body?.body ?? cached.body;
  const errors = [];
  if (work.kind === 'series') {
    const showCached = await readCache(
      paths.cacheDir,
      'tmdb',
      `tmdb:show-enrichment-v1:${externalId}`,
    );
    const show = showCached?.body?.body ?? showCached?.body;
    if (String(show?.id) !== String(externalId))
      errors.push(`Show id ${show?.id} != ${externalId}`);
    if (body?.season_number !== work.seasonNumber)
      errors.push(`Season ${body?.season_number} != ${work.seasonNumber}`);
    const expected = show?.seasons?.find((season) => season.season_number === work.seasonNumber);
    if (expected && body?.id !== expected.id)
      errors.push(`Season record id ${body?.id} != ${expected.id}`);
  } else {
    const observedId = body?.id ?? body?.results?.[0]?.id;
    if (String(observedId) !== String(externalId))
      errors.push(`Provider id ${observedId} != ${externalId}`);
  }
  return { checked: true, errors, sourceUrl: cached.sourceUrl, fetchedAt: cached.fetchedAt };
}

async function runQa(options = {}) {
  const seedDir = resolve(options.seedDir ?? DEFAULT_SEED_DIR);
  const paths = workPaths(seedDir);
  const manifest = JSON.parse(await readFile(paths.manifestPath, 'utf8'));
  const vocabulary = options.vocabulary ?? loadVocabulary(options.vocabularyPath);
  const summaries = options.pilots ? manifest.pilots : manifest.batches;
  const random = randomGenerator(options.seed ?? 42);
  const grouped = Object.fromEntries(KIND_ORDER.map((kind) => [kind, []]));
  const validationErrors = [];
  for (const summary of summaries) {
    if (options.kind && summary.kind !== options.kind) continue;
    const batch = JSON.parse(await readFile(resolve(paths.workDir, summary.path), 'utf8'));
    const works = new Map(batch.works.map((work) => [work.id, work]));
    const loaded = await loadResults(batch, resolve(paths.workDir, summary.result), vocabulary);
    validationErrors.push(...loaded.invalid.map((invalid) => ({ batch: batch.name, ...invalid })));
    for (const entry of loaded.entries.values()) {
      const work = works.get(entry.id);
      const errors = validateEntry(entry, work, vocabulary);
      if (errors.length) validationErrors.push({ batch: batch.name, id: entry.id, errors });
      grouped[work.kind].push({ work, entry, batch: batch.name });
    }
  }
  const sampleSize = options.sample ?? 10;
  const samples = [];
  for (const kind of KIND_ORDER) {
    for (const item of shuffled(grouped[kind], random).slice(0, sampleSize)) {
      const identity = item.entry.identity.matched
        ? await identityCacheCheck(item.work, item.entry, paths)
        : { checked: false, warning: 'Identity not verified' };
      samples.push({
        batch: item.batch,
        id: item.work.id,
        kind: item.work.kind,
        title: item.work.title,
        year: item.work.year,
        seasonNumber: item.work.seasonNumber,
        status: item.entry.status,
        confidence: item.entry.confidence,
        tags: item.entry.metadata.tags ?? [],
        showTags: item.entry.metadata.showTags ?? [],
        moods: item.entry.metadata.moods ?? [],
        pacing: item.entry.metadata.pacing,
        credits: item.entry.metadata.credits?.length ?? 0,
        recommendations:
          (item.entry.metadata.recommendations?.length ?? 0) +
          (item.entry.metadata.showRecommendations?.length ?? 0),
        relations: item.entry.relations?.length ?? 0,
        inferredFields: item.entry.inferredFields,
        unmappedTerms: item.entry.unmappedTerms?.slice(0, 20) ?? [],
        warnings: item.entry.warnings,
        errors: item.entry.errors,
        identity,
      });
    }
  }
  const identityErrors = samples.flatMap((sample) =>
    (sample.identity.errors ?? []).map((error) => ({ id: sample.id, error })),
  );
  const report = {
    generatedAt: new Date().toISOString(),
    seed: options.seed ?? 42,
    samplePerKind: sampleSize,
    sampled: samples.length,
    validationErrors,
    identityErrors,
    cacheWarnings: samples.flatMap((sample) =>
      sample.identity.warning ? [{ id: sample.id, warning: sample.identity.warning }] : [],
    ),
    samples,
  };
  report.ok = validationErrors.length === 0 && identityErrors.length === 0;
  return { report, paths };
}

async function main() {
  const argv = process.argv.slice(2);
  const value = (flag, fallback) => {
    const at = argv.indexOf(flag);
    return at >= 0 ? argv[at + 1] : fallback;
  };
  const { report, paths } = await runQa({
    seedDir: value('--seeds', DEFAULT_SEED_DIR),
    vocabularyPath: value('--vocabulary'),
    pilots: argv.includes('--pilots'),
    kind: value('--kind'),
    sample: Number(value('--sample', 10)),
    seed: Number(value('--seed', 42)),
  });
  const reportPath = resolve(
    paths.reportsDir,
    `qa-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
  );
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    JSON.stringify({ ...report, samples: report.samples.slice(0, 3), reportPath }, null, 2),
  );
  if (!report.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}

export { runQa, identityCacheCheck };
