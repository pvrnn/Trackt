import { createReadStream } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { UNIVERSES } from './universes.mjs';
import {
  DEFAULT_WORK_DIR,
  KIND_ORDER,
  LIST_FIELDS,
  TARGET_FIELDS,
  argValue,
  isHttpUrl,
  isIndependentSource,
  present,
  readJson,
  resolveBatchCopies,
  readCopyResolutions,
  same,
  semanticPatch,
  semanticResultsFingerprint,
  writeJson,
} from './common.mjs';

const ROOT_FIELDS = new Set(['id', 'status', 'metadata', 'sources', 'note']);
const STATUSES = new Set(['ok', 'review', 'blocked']);

async function lines(path, onLine) {
  const input = createReadStream(path, { encoding: 'utf8' });
  const reader = createInterface({ input, crlfDelay: Infinity });
  let number = 0;
  for await (const line of reader) {
    number++;
    if (line.trim()) await onLine(line, number);
  }
}

function emptyCoverage() {
  return Object.fromEntries(
    KIND_ORDER.map((kind) => [
      kind,
      {
        total: 0,
        fields: Object.fromEntries(TARGET_FIELDS.map((field) => [field, 0])),
      },
    ]),
  );
}

function addCoverage(coverage, kind, metadata) {
  const target = coverage[kind];
  if (!target) return;
  target.total++;
  for (const field of TARGET_FIELDS) {
    if (present(metadata?.[field])) target.fields[field]++;
  }
}

function error(report, batch, line, id, message) {
  report.errorCount++;
  if (report.errors.length < 1000) report.errors.push({ batch, line, id, message });
}

function allowedValues(vocabulary, field) {
  if (field === 'universes') return UNIVERSES;
  const values = vocabulary.fields[field];
  return Array.isArray(values) ? values : Object.keys(values ?? {});
}

// Contrôle pur partagé par validate.mjs (contrôle a posteriori) et append-result.mjs
// (contrôle à l'écriture). Retourne les erreurs bloquantes et les avertissements.
// Les modifications sans source indépendante hors fournisseurs sont un avertissement :
// la mission n'impose pas de quota minimum de sources par média.
export function checkEntry(entry, work, vocabulary, spoilerPatterns) {
  const errors = [];
  const warnings = [];
  const id = work.id;
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    errors.push('Result line is not an object');
    return { errors, warnings };
  }
  for (const key of Object.keys(entry)) {
    if (!ROOT_FIELDS.has(key)) errors.push(`Unknown root field ${key}`);
  }
  if (entry.id !== id) errors.push(`UUID mismatch: ${entry.id}`);
  if (!STATUSES.has(entry.status)) errors.push('Invalid or missing status');
  if (entry.note !== undefined && (typeof entry.note !== 'string' || !entry.note.trim())) {
    errors.push('note must be a non-empty string');
  }
  if (['review', 'blocked'].includes(entry.status) && !entry.note?.trim()) {
    errors.push(`${entry.status} requires a note`);
  }
  if (!entry.metadata || typeof entry.metadata !== 'object' || Array.isArray(entry.metadata)) {
    errors.push('metadata must be an object');
    return { errors, warnings };
  }
  for (const key of Object.keys(entry.metadata)) {
    if (!TARGET_FIELDS.includes(key)) {
      errors.push(`Metadata field ${key} is not allowed`);
    }
  }
  for (const field of TARGET_FIELDS) {
    if (!(field in entry.metadata)) continue;
    const value = entry.metadata[field];
    const allowed = allowedValues(vocabulary, field);
    if (LIST_FIELDS.includes(field)) {
      if (!Array.isArray(value)) {
        errors.push(`${field} must be a list`);
        continue;
      }
      if (new Set(value).size !== value.length) {
        errors.push(`${field} contains duplicates`);
      }
      for (const item of value) {
        if (typeof item !== 'string' || !allowed.includes(item)) {
          errors.push(`${field} has non-canonical value ${JSON.stringify(item)}`);
        }
      }
    } else if (typeof value !== 'string' || !allowed.includes(value)) {
      errors.push(`${field} has non-canonical value ${JSON.stringify(value)}`);
    }
    if (same(value, work.metadata[field])) {
      errors.push(`${field} is unchanged and must be omitted`);
    }
  }
  if (entry.status !== 'ok' && Object.keys(entry.metadata).length) {
    errors.push(`${entry.status} cannot contain metadata changes`);
  }
  if (!Array.isArray(entry.sources)) {
    errors.push('sources must be a list');
  } else {
    if (new Set(entry.sources).size !== entry.sources.length) {
      errors.push('sources contains duplicates');
    }
    for (const source of entry.sources) {
      if (!isHttpUrl(source)) errors.push(`Invalid source URL ${source}`);
    }
    if (Object.keys(entry.metadata).length && !entry.sources.some(isIndependentSource)) {
      warnings.push('Changes have no independent (non-provider) source');
    }
    if (!Object.keys(entry.metadata).length && !entry.sources.length && !entry.note?.trim()) {
      errors.push('No-change result needs sources or a note');
    }
  }
  const serializedMetadata = JSON.stringify(entry.metadata);
  for (const pattern of spoilerPatterns) {
    if (new RegExp(pattern, 'i').test(serializedMetadata)) {
      errors.push('Possible spoiler pattern in metadata');
    }
  }
  return { errors, warnings };
}

function validateEntry(entry, work, batch, line, report, vocabulary, spoilerPatterns) {
  const errorStart = report.errorCount;
  const { errors, warnings } = checkEntry(entry, work, vocabulary, spoilerPatterns);
  for (const message of errors) error(report, batch, line, work.id, message);
  for (const message of warnings) {
    report.warningCount++;
    if (report.warnings.length < 1000) {
      report.warnings.push({ batch, line, id: work.id, message });
    }
  }
  return report.errorCount === errorStart ? entry : null;
}

export async function validateSemanticResults(options = {}) {
  const workDir = resolve(options.workDir ?? DEFAULT_WORK_DIR);
  const allowPartial = options.allowPartial ?? false;
  const manifest = await readJson(resolve(workDir, 'manifest.json'));
  const resolutions = await readCopyResolutions(workDir, manifest);
  const vocabulary = await readJson(resolve(workDir, 'vocabulary.json'));
  const sourceVocabulary = await readJson(manifest.vocabulary.path);
  const coverageBefore = await readJson(resolve(workDir, 'coverage-before.json'));
  const report = {
    version: 1,
    generatedAt: new Date().toISOString(),
    workDir,
    allowPartial,
    complete: false,
    ok: false,
    uniqueWorks: manifest.uniqueWorks,
    resultsSha256: await semanticResultsFingerprint(workDir, manifest),
    processedWorks: 0,
    missingWorks: 0,
    duplicateWorks: 0,
    errorCount: 0,
    warningCount: 0,
    errors: [],
    warnings: [],
    statuses: { ok: 0, review: 0, blocked: 0 },
    modifiedFields: Object.fromEntries(
      KIND_ORDER.map((kind) => [
        kind,
        Object.fromEntries(TARGET_FIELDS.map((field) => [field, 0])),
      ]),
    ),
    coverageBefore,
    coverageAfter: emptyCoverage(),
    processedCoverage: emptyCoverage(),
    sourceCount: 0,
    independentSourceCount: 0,
    reviewCount: 0,
  };
  const seen = new Map();
  const review = [];

  for (const batch of manifest.batches) {
    const works = new Map();
    const order = [];
    await lines(resolve(workDir, batch.worksPath), async (line, lineNumber) => {
      let work;
      try {
        work = JSON.parse(line);
      } catch {
        error(report, batch.name, lineNumber, null, 'Invalid work JSONL');
        return;
      }
      if (works.has(work.id)) error(report, batch.name, lineNumber, work.id, 'Duplicate work UUID');
      works.set(work.id, resolveBatchCopies(work, resolutions));
      order.push(work.id);
    });

    const resultPath = resolve(workDir, batch.resultPath);
    let resultExists = true;
    try {
      await readFile(resultPath);
    } catch (error_) {
      if (error_.code !== 'ENOENT') throw error_;
      resultExists = false;
    }
    if (resultExists) {
      await lines(resultPath, async (line, lineNumber) => {
        let entry;
        try {
          entry = JSON.parse(line);
        } catch {
          error(report, batch.name, lineNumber, null, 'Invalid result JSON');
          return;
        }
        const id = entry?.id;
        const work = works.get(id);
        if (!work) {
          error(report, batch.name, lineNumber, id, 'UUID is not in this batch');
          return;
        }
        if (seen.has(id)) {
          report.duplicateWorks++;
          error(report, batch.name, lineNumber, id, `Duplicate result also in ${seen.get(id)}`);
          return;
        }
        const valid = validateEntry(
          entry,
          work,
          batch.name,
          lineNumber,
          report,
          vocabulary,
          sourceVocabulary.spoilerPatterns ?? [],
        );
        if (!valid) return;
        seen.set(id, batch.name);
        report.processedWorks++;
        report.statuses[entry.status]++;
        const finalMetadata = { ...work.metadata };
        for (const [field, value] of Object.entries(semanticPatch(work, entry))) {
          finalMetadata[field] = value;
          report.modifiedFields[work.kind][field]++;
        }
        addCoverage(report.coverageAfter, work.kind, finalMetadata);
        addCoverage(report.processedCoverage, work.kind, finalMetadata);
        report.sourceCount += entry.sources.length;
        report.independentSourceCount += entry.sources.filter(isIndependentSource).length;
        const reasons = [...(work.copyConflictReasons ?? [])];
        if (entry.status !== 'ok') reasons.push(entry.status);
        if (reasons.length) {
          review.push({
            id,
            kind: work.kind,
            title: work.title,
            batch: batch.name,
            reasons,
            note: entry.note ?? null,
            sources: entry.sources,
          });
        }
      });
    }

    for (const id of order) {
      if (seen.has(id)) continue;
      const work = works.get(id);
      report.missingWorks++;
      addCoverage(report.coverageAfter, work.kind, work.metadata);
      if ((work.copyConflictReasons ?? []).length) {
        review.push({
          id,
          kind: work.kind,
          title: work.title,
          batch: batch.name,
          reasons: work.copyConflictReasons,
          note: 'Missing result; copy conflict requires review',
          sources: [],
        });
      }
      if (!allowPartial) error(report, batch.name, null, id, 'Missing result');
    }
  }

  report.complete = report.processedWorks === manifest.uniqueWorks && report.missingWorks === 0;
  report.reviewCount = review.length;
  report.ok =
    report.errorCount === 0 && report.duplicateWorks === 0 && (allowPartial || report.complete);
  const reviewPath = resolve(workDir, 'reports/review.jsonl');
  await writeFile(
    reviewPath,
    review.map((item) => JSON.stringify(item)).join('\n') + (review.length ? '\n' : ''),
  );
  report.reviewPath = reviewPath;
  if (options.reportPath) await writeJson(resolve(options.reportPath), report);
  return report;
}

async function main() {
  const argv = process.argv.slice(2);
  const workDir = resolve(argValue(argv, '--work-dir', DEFAULT_WORK_DIR));
  const reportPath = resolve(
    argValue(
      argv,
      '--report',
      resolve(workDir, `reports/validation-${new Date().toISOString().replaceAll(':', '-')}.json`),
    ),
  );
  const report = await validateSemanticResults({
    workDir,
    allowPartial: argv.includes('--allow-partial'),
    reportPath,
  });
  console.log(
    JSON.stringify(
      {
        ok: report.ok,
        complete: report.complete,
        allowPartial: report.allowPartial,
        processedWorks: report.processedWorks,
        missingWorks: report.missingWorks,
        duplicateWorks: report.duplicateWorks,
        errorCount: report.errorCount,
        warningCount: report.warningCount,
        reviewCount: report.reviewCount,
        statuses: report.statuses,
        sourceCount: report.sourceCount,
        independentSourceCount: report.independentSourceCount,
        reportPath,
        reviewPath: report.reviewPath,
        errors: report.errors.slice(0, 20),
      },
      null,
      2,
    ),
  );
  if (!report.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
