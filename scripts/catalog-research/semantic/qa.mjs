import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  DEFAULT_WORK_DIR,
  argValue,
  readJson,
  semanticResultsFingerprint,
  writeJson,
} from './common.mjs';

const QA_STATUSES = new Set(['approved', 'rejected', 'review']);

export async function aggregateQa(options = {}) {
  const root = resolve(options.workDir ?? DEFAULT_WORK_DIR);
  const allowPartial = options.allowPartial ?? false;
  const catalog = await readJson(resolve(root, 'manifest.json'));
  const sampleManifest = await readJson(
    resolve(options.samplesManifest ?? resolve(root, 'reports/qa-samples-manifest.json')),
  );
  const resultsSha256 = await semanticResultsFingerprint(root, catalog);
  const report = {
    version: 1,
    generatedAt: new Date().toISOString(),
    workDir: root,
    allowPartial,
    ok: false,
    complete: false,
    resultsSha256,
    expectedResultsSha256: sampleManifest.resultsSha256,
    sampleCount: sampleManifest.sampleCount,
    approvedCount: 0,
    reviewCount: 0,
    missingCount: 0,
    errorCount: 0,
    errors: [],
    reviews: [],
    reviewedBatches: [],
    pendingBatches: [],
  };
  const error = (message) => {
    report.errorCount++;
    if (report.errors.length < 1000) report.errors.push(message);
  };
  if (resultsSha256 !== sampleManifest.resultsSha256) {
    error('Result files differ from the sampled fingerprint');
  }
  const samples = new Map();
  const sampleText = await readFile(sampleManifest.outputPath, 'utf8');
  for (const line of sampleText.split('\n')) {
    if (!line.trim()) continue;
    const sample = JSON.parse(line);
    samples.set(`${sample.batch}\0${sample.entry.id}`, sample);
  }
  const answers = new Map();
  const qaDir = resolve(options.qaDir ?? resolve(root, 'qa'));
  let files = [];
  try {
    files = (await readdir(qaDir)).filter((name) => name.endsWith('.jsonl')).sort();
  } catch (error_) {
    if (error_.code !== 'ENOENT') throw error_;
  }
  for (const name of files) {
    const text = await readFile(resolve(qaDir, name), 'utf8');
    for (const [index, line] of text.split('\n').entries()) {
      if (!line.trim()) continue;
      let answer;
      try {
        answer = JSON.parse(line);
      } catch {
        error(`${name}:${index + 1}: invalid QA JSON`);
        continue;
      }
      const key = `${answer.batch}\0${answer.id}`;
      if (!samples.has(key)) {
        error(`${name}:${index + 1}: unknown sample ${key}`);
        continue;
      }
      if (answers.has(key)) {
        error(`${name}:${index + 1}: duplicate QA answer ${key}`);
        continue;
      }
      if (!QA_STATUSES.has(answer.status)) {
        error(`${name}:${index + 1}: invalid QA status`);
        continue;
      }
      answers.set(key, { ...answer, file: name });
    }
  }
  const byBatch = new Map();
  for (const [key, sample] of samples) {
    const answer = answers.get(key);
    const batch = sample.batch;
    if (!byBatch.has(batch)) byBatch.set(batch, { total: 0, approved: 0, pending: 0 });
    const aggregate = byBatch.get(batch);
    aggregate.total++;
    if (!answer) {
      report.missingCount++;
      aggregate.pending++;
      report.reviews.push({ batch, id: sample.entry.id, status: 'missing' });
      continue;
    }
    if (answer.status === 'approved') {
      report.approvedCount++;
      aggregate.approved++;
    } else {
      report.reviewCount++;
      aggregate.pending++;
      report.reviews.push({
        batch,
        id: sample.entry.id,
        status: answer.status,
        note: answer.note ?? null,
        file: answer.file,
      });
    }
  }
  for (const batch of catalog.batches) {
    const aggregate = byBatch.get(batch.name);
    if (aggregate && aggregate.pending === 0 && aggregate.approved === aggregate.total) {
      report.reviewedBatches.push(batch.name);
    } else {
      report.pendingBatches.push(batch.name);
    }
  }
  report.complete =
    report.errorCount === 0 &&
    report.missingCount === 0 &&
    report.reviewCount === 0 &&
    report.reviewedBatches.length === catalog.batches.length;
  report.ok =
    report.errorCount === 0 &&
    report.reviewCount === 0 &&
    (allowPartial || report.complete) &&
    (allowPartial || report.missingCount === 0);
  if (options.reportPath) await writeJson(resolve(options.reportPath), report);
  return report;
}

async function main() {
  const argv = process.argv.slice(2);
  const root = resolve(argValue(argv, '--work-dir', DEFAULT_WORK_DIR));
  const reportPath = resolve(argValue(argv, '--report', resolve(root, 'reports/qa-report.json')));
  const report = await aggregateQa({
    workDir: root,
    allowPartial: argv.includes('--allow-partial'),
    reportPath,
    qaDir: argValue(argv, '--qa-dir', resolve(root, 'qa')),
    samplesManifest: argValue(
      argv,
      '--samples-manifest',
      resolve(root, 'reports/qa-samples-manifest.json'),
    ),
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
