// Pré-validation locale au lot series-0044 (vocabulaire v14) avant append-result.mjs.
// Usage: node precheck-series-0044.mjs <tmp-file.json>
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const ROOT = '/home/paulv/src/Trackt/apps/catalog/seed/enrichment/semantic';
const BATCH = 'series-0044';
const TARGET_FIELDS = ['tags', 'moods', 'settings', 'universeTypes', 'pacing'];
const LIST_FIELDS = ['tags', 'moods', 'settings', 'universeTypes'];
const ROOT_FIELDS = new Set(['id', 'status', 'metadata', 'sources', 'note']);
const STATUSES = new Set(['ok', 'review', 'blocked']);

const file = process.argv[2];
if (!file) {
  console.error('usage: node precheck-series-0044.mjs <tmp-file>');
  process.exit(1);
}

const errors = [];
const vocab = JSON.parse(await readFile(resolve(ROOT, 'vocabulary.json'), 'utf8'));
const manifest = JSON.parse(await readFile(resolve(ROOT, 'manifest.json'), 'utf8'));
const sourceVocab = JSON.parse(await readFile(manifest.vocabulary.path, 'utf8'));
const spoilerPatterns = sourceVocab.spoilerPatterns ?? [];

let entry;
try {
  entry = JSON.parse(await readFile(file, 'utf8'));
} catch (e) {
  console.error('INVALID_JSON ' + e.message);
  process.exit(1);
}

for (const key of Object.keys(entry)) {
  if (!ROOT_FIELDS.has(key)) errors.push(`Unknown root field ${key}`);
}
if (typeof entry.id !== 'string') errors.push('id missing');
if (!STATUSES.has(entry.status)) errors.push('Invalid status');
if (entry.note !== undefined && (typeof entry.note !== 'string' || !entry.note.trim()))
  errors.push('note must be non-empty string');
if (['review', 'blocked'].includes(entry.status) && !entry.note?.trim())
  errors.push(`${entry.status} requires note`);

// UUID dans le batch + metadata seed pour diff
const worksText = await readFile(resolve(ROOT, 'batches', `${BATCH}.works.jsonl`), 'utf8');
let work = null;
for (const line of worksText.split('\n')) {
  if (!line.trim()) continue;
  const w = JSON.parse(line);
  if (w.id === entry.id) {
    work = w;
    break;
  }
}
if (!work) errors.push('ID_NOT_IN_BATCH');

if (!entry.metadata || typeof entry.metadata !== 'object' || Array.isArray(entry.metadata)) {
  errors.push('metadata must be object');
} else {
  for (const key of Object.keys(entry.metadata)) {
    if (!TARGET_FIELDS.includes(key)) errors.push(`Metadata field ${key} not allowed`);
  }
  for (const field of TARGET_FIELDS) {
    if (!(field in entry.metadata)) continue;
    const value = entry.metadata[field];
    const allowed = vocab.fields[field] ?? [];
    if (LIST_FIELDS.includes(field)) {
      if (!Array.isArray(value)) {
        errors.push(`${field} must be list`);
        continue;
      }
      if (new Set(value).size !== value.length) errors.push(`${field} duplicates`);
      for (const item of value) {
        if (typeof item !== 'string' || !allowed.includes(item))
          errors.push(`${field} non-canonical: ${JSON.stringify(item)}`);
      }
    } else if (typeof value !== 'string' || !allowed.includes(value)) {
      errors.push(`${field} non-canonical: ${JSON.stringify(value)}`);
    }
    if (work && isDeepStrictEqual(value ?? null, work.metadata?.[field] ?? null))
      errors.push(`${field} unchanged vs seed, must be omitted`);
  }
  if (entry.status !== 'ok' && Object.keys(entry.metadata).length)
    errors.push(`${entry.status} cannot contain metadata`);
}

if (!Array.isArray(entry.sources)) {
  errors.push('sources must be list');
} else {
  if (new Set(entry.sources).size !== entry.sources.length) errors.push('sources duplicates');
  for (const s of entry.sources) {
    if (typeof s !== 'string' || !/^https?:\/\//.test(s)) errors.push(`Invalid source URL ${s}`);
  }
  if (
    entry.metadata &&
    !Object.keys(entry.metadata).length &&
    !entry.sources.length &&
    !entry.note?.trim()
  )
    errors.push('No-change result needs sources or note');
}

const serialized = JSON.stringify(entry.metadata ?? {});
for (const pattern of spoilerPatterns) {
  if (new RegExp(pattern, 'i').test(serialized)) errors.push('Possible spoiler pattern');
}

if (errors.length) {
  for (const e of errors) console.error('PRECHECK_INVALID: ' + e);
  process.exit(1);
}
console.log('PRECHECK_OK ' + entry.id);
