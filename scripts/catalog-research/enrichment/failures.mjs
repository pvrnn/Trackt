import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CATALOG_RESEARCH_DIR, DEFAULT_SEED_DIR, KIND_ORDER, workPaths } from './config.mjs';
import { loadResults } from './results.mjs';
import { loadVocabulary } from './vocabulary.mjs';

const cell = (value) =>
  String(value ?? '')
    .replaceAll('|', '\\|')
    .replaceAll('\n', ' ');

async function main() {
  const argv = process.argv.slice(2);
  const value = (flag, fallback) => {
    const at = argv.indexOf(flag);
    return at >= 0 ? argv[at + 1] : fallback;
  };
  const seedDir = resolve(value('--seeds', DEFAULT_SEED_DIR));
  const paths = workPaths(seedDir);
  const manifest = JSON.parse(await readFile(paths.manifestPath, 'utf8'));
  const vocabulary = loadVocabulary(value('--vocabulary', undefined));
  const failures = [];
  const partial = [];

  for (const summary of manifest.batches) {
    const batch = JSON.parse(await readFile(resolve(paths.workDir, summary.path), 'utf8'));
    const loaded = await loadResults(batch, resolve(paths.workDir, summary.result), vocabulary, {
      validate: false,
    });
    for (const work of batch.works) {
      const entry = loaded.entries.get(work.id);
      const base = {
        id: work.id,
        kind: work.kind,
        title: work.title,
        year: work.year,
        seasonNumber: work.seasonNumber,
        externalIds: work.externalIds,
        batch: batch.name,
      };
      if (!entry) {
        failures.push({
          ...base,
          status: 'missing',
          attempts: 0,
          errors: ['Missing result entry'],
          warnings: [],
        });
      } else if (entry.status === 'error' || entry.status === 'unverified') {
        failures.push({
          ...base,
          status: entry.status,
          attempts: entry.attempts ?? 1,
          errors: entry.errors ?? [],
          warnings: entry.warnings ?? [],
        });
      } else if (entry.status === 'partial') {
        partial.push({
          ...base,
          status: entry.status,
          attempts: entry.attempts ?? 1,
          errors: entry.errors ?? [],
          warnings: entry.warnings ?? [],
        });
      }
    }
  }

  const byKind = Object.fromEntries(
    KIND_ORDER.map((kind) => [
      kind,
      {
        failures: failures.filter((entry) => entry.kind === kind).length,
        partial: partial.filter((entry) => entry.kind === kind).length,
      },
    ]),
  );
  const report = {
    generatedAt: new Date().toISOString(),
    inventoryGeneratedAt: manifest.generatedAt,
    totalFailures: failures.length,
    totalPartial: partial.length,
    byKind,
    failures,
    partial,
  };
  const jsonPath = resolve(paths.reportsDir, 'failures.json');
  await mkdir(dirname(jsonPath), { recursive: true });
  await writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`);

  const lines = [
    '# Catalog enrichment failures',
    '',
    `Generated: ${report.generatedAt}`,
    `Inventory: ${report.inventoryGeneratedAt}`,
    '',
    'Provider failures and missing results are not merged. After reviewing this file, use `--allow-errors` explicitly for validation and merge. Partial results remain visible separately.',
    '',
    '| Kind | Failures / missing | Partial |',
    '|---|---:|---:|',
    ...KIND_ORDER.map((kind) => `| ${kind} | ${byKind[kind].failures} | ${byKind[kind].partial} |`),
    '',
    '## Failures and missing results',
    '',
    '| Kind | Work | Batch | Attempts | Status | External ids | Errors |',
    '|---|---|---|---:|---|---|---|',
  ];
  for (const entry of failures) {
    const work = `${cell(entry.title)}${entry.seasonNumber != null ? ` (season ${entry.seasonNumber})` : ''} — \`${entry.id}\``;
    lines.push(
      `| ${entry.kind} | ${work} | ${entry.batch} | ${entry.attempts} | ${entry.status} | \`${cell(JSON.stringify(entry.externalIds))}\` | ${cell(JSON.stringify(entry.errors))} |`,
    );
  }
  lines.push(
    '',
    '## Partial results',
    '',
    '| Kind | Work | Batch | Warnings |',
    '|---|---|---|---|',
  );
  for (const entry of partial) {
    const work = `${cell(entry.title)}${entry.seasonNumber != null ? ` (season ${entry.seasonNumber})` : ''} — \`${entry.id}\``;
    lines.push(
      `| ${entry.kind} | ${work} | ${entry.batch} | ${cell(JSON.stringify(entry.warnings))} |`,
    );
  }
  lines.push('');
  const output = resolve(value('--out', resolve(CATALOG_RESEARCH_DIR, 'enrichment-failures.md')));
  await writeFile(output, lines.join('\n'));
  console.log(
    JSON.stringify(
      {
        totalFailures: report.totalFailures,
        totalPartial: report.totalPartial,
        byKind,
        output,
        jsonPath,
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
