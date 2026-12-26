import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DEFAULT_WORK_DIR, readJson } from './common.mjs';
import { checkEntry } from './validate.mjs';

// Pré-validation personnelle pour le lot movie-0011 (autorisée par WORKER_RULES.md).
// Usage: node precheck-movie-0011.mjs <chemin-wsl-du-fichier-tmp>
// Miroir de append-result.mjs : UUID dans le lot, pas de doublon, checkEntry complet.
const file = process.argv[2];
const batch = 'movie-0011';
if (!file) {
  console.error('usage: node precheck-movie-0011.mjs <file>');
  process.exit(1);
}
const root = DEFAULT_WORK_DIR;

let entry;
try {
  entry = JSON.parse(await readFile(file, 'utf8'));
} catch {
  console.error('INVALID_JSON');
  process.exit(1);
}

const worksText = await readFile(resolve(root, 'batches', `${batch}.works.jsonl`), 'utf8');
const work = worksText
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l))
  .find((w) => w.id === entry?.id);
if (!work) {
  console.error('ID_NOT_IN_BATCH');
  process.exit(1);
}

let existing = '';
try {
  existing = await readFile(resolve(root, 'results', `${batch}.jsonl`), 'utf8');
} catch {}
const already = existing
  .split('\n')
  .filter((l) => l.trim())
  .some((l) => {
    try {
      return JSON.parse(l).id === entry.id;
    } catch {
      return false;
    }
  });
if (already) {
  console.log('DUPLICATE_WOULD_SKIP');
  process.exit(0);
}

const manifest = await readJson(resolve(root, 'manifest.json'));
const vocabulary = await readJson(resolve(root, 'vocabulary.json'));
const sourceVocabulary = await readJson(manifest.vocabulary.path);
const { errors, warnings } = checkEntry(
  entry,
  work,
  vocabulary,
  sourceVocabulary.spoilerPatterns ?? [],
);
for (const warning of warnings) console.log(`WARNING: ${warning}`);
if (errors.length) {
  for (const message of errors) console.error(`INVALID: ${message}`);
  process.exit(1);
}
console.log(`PRECHECK_OK ${entry.id}`);
