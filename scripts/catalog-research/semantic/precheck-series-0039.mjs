import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Pre-validation for batch series-0039 tmp result files (vocab v14 + UUID + diff vs seed).
// Usage: node precheck-series-0039.mjs <tmp-file.json>
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const WORK_DIR = resolve(SCRIPT_DIR, '../../../apps/catalog/seed/enrichment/semantic');
const BATCH = 'series-0039';

const vocab = JSON.parse(readFileSync(resolve(WORK_DIR, 'vocabulary.json'), 'utf8'));
const sourceVocab = JSON.parse(
  readFileSync(resolve(SCRIPT_DIR, '../enrichment/vocabulary.json'), 'utf8'),
);
const works = new Map(
  readFileSync(resolve(WORK_DIR, 'batches', `${BATCH}.works.jsonl`), 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l))
    .map((w) => [w.id, w]),
);

const file = process.argv[2];
const result = JSON.parse(readFileSync(file, 'utf8'));
const errors = [];

const work = works.get(result.id);
if (!work) errors.push(`UUID not in batch: ${result.id}`);

const ROOT = new Set(['id', 'status', 'metadata', 'sources', 'note']);
for (const k of Object.keys(result)) if (!ROOT.has(k)) errors.push(`unknown root field ${k}`);
if (!['ok', 'review', 'blocked'].includes(result.status)) errors.push('bad status');
if (['review', 'blocked'].includes(result.status)) {
  if (!result.note?.trim()) errors.push('note required');
  if (Object.keys(result.metadata ?? {}).length) errors.push('metadata must be empty');
}
if (!Array.isArray(result.sources)) errors.push('sources must be a list');
else {
  if (new Set(result.sources).size !== result.sources.length) errors.push('sources duplicates');
  for (const s of result.sources) {
    try {
      const u = new URL(s);
      if (!['http:', 'https:'].includes(u.protocol)) errors.push(`bad url ${s}`);
    } catch {
      errors.push(`bad url ${s}`);
    }
  }
}

const TARGET = ['tags', 'moods', 'settings', 'universeTypes', 'pacing'];
const LIST = ['tags', 'moods', 'settings', 'universeTypes'];
const meta = result.metadata ?? {};
for (const k of Object.keys(meta)) if (!TARGET.includes(k)) errors.push(`bad metadata field ${k}`);

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
for (const field of TARGET) {
  if (!(field in meta)) continue;
  const value = meta[field];
  const allowed = vocab.fields[field] ?? [];
  const values = LIST.includes(field) ? value : [value];
  if (LIST.includes(field) && !Array.isArray(value)) {
    errors.push(`${field} not a list`);
    continue;
  }
  if (Array.isArray(value) && new Set(value).size !== value.length)
    errors.push(`${field} duplicates`);
  for (const v of values)
    if (!allowed.includes(v)) errors.push(`${field}: non-canonical ${JSON.stringify(v)}`);
  if (work && same(value, work.metadata?.[field]))
    errors.push(`${field} unchanged, must be omitted`);
}
if (!Object.keys(meta).length && !(result.sources ?? []).length && !result.note?.trim()) {
  errors.push('no-change result needs sources or note');
}
const serialized = JSON.stringify(meta);
for (const pattern of sourceVocab.spoilerPatterns ?? []) {
  if (new RegExp(pattern, 'i').test(serialized)) errors.push('possible spoiler pattern');
}

if (errors.length) {
  console.log('INVALID: ' + errors.join('; '));
  process.exit(1);
}
console.log('OK');
