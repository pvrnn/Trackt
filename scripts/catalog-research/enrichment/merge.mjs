import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { DEFAULT_PATCH_PATH, DEFAULT_SEED_DIR, workPaths } from './config.mjs';
import { writeJsonl } from './jsonl.mjs';
import {
  applyMetadataEntries,
  applyRelations,
  emptyMergeReport,
  loadSeedSet,
  writeSeedSet,
} from './merge-core.mjs';
import { loadResults } from './results.mjs';
import { normalizeMediaMetadata } from '../../../packages/shared/src/media-metadata.ts';
import { changedFields } from './schema.mjs';
import { loadVocabulary } from './vocabulary.mjs';

async function readBatch(paths, summary) {
  return JSON.parse(await readFile(resolve(paths.workDir, summary.path), 'utf8'));
}

async function collectEntries(paths, manifest, vocabulary, options, report) {
  const summaries = options.pilotsOnly
    ? manifest.pilots
    : options.includePilots
      ? [...manifest.batches, ...manifest.pilots]
      : manifest.batches;
  const entries = new Map();
  const works = new Map();
  const relationMap = new Map();
  const statuses = {};
  for (const summary of summaries) {
    const batch = await readBatch(paths, summary);
    const resultPath = resolve(paths.workDir, summary.result);
    const loaded = await loadResults(batch, resultPath, vocabulary);
    for (const invalid of loaded.invalid)
      report.validation.invalid.push({ batch: batch.name, ...invalid });
    for (const work of batch.works) works.set(work.id, work);
    for (const work of batch.works) {
      if (!loaded.entries.has(work.id)) {
        report.validation.missingCount++;
        if (report.validation.missingExamples.length < 100) {
          report.validation.missingExamples.push({ batch: batch.name, id: work.id });
        }
      }
    }
    for (const entry of loaded.entries.values()) {
      statuses[entry.status] = (statuses[entry.status] ?? 0) + 1;
      if (entry.status === 'error' || entry.status === 'unverified') {
        report.validation.failedCount++;
        if (report.validation.failures.length < 100) {
          report.validation.failures.push({
            batch: batch.name,
            id: entry.id,
            status: entry.status,
            errors: entry.errors,
          });
        }
        continue;
      }
      const work = works.get(entry.id);
      const changed = changedFields(entry);
      const candidate = {
        type: 'media',
        id: entry.id,
        kind: work.kind,
        sourceSeed: work.sourceSeed,
        status: entry.status,
        confidence: entry.confidence,
        identity: entry.identity,
        sources: entry.sources,
        warnings: entry.warnings,
        errors: entry.errors,
        inferredFields: entry.inferredFields.filter((field) => changed.includes(field)),
        baseMetadata: {},
        metadata: {},
        tagScores: { ...entry.tagScores },
        showTagScores: { ...entry.showTagScores },
      };
      for (const field of changed) {
        candidate.baseMetadata[field] = entry.baseMetadata[field] ?? null;
        candidate.metadata[field] = entry.metadata[field];
      }
      const previous = entries.get(entry.id);
      if (previous) {
        if (JSON.stringify(previous) !== JSON.stringify(candidate)) {
          report.validation.conflicts.push({
            id: entry.id,
            reason: 'Conflicting duplicate result entries',
          });
        } else {
          report.validation.duplicateCount++;
        }
        continue;
      }
      entries.set(entry.id, candidate);
      for (const relation of entry.relations ?? []) {
        const normalized =
          relation.type === 'related' && relation.fromId > relation.toId
            ? { ...relation, fromId: relation.toId, toId: relation.fromId }
            : relation;
        const key = `${normalized.fromId}|${normalized.toId}|${normalized.type}`;
        const existing = relationMap.get(key);
        if (!existing) {
          relationMap.set(key, normalized);
        } else {
          report.validation.relationDuplicateCount++;
          const rank = { low: 0, medium: 1, high: 2 };
          if ((rank[normalized.confidence] ?? 0) > (rank[existing.confidence] ?? 0))
            relationMap.set(key, normalized);
        }
      }
    }
  }
  return { entries: [...entries.values()], relations: [...relationMap.values()], statuses };
}

function blockingErrors(report, allowIncomplete, allowErrors = false) {
  const errors = [];
  if (report.validation.invalid.length)
    errors.push(`${report.validation.invalid.length} invalid result(s)`);
  if (!allowIncomplete && report.validation.missingCount)
    errors.push(`${report.validation.missingCount} missing work result(s)`);
  if (!allowErrors && report.validation.failedCount)
    errors.push(`${report.validation.failedCount} provider failure(s)`);
  if (report.validation.conflicts.length)
    errors.push(`${report.validation.conflicts.length} duplicate conflict(s)`);
  if (report.metadata.conflicts.length)
    errors.push(`${report.metadata.conflicts.length} metadata conflict(s)`);
  if (report.metadata.copyConflicts.length)
    errors.push(`${report.metadata.copyConflicts.length} copy conflict(s)`);
  if (report.metadata.listConflicts.length)
    errors.push(`${report.metadata.listConflicts.length} list conflict(s)`);
  if (report.metadata.missingRows.length)
    errors.push(`${report.metadata.missingRows.length} missing seed row(s)`);
  if (report.relations.conflicts.length)
    errors.push(`${report.relations.conflicts.length} relation conflict(s)`);
  if (report.relations.missingEndpoints.length)
    errors.push(`${report.relations.missingEndpoints.length} missing relation endpoint(s)`);
  return errors;
}

async function writePatch(path, entries, relations, finalValues) {
  const media = [];
  for (const entry of entries) {
    const output = { ...entry, baseMetadata: {}, metadata: {}, tagScores: {}, showTagScores: {} };
    const baseValues = normalizeMediaMetadata(entry.baseMetadata);
    for (const field of Object.keys(normalizeMediaMetadata(entry.metadata))) {
      const base = baseValues[field] ?? null;
      const key = `${entry.id}\0${field}`;
      if (!finalValues.has(key)) continue;
      const final = finalValues.get(key);
      if (isDeepStrictEqual(final ?? null, base ?? null)) continue;
      output.baseMetadata[field] = base;
      output.metadata[field] = final;
    }
    for (const field of ['tags', 'showTags']) {
      const values = output.metadata[field];
      if (!Array.isArray(values)) continue;
      const scoreField = field === 'tags' ? 'tagScores' : 'showTagScores';
      const originalScores = { ...entry.showTagScores, ...entry[scoreField] };
      output[scoreField] = Object.fromEntries(
        values.map((value) => [value, originalScores[value] ?? 0]),
      );
    }
    output.inferredFields = output.inferredFields.filter((field) => field in output.metadata);
    if (Object.keys(output.metadata).length) media.push(output);
  }
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeJsonl(temporary, [
    ...media.sort((a, b) => a.id.localeCompare(b.id)),
    ...relations
      .map((relation) => ({ type: 'relation', relation }))
      .sort((a, b) =>
        `${a.relation.fromId}|${a.relation.toId}|${a.relation.type}`.localeCompare(
          `${b.relation.fromId}|${b.relation.toId}|${b.relation.type}`,
        ),
      ),
  ]);
  await rename(temporary, path);
  return { media: media.length, relations: relations.length };
}

async function runMerge(options = {}) {
  const seedDir = resolve(options.seedDir ?? DEFAULT_SEED_DIR);
  const paths = workPaths(seedDir);
  const manifest = JSON.parse(await readFile(paths.manifestPath, 'utf8'));
  const vocabulary = options.vocabulary ?? loadVocabulary(options.vocabularyPath);
  const patchPath = resolve(options.patchPath ?? DEFAULT_PATCH_PATH);
  const report = {
    ...emptyMergeReport(),
    validation: {
      invalid: [],
      missingCount: 0,
      missingExamples: [],
      conflicts: [],
      failedCount: 0,
      failures: [],
      duplicateCount: 0,
      relationDuplicateCount: 0,
    },
    apply: Boolean(options.apply),
    allowErrors: Boolean(options.allowErrors),
    generatedAt: new Date().toISOString(),
  };
  const collected = await collectEntries(paths, manifest, vocabulary, options, report);
  report.statuses = collected.statuses;
  const seedSet = await loadSeedSet(seedDir, { publish: true });
  const finalValues = applyMetadataEntries(seedSet, collected.entries, { vocabulary, report });
  const acceptedRelations = applyRelations(seedSet, collected.relations, report);
  const errors = blockingErrors(report, options.allowIncomplete, options.allowErrors);
  report.blockingErrors = errors;
  report.dirtySeeds = [...seedSet.seeds.values()]
    .filter((seed) => seed.dirty)
    .map((seed) => seed.name);

  if (options.apply && errors.length) {
    report.finishedAt = new Date().toISOString();
    const reportPath = resolve(
      options.reportPath ?? resolve(paths.reportsDir, 'merge-report.json'),
    );
    await mkdir(dirname(reportPath), { recursive: true });
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    throw new Error(`Merge refused: ${errors.join('; ')}; see ${reportPath}`);
  }

  let writtenSeeds = [];
  let patchManifest = null;
  if (!errors.length) {
    writtenSeeds = await writeSeedSet(seedSet, Boolean(options.apply));
    const patchCounts = await writePatch(
      patchPath,
      collected.entries,
      acceptedRelations,
      finalValues,
    );
    const patchBytes = await readFile(patchPath);
    patchManifest = {
      version: 1,
      generatedAt: new Date().toISOString(),
      sourceInventory: manifest.generatedAt,
      sourceSeedHashes: manifest.seedHashes,
      patch: patchPath,
      sha256: createHash('sha256').update(patchBytes).digest('hex'),
      counts: patchCounts,
      statuses: collected.statuses,
      applied: Boolean(options.apply),
      writtenSeeds,
      blockingErrors: errors,
      conflicts: {
        metadata: report.metadata.conflicts.length,
        copy: report.metadata.copyConflicts.length,
        list: report.metadata.listConflicts.length,
        relations: report.relations.conflicts.length,
      },
    };
    const manifestPath = patchPath.replace(/\.jsonl$/, '-manifest.json');
    await writeFile(manifestPath, `${JSON.stringify(patchManifest, null, 2)}\n`);
    report.patch = {
      path: patchPath,
      manifestPath,
      sha256: patchManifest.sha256,
      counts: patchCounts,
    };
  } else {
    report.patch = { skipped: true, reason: 'Blocking errors; patch not written' };
  }
  report.writtenSeeds = writtenSeeds;
  report.finishedAt = new Date().toISOString();
  const reportPath = resolve(options.reportPath ?? resolve(paths.reportsDir, 'merge-report.json'));
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  return { report, patchManifest, reportPath };
}

async function main() {
  const argv = process.argv.slice(2);
  const value = (flag, fallback) => {
    const at = argv.indexOf(flag);
    return at >= 0 ? argv[at + 1] : fallback;
  };
  const { report, reportPath } = await runMerge({
    seedDir: value('--seeds', DEFAULT_SEED_DIR),
    patchPath: value('--patch', DEFAULT_PATCH_PATH),
    reportPath: value('--report'),
    apply: argv.includes('--apply'),
    pilotsOnly: argv.includes('--pilots'),
    includePilots: argv.includes('--include-pilots'),
    allowIncomplete: argv.includes('--allow-incomplete'),
    allowErrors: argv.includes('--allow-errors'),
    vocabularyPath: value('--vocabulary'),
  });
  console.log(
    JSON.stringify(
      {
        apply: report.apply,
        allowErrors: report.allowErrors,
        statuses: report.statuses,
        providerFailures: report.validation.failedCount,
        metadataApplied: report.metadata.appliedCount,
        metadataAlready: report.metadata.alreadyCount,
        metadataConflicts: report.metadata.conflicts.length,
        relationsApplied: report.relations.appliedCount,
        relationsAlready: report.relations.alreadyCount,
        relationConflicts: report.relations.conflicts.length,
        blockingErrors: report.blockingErrors,
        writtenSeeds: report.writtenSeeds,
        patch: report.patch,
        reportPath,
      },
      null,
      2,
    ),
  );
  if (report.blockingErrors.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}

export { runMerge, collectEntries, blockingErrors, writePatch };
