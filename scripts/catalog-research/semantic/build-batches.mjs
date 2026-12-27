import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  BATCH_SIZE,
  DEFAULT_SEED_DIR,
  DEFAULT_VOCABULARY_PATH,
  DEFAULT_WORK_DIR,
  KIND_ORDER,
  SEED_FILES,
  TARGET_FIELDS,
  argValue,
  loadVocabulary,
  present,
  sha256,
  slimRow,
  targetMetadata,
  writeJson,
} from './common.mjs';

const exists = async (path) => {
  try {
    await readFile(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
};

function emptyCoverage() {
  return Object.fromEntries(
    KIND_ORDER.map((kind) => [
      kind,
      {
        total: 0,
        fields: Object.fromEntries(TARGET_FIELDS.map((field) => [field, 0])),
        invalidValues: Object.fromEntries(TARGET_FIELDS.map((field) => [field, 0])),
      },
    ]),
  );
}

function addCoverage(coverage, work, vocabulary) {
  const target = coverage[work.kind];
  if (!target) throw new Error(`Unknown kind ${work.kind} for ${work.id}`);
  target.total++;
  for (const field of TARGET_FIELDS) {
    const value = work.metadata[field];
    if (!present(value)) continue;
    target.fields[field]++;
    const allowed = new Set(vocabulary.fields[field]);
    const values = field === 'pacing' ? [value] : Array.isArray(value) ? value : [value];
    for (const item of values) {
      if (typeof item !== 'string' || !allowed.has(item)) target.invalidValues[field]++;
    }
  }
}

function copyIdentity(copy) {
  return `${copy.kind}\0${copy.seasonNumber ?? ''}`;
}

export async function buildSemanticBatches(options = {}) {
  const seedDir = resolve(options.seedDir ?? DEFAULT_SEED_DIR);
  const workDir = resolve(options.workDir ?? DEFAULT_WORK_DIR);
  const batchSize = options.batchSize ?? BATCH_SIZE;
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 300) {
    throw new Error('batchSize must be an integer between 1 and 300');
  }
  const manifestPath = resolve(workDir, 'manifest.json');
  if (await exists(manifestPath)) {
    throw new Error(`${manifestPath} already exists; resume the existing batches instead`);
  }

  const vocabulary = await loadVocabulary(options.vocabularyPath ?? DEFAULT_VOCABULARY_PATH);
  const records = new Map();
  const seedHashes = {};

  for (const seed of SEED_FILES) {
    const path = resolve(seedDir, seed.name);
    const bytes = await readFile(path);
    seedHashes[seed.name] = sha256(bytes);
    const data = JSON.parse(bytes.toString('utf8'));
    if (!Array.isArray(data.catalog_media)) throw new Error(`${seed.name} has no catalog_media`);

    for (const [order, row] of data.catalog_media.entries()) {
      if (!row?.id || !KIND_ORDER.includes(row.kind)) {
        throw new Error(`${seed.name}: invalid media row at index ${order}`);
      }
      const metadata = targetMetadata(row.metadata);
      const copy = {
        seed: seed.name,
        kind: row.kind,
        seasonNumber: row.seasonNumber ?? null,
        valueSignature: JSON.stringify(metadata),
      };
      const priority = seed.priority[row.kind] ?? 99;
      const existing = records.get(row.id);
      if (!existing) {
        records.set(row.id, {
          row: slimRow(row, seed.name),
          priority,
          order,
          homes: [seed.name],
          copies: [copy],
        });
        continue;
      }
      if (!existing.homes.includes(seed.name)) existing.homes.push(seed.name);
      existing.copies.push(copy);
      if (priority < existing.priority) {
        existing.row = slimRow(row, seed.name);
        existing.priority = priority;
        existing.order = order;
      }
    }
  }

  const byKind = Object.fromEntries(KIND_ORDER.map((kind) => [kind, []]));
  const coverageBefore = emptyCoverage();
  let identityConflicts = 0;
  let valueConflicts = 0;
  let duplicateCopies = 0;

  for (const record of records.values()) {
    const work = record.row;
    const identity = copyIdentity(record.copies[0]);
    const reasons = [];
    if (record.copies.some((copy) => copyIdentity(copy) !== identity)) {
      reasons.push('identity');
      identityConflicts++;
    }
    if (record.copies.some((copy) => copy.valueSignature !== record.copies[0].valueSignature)) {
      reasons.push('values');
      valueConflicts++;
    }
    work.homes = record.homes;
    work.copyCount = record.copies.length;
    work.copyConflictReasons = reasons;
    work.copies = record.copies.map(({ seed, kind, seasonNumber }) => ({
      seed,
      kind,
      seasonNumber,
    }));
    byKind[work.kind].push({ work, priority: record.priority, order: record.order });
    duplicateCopies += record.copies.length - 1;
  }

  await mkdir(resolve(workDir, 'batches'), { recursive: true });
  await mkdir(resolve(workDir, 'results'), { recursive: true });
  await mkdir(resolve(workDir, 'reports'), { recursive: true });
  await writeJson(resolve(workDir, 'vocabulary.json'), vocabulary);

  const batches = [];
  for (const kind of KIND_ORDER) {
    const selected = byKind[kind].sort(
      (left, right) =>
        left.priority - right.priority ||
        left.order - right.order ||
        left.work.id.localeCompare(right.work.id),
    );
    for (let offset = 0; offset < selected.length; offset += batchSize) {
      const number = Math.floor(offset / batchSize) + 1;
      const name = `${kind}-${String(number).padStart(4, '0')}`;
      const works = selected.slice(offset, offset + batchSize).map(({ work }) => {
        addCoverage(coverageBefore, work, vocabulary);
        return work;
      });
      const worksPath = `batches/${name}.works.jsonl`;
      const resultPath = `results/${name}.jsonl`;
      const batch = {
        name,
        kind,
        start: offset,
        end: offset + works.length - 1,
        count: works.length,
        worksPath,
        resultPath,
        vocabularySha256: vocabulary.sourceSha256,
      };
      await writeFile(
        resolve(workDir, worksPath),
        works.map((work) => JSON.stringify(work)).join('\n') + '\n',
      );
      await writeJson(resolve(workDir, `batches/${name}.json`), batch);
      batches.push({
        name,
        kind,
        start: offset,
        count: works.length,
        path: `batches/${name}.json`,
        worksPath,
        resultPath,
      });
    }
  }

  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    seedDir,
    seedHashes,
    vocabulary: {
      path: vocabulary.sourcePath,
      sha256: vocabulary.sourceSha256,
      version: vocabulary.version,
    },
    batchSize,
    uniqueWorks: records.size,
    duplicateCopies,
    copyConflicts: { identity: identityConflicts, values: valueConflicts },
    counts: Object.fromEntries(KIND_ORDER.map((kind) => [kind, byKind[kind].length])),
    batches,
  };
  await writeJson(manifestPath, manifest);
  await writeJson(resolve(workDir, 'coverage-before.json'), coverageBefore);
  return { manifest, coverageBefore };
}

async function main() {
  const argv = process.argv.slice(2);
  const { manifest, coverageBefore } = await buildSemanticBatches({
    seedDir: argValue(argv, '--seeds', DEFAULT_SEED_DIR),
    workDir: argValue(argv, '--work-dir', DEFAULT_WORK_DIR),
    vocabularyPath: argValue(argv, '--vocabulary', DEFAULT_VOCABULARY_PATH),
    batchSize: Number(argValue(argv, '--batch-size', BATCH_SIZE)),
  });
  console.log(
    JSON.stringify(
      {
        uniqueWorks: manifest.uniqueWorks,
        duplicateCopies: manifest.duplicateCopies,
        copyConflicts: manifest.copyConflicts,
        counts: manifest.counts,
        batches: manifest.batches.length,
        batchSize: manifest.batchSize,
        coverageBefore,
        workDir: resolve(argValue(argv, '--work-dir', DEFAULT_WORK_DIR)),
      },
      null,
      2,
    ),
  );
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
