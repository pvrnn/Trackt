import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DEFAULT_WORK_DIR, readJson } from './common.mjs';
import { checkEntry } from './validate.mjs';

// Précheck personnel du lot movie-0027 : valide une ligne de résultat tmp
// (UUID dans le batch, vocabulaire v14, diff vs seed, spoilers) avant append.
// Usage: node precheck-movie-0027.mjs <chemin-wsl-du-fichier-tmp>
const file = process.argv[2];
const batch = 'movie-0027';
if (!file) {
  console.error('usage: node precheck-movie-0027.mjs <tmp-file>');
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
const manifest = await readJson(resolve(root, 'manifest.json'));
const vocabulary = await readJson(resolve(root, 'vocabulary.json'));
const sourceVocabulary = await readJson(manifest.vocabulary.path);
const { errors, warnings } = checkEntry(
  entry,
  work,
  vocabulary,
  sourceVocabulary.spoilerPatterns ?? [],
);
for (const w of warnings) console.log(`WARNING: ${w}`);
if (errors.length) {
  for (const e of errors) console.error(`INVALID: ${e}`);
  process.exit(1);
}
console.log('PRECHECK_OK');
