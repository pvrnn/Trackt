import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_SEED_DIR, ENRICHMENT_DIR, KIND_ORDER, workPaths } from './config.mjs';
import { loadVocabulary } from './vocabulary.mjs';
import {
  loadResults,
  makeErrorEntry,
  nextAttempt,
  pendingWorks,
  resultPathFor,
  withBatchLock,
  writeResults,
} from './results.mjs';

const PROVIDERS = {
  movie: ['tmdb', 'collectTmdbWorks'],
  series: ['tmdb', 'collectTmdbWorks'],
  anime: ['anilist', 'collectAniListWorks'],
  manga: ['anilist', 'collectAniListWorks'],
  webtoon: ['anilist', 'collectAniListWorks'],
  game: ['igdb', 'collectIgdbWorks'],
};

function option(argv, flag, fallback) {
  const at = argv.indexOf(flag);
  return at >= 0 ? argv[at + 1] : fallback;
}

async function locateBatch(paths, value, pilot) {
  const direct = resolve(value);
  try {
    return JSON.parse(await readFile(direct, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const directories = pilot ? ['pilots'] : ['batches', 'pilots'];
  for (const directory of directories) {
    try {
      return JSON.parse(await readFile(resolve(paths.workDir, directory, `${value}.json`), 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  throw new Error(`Batch not found: ${value}`);
}

async function collectBatch(batch, options) {
  const { paths, vocabulary, index } = options;
  const [providerName, exportName] = PROVIDERS[batch.kind];
  const provider = await import(
    pathToFileURL(resolve(ENRICHMENT_DIR, 'providers', `${providerName}.mjs`)).href
  );
  const collect = provider[exportName];
  if (typeof collect !== 'function')
    throw new Error(`Provider ${providerName} lacks ${exportName}`);
  const resultPath = options.resultPath ?? resultPathFor(paths.workDir, batch);
  const loaded = await loadResults(batch, resultPath, vocabulary, {
    validate: !options.reprocessAll,
  });
  if (loaded.invalid.length) {
    throw new Error(
      `Invalid existing results in ${resultPath}: ${JSON.stringify(loaded.invalid.slice(0, 3))}`,
    );
  }
  for (const warning of loaded.warnings) console.warn(warning);
  const entries = loaded.entries;
  const pending = pendingWorks(batch, entries, options);
  if (!pending.length) {
    console.log(`${batch.name}: already complete (${entries.size}/${batch.works.length})`);
    return { batch: batch.name, entries: entries.size, pending: 0 };
  }
  const chunkSize =
    options.chunkSize ??
    (batch.kind === 'series'
      ? 10
      : providerName === 'anilist'
        ? 50
        : providerName === 'igdb'
          ? 100
          : 10);
  console.log(`${batch.name}: ${pending.length} works pending, chunks of ${chunkSize}`);
  for (let offset = 0; offset < pending.length; offset += chunkSize) {
    const chunk = pending.slice(offset, offset + chunkSize);
    let produced;
    try {
      produced = await collect(chunk, {
        cacheDir: paths.cacheDir,
        index,
        vocabulary,
        refresh: options.refresh,
        concurrency: options.concurrency,
        onProgress: (message) => console.log(`${batch.name}: ${message}`),
      });
    } catch (error) {
      for (const work of chunk) {
        entries.set(work.id, makeErrorEntry(work, error, entries.get(work.id), options));
      }
      await writeResults(resultPath, batch, entries);
      throw error;
    }
    if (produced.length !== chunk.length) {
      throw new Error(
        `${providerName} returned ${produced.length} entries for ${chunk.length} works`,
      );
    }
    for (const [index, entry] of produced.entries()) {
      const work = chunk[index];
      if (entry.id !== work.id)
        throw new Error(`Provider returned ${entry.id} instead of ${work.id}`);
      entry.attempts = nextAttempt(entries.get(work.id), entry.status, options);
      entries.set(work.id, entry);
    }
    await writeResults(resultPath, batch, entries);
    console.log(
      `${batch.name}: saved ${Math.min(offset + chunk.length, pending.length)}/${pending.length} pending works`,
    );
  }
  return { batch: batch.name, entries: entries.size, pending: 0, resultPath };
}

async function main() {
  const argv = process.argv.slice(2);
  const seedDir = resolve(option(argv, '--seeds', DEFAULT_SEED_DIR));
  const paths = workPaths(seedDir);
  const manifest = JSON.parse(await readFile(paths.manifestPath, 'utf8'));
  const index = JSON.parse(await readFile(paths.indexPath, 'utf8'));
  const vocabulary = loadVocabulary(option(argv, '--vocabulary', undefined));
  const options = {
    paths,
    vocabulary,
    index,
    refresh: argv.includes('--refresh'),
    reprocessAll: argv.includes('--reprocess'),
    concurrency: Number(option(argv, '--concurrency', 4)),
    chunkSize: option(argv, '--chunk-size') ? Number(option(argv, '--chunk-size')) : undefined,
    resultPath: option(argv, '--results') ? resolve(option(argv, '--results')) : undefined,
    maxAttempts: Number(option(argv, '--max-attempts', 2)),
    retryPartial: argv.includes('--retry-partial'),
    retryUnverified: argv.includes('--retry-unverified'),
  };
  if (argv.includes('--worker')) {
    const kind = option(argv, '--kind');
    if (!KIND_ORDER.includes(kind)) throw new Error('--worker requires a valid --kind');
    const pilot = argv.includes('--pilot');
    const batches = pilot ? manifest.pilots : manifest.batches;
    for (const summary of batches.filter((batch) => batch.kind === kind)) {
      const batch = await locateBatch(paths, summary.name, pilot);
      const resultPath = resultPathFor(paths.workDir, batch);
      const lock = await withBatchLock(resultPath, { batch: batch.name }, async () => {
        const loaded = await loadResults(batch, resultPath, vocabulary, {
          validate: !options.reprocessAll,
        });
        if (!pendingWorks(batch, loaded.entries, options).length) return { skipped: true };
        return collectBatch(batch, { ...options, resultPath });
      });
      if (!lock.acquired) {
        console.log(`${batch.name}: locked by pid ${lock.owner?.pid ?? 'unknown'}`);
        continue;
      }
      if (!lock.value?.skipped) console.log(`${batch.name}: worker finished`);
    }
    return;
  }

  const value = option(argv, '--batch');
  if (!value)
    throw new Error('Usage: collect.mjs --batch <file|name> | --worker --kind <kind> [--pilot]');
  const batch = await locateBatch(paths, value, argv.includes('--pilot'));
  const result = await collectBatch(batch, options);
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? (error.stack ?? error.message) : error);
    process.exit(1);
  });
}

export { collectBatch, locateBatch };
