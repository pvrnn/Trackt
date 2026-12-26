import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isUuid } from './canonical.mjs';
import { DEFAULT_PATCH_PATH, DEFAULT_SEED_DIR, RELATION_TYPES } from './config.mjs';
import { scanJsonl } from './jsonl.mjs';
import { blockingErrors } from './merge.mjs';
import {
  applyMetadataEntries,
  applyRelations,
  emptyMergeReport,
  loadSeedSet,
  writeSeedSet,
} from './merge-core.mjs';
import { validateEntry } from './schema.mjs';
import { loadVocabulary } from './vocabulary.mjs';

async function readPatch(path) {
  const media = [];
  const relations = [];
  const invalid = [];
  await scanJsonl(
    path,
    (line, number) => {
      if (line.type === 'media') media.push({ ...line, line: number });
      else if (line.type === 'relation') relations.push({ ...line.relation, line: number });
      else invalid.push({ line: number, errors: ['Unknown patch line type'] });
    },
    { allowTornTail: false },
  );
  return { media, relations, invalid };
}

function validateRelation(relation) {
  const errors = [];
  if (!isUuid(relation.fromId) || !isUuid(relation.toId) || relation.fromId === relation.toId) {
    errors.push('Relation endpoints must be different UUIDs');
  }
  if (!RELATION_TYPES.includes(relation.type)) errors.push('Invalid relation type');
  if (!['high', 'medium', 'low'].includes(relation.confidence))
    errors.push('Invalid relation confidence');
  try {
    const url = new URL(relation.source);
    if (!['http:', 'https:'].includes(url.protocol)) errors.push('Invalid relation source');
  } catch {
    errors.push('Invalid relation source');
  }
  return errors;
}

async function runApplyPatch(options = {}) {
  const seedDir = resolve(options.seedDir ?? DEFAULT_SEED_DIR);
  const patchPath = resolve(options.patchPath ?? DEFAULT_PATCH_PATH);
  const vocabulary = options.vocabulary ?? loadVocabulary(options.vocabularyPath);
  const patch = await readPatch(patchPath);
  const patchBytes = await readFile(patchPath);
  const sha256 = createHash('sha256').update(patchBytes).digest('hex');
  const manifestPath = resolve(
    options.manifestPath ?? patchPath.replace(/\.jsonl$/, '-manifest.json'),
  );
  let patchManifest;
  try {
    patchManifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch (error) {
    throw new Error(`Patch manifest unavailable at ${manifestPath}: ${error.message}`);
  }
  if (patchManifest.sha256 !== sha256) {
    throw new Error(`Patch SHA-256 mismatch; expected ${patchManifest.sha256}, got ${sha256}`);
  }
  if (!Array.isArray(patchManifest.blockingErrors)) {
    throw new Error('Patch manifest must contain a blockingErrors array');
  }
  if (patchManifest.blockingErrors.length) {
    throw new Error(`Patch has blocking errors: ${patchManifest.blockingErrors.join('; ')}`);
  }
  const seedSet = await loadSeedSet(seedDir, { optional: true, publish: true });
  if (!seedSet.seeds.size) throw new Error(`No seed files found in ${seedDir}`);
  const report = {
    ...emptyMergeReport(),
    validation: {
      invalid: patch.invalid,
      missingCount: 0,
      missingExamples: [],
      conflicts: [],
      failedCount: 0,
      failures: [],
      duplicateCount: 0,
      relationDuplicateCount: 0,
    },
    patch: patchPath,
    manifestPath,
    patchManifest,
    sha256,
    apply: Boolean(options.apply),
    generatedAt: new Date().toISOString(),
  };

  const applicableMedia = [];
  for (const entry of patch.media) {
    const copies = seedSet.homes.get(entry.id);
    if (!copies?.length) {
      report.metadata.missingRows.push({
        line: entry.line,
        id: entry.id,
        sourceSeed: entry.sourceSeed,
      });
      continue;
    }
    const reference = copies.find((copy) => copy.seed === entry.sourceSeed) ?? copies[0];
    const errors = validateEntry({ ...entry, relations: [] }, reference.row, vocabulary);
    if (errors.length) report.validation.invalid.push({ line: entry.line, id: entry.id, errors });
    applicableMedia.push(entry);
  }
  for (const relation of patch.relations) {
    const errors = validateRelation(relation);
    if (errors.length) report.validation.invalid.push({ line: relation.line, errors });
  }
  if (report.validation.invalid.length) {
    throw new Error(
      `Patch validation failed with ${report.validation.invalid.length} error(s); no seeds were written`,
    );
  }

  const media = applicableMedia.map(({ line: _line, ...entry }) => entry);
  const relations = patch.relations.map(({ line: _line, ...relation }) => relation);
  applyMetadataEntries(seedSet, media, { vocabulary, report });
  applyRelations(seedSet, relations, report);
  const errors = blockingErrors(report, false, false);
  report.blockingErrors = errors;
  report.dirtySeeds = [...seedSet.seeds.values()]
    .filter((seed) => seed.dirty)
    .map((seed) => seed.name);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const reportPath = resolve(options.reportPath ?? `${patchPath}.report-${stamp}.json`);
  const writeReport = async () => {
    await mkdir(dirname(reportPath), { recursive: true });
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  };
  if (errors.length) {
    report.finishedAt = new Date().toISOString();
    await writeReport();
    throw new Error(
      `Patch refused: ${errors.join('; ')}; no seeds were written; see ${reportPath}`,
    );
  }
  report.writtenSeeds = await writeSeedSet(seedSet, Boolean(options.apply));
  report.finishedAt = new Date().toISOString();
  await writeReport();
  return { report, reportPath };
}

async function main() {
  const argv = process.argv.slice(2);
  const value = (flag, fallback) => {
    const at = argv.indexOf(flag);
    return at >= 0 ? argv[at + 1] : fallback;
  };
  const { report, reportPath } = await runApplyPatch({
    seedDir: value('--seeds', DEFAULT_SEED_DIR),
    patchPath: value('--patch', DEFAULT_PATCH_PATH),
    manifestPath: value('--manifest'),
    reportPath: value('--report'),
    vocabularyPath: value('--vocabulary'),
    apply: argv.includes('--apply'),
  });
  console.log(
    JSON.stringify(
      {
        apply: report.apply,
        metadataApplied: report.metadata.appliedCount,
        metadataAlready: report.metadata.alreadyCount,
        metadataConflicts: report.metadata.conflicts.length,
        missingRows: report.metadata.missingRows.length,
        relationsApplied: report.relations.appliedCount,
        relationConflicts: report.relations.conflicts.length,
        missingEndpoints: report.relations.missingEndpoints.length,
        blockingErrors: report.blockingErrors,
        writtenSeeds: report.writtenSeeds,
        reportPath,
      },
      null,
      2,
    ),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}

export { runApplyPatch, readPatch, validateRelation };
