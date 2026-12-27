import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_SEED_DIR, KIND_ORDER, workPaths } from './config.mjs';
import { isTerminal, loadResults } from './results.mjs';
import { loadVocabulary } from './vocabulary.mjs';

async function status(options = {}) {
  const seedDir = resolve(options.seedDir ?? DEFAULT_SEED_DIR);
  const paths = workPaths(seedDir);
  const manifest = JSON.parse(await readFile(paths.manifestPath, 'utf8'));
  const vocabulary = options.vocabulary ?? loadVocabulary(options.vocabularyPath);
  const summaries = options.pilots ? manifest.pilots : manifest.batches;
  const byKind = Object.fromEntries(
    KIND_ORDER.map((kind) => [
      kind,
      {
        total: 0,
        entries: 0,
        pending: 0,
        failed: 0,
        statuses: {},
        tags: 0,
        credits: 0,
        recommendations: 0,
        relations: 0,
        batches: 0,
        completeBatches: 0,
      },
    ]),
  );
  const pendingBatches = [];
  for (const summary of summaries) {
    const batch = JSON.parse(await readFile(resolve(paths.workDir, summary.path), 'utf8'));
    const loaded = await loadResults(batch, resolve(paths.workDir, summary.result), vocabulary);
    const bucket = byKind[batch.kind];
    bucket.batches++;
    bucket.total += batch.works.length;
    bucket.entries += loaded.entries.size;
    let pending = loaded.invalid.length;
    for (const work of batch.works) {
      const entry = loaded.entries.get(work.id);
      if (!entry || !isTerminal(entry, options)) pending++;
      if (!entry) continue;
      bucket.statuses[entry.status] = (bucket.statuses[entry.status] ?? 0) + 1;
      if (entry.status === 'error' && isTerminal(entry, options)) bucket.failed++;
      bucket.tags += entry.metadata?.tags?.length ?? 0;
      bucket.credits += entry.metadata?.credits?.length ?? 0;
      bucket.recommendations +=
        (entry.metadata?.recommendations?.length ?? 0) +
        (entry.metadata?.showRecommendations?.length ?? 0);
      bucket.relations += entry.relations?.length ?? 0;
    }
    bucket.pending += pending;
    if (pending)
      pendingBatches.push({
        name: batch.name,
        kind: batch.kind,
        pending,
        invalid: loaded.invalid.length,
      });
    else bucket.completeBatches++;
  }
  let rateLimits = {};
  try {
    for (const name of await readdir(paths.cacheDir)) {
      if (!name.endsWith('-rate.json')) continue;
      rateLimits[name.replace(/-rate\.json$/, '')] = JSON.parse(
        await readFile(resolve(paths.cacheDir, name), 'utf8'),
      );
    }
  } catch {}
  return {
    manifest: { generatedAt: manifest.generatedAt, uniqueWorks: manifest.uniqueWorks },
    byKind,
    pendingBatches,
    rateLimits,
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const value = (flag, fallback) => {
    const at = argv.indexOf(flag);
    return at >= 0 ? argv[at + 1] : fallback;
  };
  const result = await status({
    seedDir: value('--seeds', DEFAULT_SEED_DIR),
    vocabularyPath: value('--vocabulary'),
    pilots: argv.includes('--pilots'),
    maxAttempts: Number(value('--max-attempts', 2)),
    retryPartial: argv.includes('--retry-partial'),
    retryUnverified: argv.includes('--retry-unverified'),
  });
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}

export { status };
