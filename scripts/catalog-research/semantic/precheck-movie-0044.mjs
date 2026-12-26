import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// Pré-validation locale pour le lot movie-0044 (avant append-result.mjs).
// Usage: node precheck-movie-0044.mjs <tmp-file>
const root = '/home/paulv/src/Trackt/apps/catalog/seed/enrichment/semantic';
const file = process.argv[2];
if (!file) {
  console.error('usage: node precheck-movie-0044.mjs <tmp-file>');
  process.exit(1);
}

const vocab = JSON.parse(await readFile(resolve(root, 'vocabulary.json'), 'utf8')).fields;
const worksText = await readFile(resolve(root, 'batches', 'movie-0044.works.jsonl'), 'utf8');
const works = new Map();
for (const line of worksText.split('\n')) {
  if (!line.trim()) continue;
  const w = JSON.parse(line);
  works.set(w.id, w);
}

const entry = JSON.parse(await readFile(file, 'utf8'));
const errors = [];
const work = works.get(entry.id);
if (!work) errors.push('ID_NOT_IN_BATCH');
if (!['ok', 'review', 'blocked'].includes(entry.status)) errors.push('BAD_STATUS');
for (const k of Object.keys(entry)) {
  if (!['id', 'status', 'metadata', 'sources', 'note'].includes(k))
    errors.push('BAD_ROOT_KEY:' + k);
}
const meta = entry.metadata ?? {};
const FIELDS = ['tags', 'moods', 'settings', 'universeTypes', 'pacing'];
for (const k of Object.keys(meta)) {
  if (!FIELDS.includes(k)) errors.push('BAD_FIELD:' + k);
}
for (const f of ['tags', 'moods', 'settings', 'universeTypes']) {
  const v = meta[f];
  if (v === undefined) continue;
  if (!Array.isArray(v)) {
    errors.push('NOT_ARRAY:' + f);
    continue;
  }
  if (new Set(v).size !== v.length) errors.push('DUPES:' + f);
  for (const val of v) if (!vocab[f].includes(val)) errors.push('NOT_IN_VOCAB:' + f + '=' + val);
}
if (meta.pacing !== undefined && !vocab.pacing.includes(meta.pacing))
  errors.push('NOT_IN_VOCAB:pacing=' + meta.pacing);
if (!Array.isArray(entry.sources)) errors.push('SOURCES_NOT_ARRAY');
if ((entry.status === 'review' || entry.status === 'blocked') && !entry.note)
  errors.push('NOTE_REQUIRED');
if (
  entry.status === 'ok' &&
  Object.keys(meta).length === 0 &&
  !entry.note &&
  !(entry.sources || []).length
) {
  errors.push('EMPTY_NEEDS_NOTE_OR_SOURCES');
}
// Champ inclus mais identique au seed -> INVALID à l'append
if (work) {
  const seedMeta = work.metadata ?? {};
  for (const f of FIELDS) {
    if (meta[f] === undefined) continue;
    if (JSON.stringify(meta[f]) === JSON.stringify(seedMeta[f]))
      errors.push('UNCHANGED_FIELD:' + f);
  }
}

if (errors.length) {
  console.error('PRECHECK_FAIL ' + errors.join(' | '));
  process.exit(1);
}
console.log('PRECHECK_OK ' + entry.id);
