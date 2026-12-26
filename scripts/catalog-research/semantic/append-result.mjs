import { appendFile, readFile, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DEFAULT_WORK_DIR, readJson } from './common.mjs';
import { checkEntry } from './validate.mjs';

// Usage: node append-result.mjs <batch> '<json-line>'
//    or: node append-result.mjs <batch> --file <path-to-file-containing-the-json-line>
// Applique les mêmes contrôles que validate.mjs (checkEntry) puis ajoute la ligne à
// results/<batch>.jsonl. Avec --file, le fichier temporaire est supprimé après succès ;
// en cas d'erreur de validation il est conservé pour correction. Les doublons d'UUID
// sont ignorés (DUPLICATE_SKIPPED) pour permettre les reprises.
const argv = process.argv.slice(2);
const batch = argv[0];
const fileFlag = argv.indexOf('--file');
const inlineJson = fileFlag === -1 ? argv[1] : undefined;
const filePath = fileFlag === -1 ? undefined : argv[fileFlag + 1];
if (!batch || (fileFlag === -1 && !inlineJson) || (fileFlag !== -1 && !filePath)) {
  console.error('usage: node append-result.mjs <batch> <json-line> | --file <path>');
  process.exit(1);
}
const root = DEFAULT_WORK_DIR;
const worksPath = resolve(root, 'batches', `${batch}.works.jsonl`);
const resultPath = resolve(root, 'results', `${batch}.jsonl`);

let raw;
try {
  raw = filePath ? await readFile(filePath, 'utf8') : inlineJson;
} catch {
  console.error('FILE_NOT_READABLE');
  process.exit(1);
}

let entry;
try {
  entry = JSON.parse(raw);
} catch {
  console.error('INVALID_JSON');
  process.exit(1);
}
if (!entry || typeof entry !== 'object' || Array.isArray(entry) || typeof entry.id !== 'string') {
  console.error('NOT_OBJECT');
  process.exit(1);
}

const worksText = await readFile(worksPath, 'utf8');
const works = new Map();
for (const line of worksText.split('\n')) {
  if (!line.trim()) continue;
  const work = JSON.parse(line);
  works.set(work.id, work);
}
const work = works.get(entry.id);
if (!work) {
  console.error('ID_NOT_IN_BATCH');
  process.exit(1);
}

let existing = '';
try {
  existing = await readFile(resultPath, 'utf8');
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
  console.log('DUPLICATE_SKIPPED');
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

await appendFile(resultPath, `${JSON.stringify(entry)}\n`);
if (filePath) {
  try {
    await unlink(filePath);
  } catch {}
}
console.log(`APPENDED ${entry.id}`);
