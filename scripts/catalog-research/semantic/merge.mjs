import { chmod, copyFile, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  DEFAULT_PATCH_MANIFEST_PATH,
  DEFAULT_PATCH_PATH,
  DEFAULT_WORK_DIR,
  SEED_FILES,
  SCRIPT_DIR,
  TARGET_FIELDS,
  argValue,
  readJson,
  resolveBatchCopies,
  readCopyResolutions,
  same,
  semanticPatch,
  semanticResultsFingerprint,
  serializeSeed,
  sha256,
  writeJson,
} from './common.mjs';
import { validateSemanticResults } from './validate.mjs';

async function optionalJson(path) {
  try {
    return await readJson(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function readWorksAndResults(root, manifest, resolutions) {
  const works = new Map();
  const entries = new Map();
  for (const batch of manifest.batches) {
    const workText = await readFile(resolve(root, batch.worksPath), 'utf8');
    for (const line of workText.split('\n')) {
      if (!line.trim()) continue;
      const work = JSON.parse(line);
      works.set(work.id, resolveBatchCopies(work, resolutions));
    }
    const resultText = await readFile(resolve(root, batch.resultPath), 'utf8');
    for (const line of resultText.split('\n')) {
      if (!line.trim()) continue;
      const entry = JSON.parse(line);
      entries.set(entry.id, entry);
    }
  }
  return { works, entries };
}

function newReport(root, manifest, validation, apply) {
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    workDir: root,
    apply,
    uniqueWorks: manifest.uniqueWorks,
    resultsSha256: validation.resultsSha256,
    validation: {
      ok: validation.ok,
      complete: validation.complete,
      processedWorks: validation.processedWorks,
      errorCount: validation.errorCount,
      reviewCount: validation.reviewCount,
    },
    mediaUuidsWithChanges: 0,
    rowWrites: 0,
    fieldWrites: 0,
    alreadySame: 0,
    skippedReview: 0,
    patchEntries: 0,
    blockingErrors: [],
    writtenSeeds: [],
    backupDir: null,
    patchPath: null,
    patchSha256: null,
  };
}

export async function mergeSemantic(options = {}) {
  const root = resolve(options.workDir ?? DEFAULT_WORK_DIR);
  const apply = options.apply ?? false;
  const manifest = await readJson(resolve(root, 'manifest.json'));
  const validationPath = resolve(
    options.validationPath ?? resolve(root, 'reports/merge-validation.json'),
  );
  const validation = await validateSemanticResults({
    workDir: root,
    allowPartial: false,
    reportPath: validationPath,
  });
  if (!validation.ok) {
    throw new Error(`Semantic validation failed; see ${validationPath}`);
  }
  const report = newReport(root, manifest, validation, apply);
  let qa = null;
  if (apply) {
    const qaPath = resolve(options.qaPath ?? resolve(root, 'reports/qa-final.json'));
    qa = await readJson(qaPath);
    const reviewed = new Set(qa.reviewedBatches ?? []);
    const missingQa = manifest.batches.filter((batch) => !reviewed.has(batch.name));
    if (
      !qa.ok ||
      !qa.complete ||
      qa.resultsSha256 !== validation.resultsSha256 ||
      missingQa.length
    ) {
      throw new Error(
        `QA is not valid for these exact results; missing batches: ${missingQa
          .map((batch) => batch.name)
          .slice(0, 10)
          .join(', ')}`,
      );
    }
    report.qa = { ok: qa.ok, complete: qa.complete, sampleCount: qa.sampleCount ?? null };
  }

  const resolutions = await readCopyResolutions(root, manifest);
  const { works, entries } = await readWorksAndResults(root, manifest, resolutions);
  if ((await semanticResultsFingerprint(root, manifest)) !== validation.resultsSha256) {
    report.blockingErrors.push('Result files changed during merge preparation');
  }
  const lastApply = await optionalJson(resolve(root, 'reports/last-apply.json'));
  const states = [];
  const homes = new Map();
  for (const seed of SEED_FILES) {
    const path = resolve(manifest.seedDir, seed.name);
    const text = await readFile(path, 'utf8');
    const currentHash = sha256(text);
    const baselineHash = resolutions?.afterHashes[seed.name] ?? manifest.seedHashes[seed.name];
    const allowedHashes = new Set(
      [baselineHash, lastApply?.afterHashes?.[seed.name]].filter(Boolean),
    );
    if (!allowedHashes.has(currentHash)) {
      report.blockingErrors.push(`${seed.name}: seed hash changed since batch generation`);
    }
    const data = JSON.parse(text);
    if (serializeSeed(text, data) !== text) {
      report.blockingErrors.push(`${seed.name}: serialization would reformat unrelated content`);
    }
    const state = { seed, path, text, data, currentHash, baselineHash };
    states.push(state);
    for (const [rowIndex, row] of (data.catalog_media ?? []).entries()) {
      if (!homes.has(row.id)) homes.set(row.id, []);
      homes.get(row.id).push({ state, row, rowIndex });
    }
  }

  const changedRows = new Set();
  const changedUuids = new Set();
  const patchEntries = [];
  for (const [id, entry] of entries) {
    if (!Object.keys(entry.metadata).length) continue;
    const work = works.get(id);
    if (!work) {
      report.blockingErrors.push(`${id}: missing batch work`);
      continue;
    }
    if ((work.copyConflictReasons ?? []).length) {
      report.skippedReview++;
      continue;
    }
    const metadata = semanticPatch(work, entry);
    if (!Object.keys(metadata).length) continue;
    const copies = homes.get(id) ?? [];
    if (!copies.length) {
      report.blockingErrors.push(`${id}: no seed copy found`);
      continue;
    }
    let eligible = true;
    for (const { state, row } of copies) {
      const baselineCopy = work.copies.find((copy) => copy.seed === state.seed.name);
      if (
        !baselineCopy ||
        baselineCopy.kind !== row.kind ||
        (baselineCopy.seasonNumber ?? null) !== (row.seasonNumber ?? null)
      ) {
        report.blockingErrors.push(`${id}: copy identity changed in ${state.seed.name}`);
        eligible = false;
        break;
      }
    }
    if (!eligible) continue;
    const patchEntry = {
      type: 'semantic-media',
      id,
      kind: work.kind,
      seasonNumber: work.seasonNumber ?? null,
      metadata: structuredClone(metadata),
      baseMetadata: structuredClone(work.metadata),
      sources: entry.sources,
      ...(entry.note ? { note: entry.note } : {}),
      homes: work.homes,
    };
    for (const { state, row, rowIndex } of copies) {
      for (const field of TARGET_FIELDS) {
        if (!(field in metadata)) continue;
        const desired = metadata[field];
        if (same(row.metadata?.[field], desired)) {
          report.alreadySame++;
          continue;
        }
        if (
          state.currentHash !== state.baselineHash ||
          !same(row.metadata?.[field], work.metadata[field])
        ) {
          report.blockingErrors.push(
            `${id}: ${field} differs from the original seed; refusing to overwrite`,
          );
          eligible = false;
          break;
        }
        row.metadata ??= {};
        row.metadata[field] = structuredClone(desired);
        report.fieldWrites++;
        changedRows.add(`${state.seed.name}\0${rowIndex}\0${id}`);
        changedUuids.add(id);
      }
      if (!eligible) break;
    }
    if (eligible) patchEntries.push(patchEntry);
  }
  report.mediaUuidsWithChanges = changedUuids.size;
  report.rowWrites = changedRows.size;
  report.patchEntries = patchEntries.length;

  const patchPath = resolve(options.patchPath ?? DEFAULT_PATCH_PATH);
  const patchManifestPath = resolve(options.patchManifestPath ?? DEFAULT_PATCH_MANIFEST_PATH);
  if (apply && report.fieldWrites > 0 && (await exists(patchPath))) {
    report.blockingErrors.push(`Patch already exists: ${patchPath}`);
  }
  if (report.blockingErrors.length) {
    report.ok = false;
    if (options.reportPath) await writeJson(resolve(options.reportPath), report);
    return report;
  }

  const patchText =
    patchEntries.map((entry) => JSON.stringify(entry)).join('\n') +
    (patchEntries.length ? '\n' : '');
  if (!apply) {
    report.ok = true;
    report.patchPath = patchPath;
    report.patchSha256 = sha256(patchText);
    if (options.reportPath) await writeJson(resolve(options.reportPath), report);
    return report;
  }

  if (apply && report.fieldWrites === 0 && (await exists(patchPath))) {
    const patchManifest = await optionalJson(patchManifestPath);
    report.ok = true;
    report.patchPath = patchPath;
    report.patchSha256 = patchManifest?.patchSha256 ?? sha256(await readFile(patchPath));
    if (options.reportPath) await writeJson(resolve(options.reportPath), report);
    return report;
  }

  const beforeHashes = Object.fromEntries(
    states.map((state) => [state.seed.name, state.currentHash]),
  );
  for (const state of states) {
    if (sha256(await readFile(state.path)) !== state.currentHash) {
      report.blockingErrors.push(`${state.seed.name}: changed immediately before apply`);
    }
  }
  if (report.blockingErrors.length) {
    report.ok = false;
    if (options.reportPath) await writeJson(resolve(options.reportPath), report);
    return report;
  }

  if (report.fieldWrites > 0) {
    const backupDir = resolve(root, 'backups', new Date().toISOString().replaceAll(':', '-'));
    await mkdir(backupDir, { recursive: true });
    for (const state of states) {
      await copyFile(state.path, resolve(backupDir, state.seed.name));
    }
    await writeJson(resolve(backupDir, 'manifest.json'), {
      createdAt: new Date().toISOString(),
      seedHashes: beforeHashes,
      resultsSha256: validation.resultsSha256,
    });
    report.backupDir = backupDir;
  }

  const serialized = new Map();
  for (const state of states) {
    const output = serializeSeed(state.text, state.data);
    serialized.set(state.seed.name, output);
    if (report.fieldWrites > 0 && output !== state.text) {
      const temporary = `${state.path}.semantic-${process.pid}.tmp`;
      await writeFile(temporary, output);
      await chmod(temporary, (await stat(state.path)).mode);
      await rename(temporary, state.path);
      report.writtenSeeds.push(state.seed.name);
    }
  }
  const afterHashes = Object.fromEntries(
    states.map((state) => [state.seed.name, sha256(serialized.get(state.seed.name))]),
  );
  if (patchEntries.length && (report.fieldWrites > 0 || !(await exists(patchPath)))) {
    await mkdir(dirname(patchPath), { recursive: true });
    await mkdir(dirname(patchManifestPath), { recursive: true });
    await writeFile(patchPath, patchText);
    report.patchPath = patchPath;
    report.patchSha256 = sha256(patchText);
    await writeJson(patchManifestPath, {
      version: 1,
      createdAt: new Date().toISOString(),
      patchPath,
      patchSha256: report.patchSha256,
      entries: patchEntries.length,
      resultsSha256: validation.resultsSha256,
      seedHashesBefore: beforeHashes,
      seedHashesAfter: afterHashes,
      validationPath,
      qaPath: options.qaPath ?? resolve(root, 'reports/qa-final.json'),
    });
    if (await exists(validation.reviewPath)) {
      const reviewTarget = resolve(
        options.reviewPath ?? resolve(SCRIPT_DIR, '../semantic-review.jsonl'),
      );
      await mkdir(dirname(reviewTarget), { recursive: true });
      await copyFile(validation.reviewPath, reviewTarget);
    }
  }
  await writeJson(resolve(root, 'reports/last-apply.json'), {
    createdAt: new Date().toISOString(),
    beforeHashes,
    afterHashes,
    resultsSha256: validation.resultsSha256,
    patchSha256: report.patchSha256,
  });
  report.ok = true;
  if (options.reportPath) await writeJson(resolve(options.reportPath), report);
  return report;
}

async function main() {
  const argv = process.argv.slice(2);
  const root = resolve(argValue(argv, '--work-dir', DEFAULT_WORK_DIR));
  const apply = argv.includes('--apply');
  const reportPath = resolve(
    argValue(
      argv,
      '--report',
      resolve(root, apply ? 'reports/merge-apply.json' : 'reports/merge-dry-run.json'),
    ),
  );
  const report = await mergeSemantic({
    workDir: root,
    apply,
    reportPath,
    qaPath: argValue(argv, '--qa', resolve(root, 'reports/qa-final.json')),
    patchPath: argValue(argv, '--patch', DEFAULT_PATCH_PATH),
    patchManifestPath: argValue(argv, '--patch-manifest', DEFAULT_PATCH_MANIFEST_PATH),
    reviewPath: argValue(argv, '--review-output', undefined),
  });
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
