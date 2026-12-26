import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DEFAULT_WORK_DIR, readJson } from './common.mjs';
import { checkEntry } from './validate.mjs';

// Usage: node fix-result.mjs <batch> <uuid> --file <path> [--reason "<texte>"]
//        node fix-result.mjs <batch> <uuid> '<json>' [--reason "<texte>"]
// Remplace la ligne existante de <uuid> dans results/<batch>.jsonl par la nouvelle entrée.
// La nouvelle entrée passe les mêmes contrôles qu'append-result.mjs (checkEntry) : chaque
// champ présent doit différer des métadonnées ORIGINALES de l'œuvre (un champ revenu à
// l'identique doit être omis — il redeviendra « pas de changement » à la fusion).
// L'ancienne ligne est archivée dans corrections/<batch>.jsonl (horodatage + raison + ancien
// et nouveau contenu). Écriture atomique (fichier temporaire + rename).
const argv = process.argv.slice(2);
const [batch, id, ...rest] = argv;
const fileFlag = rest.indexOf('--file');
const reasonFlag = rest.indexOf('--reason');
const reason = reasonFlag >= 0 ? rest[reasonFlag + 1] : '';
if (!batch || !id || (fileFlag === -1 && !rest[0]) || (fileFlag !== -1 && !rest[fileFlag + 1])) {
  console.error(
    'usage: node fix-result.mjs <batch> <uuid> --file <path> [--reason "..."] | <json>',
  );
  process.exit(1);
}
const root = DEFAULT_WORK_DIR;
const worksPath = resolve(root, 'batches', `${batch}.works.jsonl`);
const resultPath = resolve(root, 'results', `${batch}.jsonl`);

let raw;
try {
  raw = fileFlag >= 0 ? await readFile(rest[fileFlag + 1], 'utf8') : rest[0];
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
if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
  console.error('NOT_OBJECT');
  process.exit(1);
}
if (entry.id !== id) {
  console.error(`ID_MISMATCH: entry.id=${entry.id} != ${id}`);
  process.exit(1);
}

const worksText = await readFile(worksPath, 'utf8');
let work = null;
for (const line of worksText.split('\n')) {
  if (!line.trim()) continue;
  const w = JSON.parse(line);
  if (w.id === id) {
    work = w;
    break;
  }
}
if (!work) {
  console.error('ID_NOT_IN_BATCH');
  process.exit(1);
}

let resultText;
try {
  resultText = await readFile(resultPath, 'utf8');
} catch {
  console.error('NO_RESULTS_FILE');
  process.exit(1);
}
const lines = resultText.split('\n');
const matches = [];
for (let i = 0; i < lines.length; i++) {
  if (!lines[i].trim()) continue;
  try {
    if (JSON.parse(lines[i]).id === id) matches.push(i);
  } catch {}
}
if (matches.length === 0) {
  console.error('NOT_FOUND: aucune ligne existante pour cet UUID — utilise append-result.mjs');
  process.exit(1);
}
if (matches.length > 1) {
  console.error(
    `DUPLICATE_LINES: ${matches.length} lignes pour cet UUID — intervention orchestrateur requise`,
  );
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
for (const warning of warnings) console.log(`WARNING: ${warning}`);
if (errors.length) {
  for (const message of errors) console.error(`INVALID: ${message}`);
  process.exit(1);
}

const oldLine = lines[matches[0]];
let oldEntry = null;
try {
  oldEntry = JSON.parse(oldLine);
} catch {}

const correctionsDir = resolve(root, 'corrections');
await mkdir(correctionsDir, { recursive: true });
await appendFile(
  resolve(correctionsDir, `${batch}.jsonl`),
  `${JSON.stringify({ at: new Date().toISOString(), id, reason, old: oldEntry, new: entry })}\n`,
);

lines[matches[0]] = JSON.stringify(entry);
const temporary = `${resultPath}.fix-${process.pid}.tmp`;
await writeFile(temporary, lines.join('\n'));
await rename(temporary, resultPath);
console.log(`FIXED ${id} (archive: corrections/${batch}.jsonl)`);
