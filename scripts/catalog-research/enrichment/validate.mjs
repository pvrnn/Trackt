import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_SEED_DIR, workPaths } from './config.mjs';
import { loadResults } from './results.mjs';
import { loadVocabulary } from './vocabulary.mjs';

const PRINT = new Set(['manga', 'webtoon']);
const SCREEN = new Set(['anime', 'series', 'movie']);

async function validate(options = {}) {
  const seedDir = resolve(options.seedDir ?? DEFAULT_SEED_DIR);
  const paths = workPaths(seedDir);
  const manifest = JSON.parse(await readFile(paths.manifestPath, 'utf8'));
  const index = JSON.parse(await readFile(paths.indexPath, 'utf8'));
  const vocabulary = options.vocabulary ?? loadVocabulary(options.vocabularyPath);
  const summaries = options.pilots ? manifest.pilots : manifest.batches;
  const selected = options.kind
    ? summaries.filter((batch) => batch.kind === options.kind)
    : summaries;
  const report = {
    generatedAt: new Date().toISOString(),
    batches: 0,
    works: 0,
    statuses: {},
    errors: [],
    failedCount: 0,
    failures: [],
    allowErrors: Boolean(options.allowErrors),
    warnings: [],
    unknownRecommendationTargets: 0,
    recommendationRelationOverlaps: 0,
    uniformSignatures: [],
  };
  const globalEntries = new Map();

  for (const summary of selected) {
    const batch = JSON.parse(await readFile(resolve(paths.workDir, summary.path), 'utf8'));
    const loaded = await loadResults(batch, resolve(paths.workDir, summary.result), vocabulary);
    report.batches++;
    report.works += batch.works.length;
    for (const invalid of loaded.invalid) report.errors.push({ batch: batch.name, ...invalid });
    for (const warning of loaded.warnings) report.warnings.push({ batch: batch.name, warning });
    const present = new Set(loaded.entries.keys());
    for (const work of batch.works) {
      if (!present.has(work.id))
        report.errors.push({ batch: batch.name, id: work.id, errors: ['Missing result entry'] });
    }
    const signatures = new Map();
    for (const entry of loaded.entries.values()) {
      report.statuses[entry.status] = (report.statuses[entry.status] ?? 0) + 1;
      if (entry.status === 'error' || entry.status === 'unverified') {
        report.failedCount++;
        if (report.failures.length < 100) {
          report.failures.push({
            batch: batch.name,
            id: entry.id,
            status: entry.status,
            errors: entry.errors,
          });
        }
      }
      const previous = globalEntries.get(entry.id);
      if (previous && JSON.stringify(previous) !== JSON.stringify(entry)) {
        report.errors.push({
          id: entry.id,
          errors: [`Conflicting results in ${previous.batch} and ${batch.name}`],
        });
      } else {
        globalEntries.set(entry.id, { ...entry, batch: batch.name });
      }
      for (const relation of entry.relations ?? []) {
        const fromKind = index.kinds[relation.fromId];
        const toKind = index.kinds[relation.toId];
        if (!fromKind || !toKind) {
          report.errors.push({
            batch: batch.name,
            id: entry.id,
            errors: ['Relation endpoint absent from catalog index'],
          });
        } else if (relation.type === 'adaptation' && !(PRINT.has(fromKind) && SCREEN.has(toKind))) {
          report.errors.push({
            batch: batch.name,
            id: entry.id,
            errors: [`Invalid adaptation direction ${fromKind} -> ${toKind}`],
          });
        }
      }
      const recommendations = new Set([
        ...(entry.metadata.recommendations ?? []),
        ...(entry.metadata.showRecommendations ?? []),
      ]);
      for (const id of recommendations) {
        if (!index.kinds[id]) report.unknownRecommendationTargets++;
      }
      const relations = new Set(
        (entry.relations ?? []).flatMap((relation) => [relation.fromId, relation.toId]),
      );
      for (const id of recommendations)
        if (relations.has(id)) report.recommendationRelationOverlaps++;
      if (entry.status === 'error' || entry.status === 'unverified') continue;
      const signature = JSON.stringify({
        metadata: entry.metadata,
        relations: entry.relations ?? [],
      });
      if (signature.length > 20) {
        if (!signatures.has(signature)) signatures.set(signature, []);
        signatures.get(signature).push(entry.id);
      }
    }
    const threshold = Math.max(4, Math.ceil(batch.works.length * 0.2));
    for (const ids of signatures.values()) {
      if (ids.length >= threshold) {
        report.uniformSignatures.push({
          batch: batch.name,
          count: ids.length,
          examples: ids.slice(0, 10),
        });
      }
    }
  }
  report.ok = report.errors.length === 0 && (options.allowErrors || report.failedCount === 0);
  return { report, paths };
}

async function main() {
  const argv = process.argv.slice(2);
  const value = (flag, fallback) => {
    const at = argv.indexOf(flag);
    return at >= 0 ? argv[at + 1] : fallback;
  };
  const { report, paths } = await validate({
    seedDir: value('--seeds', DEFAULT_SEED_DIR),
    vocabularyPath: value('--vocabulary'),
    pilots: argv.includes('--pilots'),
    kind: value('--kind'),
    allowErrors: argv.includes('--allow-errors'),
  });
  const reportPath = resolve(
    paths.reportsDir,
    `validation-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
  );
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    JSON.stringify(
      {
        ...report,
        errors: report.errors.slice(0, 20),
        failures: report.failures.slice(0, 20),
        validationErrorCount: report.errors.length,
        errorCount: report.errors.length + report.failedCount,
        reportPath,
      },
      null,
      2,
    ),
  );
  if (!report.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}

export { validate };
