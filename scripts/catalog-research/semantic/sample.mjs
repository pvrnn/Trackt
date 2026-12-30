import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  DEFAULT_WORK_DIR,
  argValue,
  readJson,
  readCopyResolutions,
  resolveBatchCopies,
  semanticResultsFingerprint,
  writeJson,
} from './common.mjs';

const digest = (value) => createHash('sha256').update(value).digest('hex');

export async function sampleSemanticResults(options = {}) {
  const root = resolve(options.workDir ?? DEFAULT_WORK_DIR);
  const perBatch = options.perBatch ?? 3;
  const seed = options.seed ?? 42;
  const manifest = await readJson(resolve(root, 'manifest.json'));
  const resolutions = await readCopyResolutions(root, manifest);
  const beforeFingerprint = await semanticResultsFingerprint(root, manifest);
  const samples = [];
  const batches = [];
  for (const batch of manifest.batches) {
    let resultText;
    try {
      resultText = await readFile(resolve(root, batch.resultPath), 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    const works = new Map();
    const workText = await readFile(resolve(root, batch.worksPath), 'utf8');
    for (const line of workText.split('\n')) {
      if (!line.trim()) continue;
      const work = JSON.parse(line);
      works.set(work.id, resolveBatchCopies(work, resolutions));
    }
    const entries = resultText
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line))
      .filter((entry) => works.has(entry.id));
    if (!entries.length) continue;
    const ranked = entries.sort((left, right) =>
      digest(`${seed}:${batch.name}:${left.id}`).localeCompare(
        digest(`${seed}:${batch.name}:${right.id}`),
      ),
    );
    const selected = [];
    const modified = ranked.find((entry) => Object.keys(entry.metadata ?? {}).length);
    if (modified) selected.push(modified);
    for (const entry of ranked) {
      if (selected.length >= perBatch) break;
      if (!selected.includes(entry)) selected.push(entry);
    }
    for (const entry of selected) {
      samples.push({ batch: batch.name, kind: batch.kind, work: works.get(entry.id), entry });
    }
    batches.push({ name: batch.name, kind: batch.kind, count: selected.length });
  }
  const afterFingerprint = await semanticResultsFingerprint(root, manifest);
  if (beforeFingerprint !== afterFingerprint) {
    throw new Error('Result files changed while samples were being selected');
  }
  const outputPath = resolve(options.outputPath ?? resolve(root, 'reports/qa-samples.jsonl'));
  const manifestPath = resolve(
    options.manifestPath ?? resolve(root, 'reports/qa-samples-manifest.json'),
  );
  await writeFile(
    outputPath,
    samples.map((sample) => JSON.stringify(sample)).join('\n') + (samples.length ? '\n' : ''),
  );
  const sampleManifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    workDir: root,
    perBatch,
    seed,
    resultsSha256: afterFingerprint,
    sampleCount: samples.length,
    batches,
    outputPath,
  };
  await writeJson(manifestPath, sampleManifest);
  return sampleManifest;
}

async function main() {
  const argv = process.argv.slice(2);
  const root = resolve(argValue(argv, '--work-dir', DEFAULT_WORK_DIR));
  const result = await sampleSemanticResults({
    workDir: root,
    perBatch: Number(argValue(argv, '--per-batch', 3)),
    seed: Number(argValue(argv, '--seed', 42)),
    outputPath: argValue(argv, '--output', resolve(root, 'reports/qa-samples.jsonl')),
    manifestPath: argValue(argv, '--manifest', resolve(root, 'reports/qa-samples-manifest.json')),
  });
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
