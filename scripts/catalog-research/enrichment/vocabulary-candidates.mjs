import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_SEED_DIR, workPaths } from './config.mjs';
import { cleanText, termKey } from './text.mjs';
import { loadResults } from './results.mjs';
import { loadVocabulary } from './vocabulary.mjs';

function option(argv, flag, fallback) {
  const at = argv.indexOf(flag);
  return at >= 0 ? argv[at + 1] : fallback;
}

async function main() {
  const argv = process.argv.slice(2);
  const seedDir = resolve(option(argv, '--seeds', DEFAULT_SEED_DIR));
  const paths = workPaths(seedDir);
  const manifest = JSON.parse(await readFile(paths.manifestPath, 'utf8'));
  const vocabulary = loadVocabulary(option(argv, '--vocabulary', undefined));
  const limit = Number(option(argv, '--limit', 5000));
  const pilots = argv.includes('--pilots');
  const kind = option(argv, '--kind', null);
  const summaries = (pilots ? manifest.pilots : manifest.batches).filter(
    (summary) => !kind || summary.kind === kind,
  );
  const terms = new Map();
  let works = 0;
  let missing = 0;

  for (const summary of summaries) {
    const batch = JSON.parse(await readFile(resolve(paths.workDir, summary.path), 'utf8'));
    const loaded = await loadResults(batch, resolve(paths.workDir, summary.result), vocabulary, {
      validate: false,
    });
    for (const work of batch.works) {
      works++;
      const entry = loaded.entries.get(work.id);
      if (!entry) {
        missing++;
        continue;
      }
      const identity = work.kind === 'series' ? `series:${work.externalIds.tmdb}` : work.id;
      const seen = new Set();
      for (const raw of entry.unmappedTerms ?? []) {
        const display = cleanText(raw);
        const key = termKey(display);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        if (vocabulary.isExcluded(display) || vocabulary.isSpoiler(display)) continue;
        if (vocabulary.resolve(display, work.kind).length) continue;
        if (!terms.has(key)) {
          terms.set(key, {
            key,
            displays: {},
            count: 0,
            identities: new Set(),
            kinds: {},
            examples: {},
          });
        }
        const candidate = terms.get(key);
        if (candidate.identities.has(identity)) continue;
        candidate.identities.add(identity);
        candidate.count++;
        candidate.displays[display] = (candidate.displays[display] ?? 0) + 1;
        candidate.kinds[work.kind] = (candidate.kinds[work.kind] ?? 0) + 1;
        const examples = candidate.examples[work.kind] ?? [];
        if (examples.length < 3) examples.push({ id: work.id, title: work.title });
        candidate.examples[work.kind] = examples;
      }
    }
  }

  const rows = [...terms.values()]
    .map((candidate) => ({
      key: candidate.key,
      display:
        Object.entries(candidate.displays).sort(
          (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
        )[0]?.[0] ?? candidate.key,
      count: candidate.count,
      kinds: candidate.kinds,
      examples: candidate.examples,
    }))
    .sort((a, b) => b.count - a.count || a.display.localeCompare(b.display));
  const report = {
    generatedAt: new Date().toISOString(),
    vocabularyVersion: vocabulary.data.version,
    scope: `${pilots ? 'pilots' : 'full catalog'}${kind ? `:${kind}` : ''}`,
    works,
    missing,
    uniqueTerms: rows.length,
    repeatedTerms: rows.filter((row) => row.count > 1).length,
    terms: rows.slice(0, limit),
  };
  const output = resolve(
    option(
      argv,
      '--out',
      resolve(
        paths.reportsDir,
        `vocabulary-candidates${kind ? `-${kind}` : ''}${pilots ? '-pilots' : ''}.json`,
      ),
    ),
  );
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    JSON.stringify(
      {
        ...Object.fromEntries(Object.entries(report).filter(([key]) => key !== 'terms')),
        output,
        top: rows.slice(0, 30).map(({ display, count, kinds }) => ({ display, count, kinds })),
      },
      null,
      2,
    ),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? (error.stack ?? error.message) : error);
    process.exit(1);
  });
}
