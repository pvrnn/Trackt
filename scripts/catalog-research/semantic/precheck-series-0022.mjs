// Pre-validation for lot series-0022 tmp result files (vocab v14 + batch UUID).
// Usage: node precheck-series-0022.mjs <tmpFile.json>
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../apps/catalog/seed/enrichment/semantic',
);
const LOT = 'series-0022';
const FIELDS = ['tags', 'moods', 'settings', 'universeTypes', 'pacing'];

const vocab = JSON.parse(readFileSync(join(ROOT, 'vocabulary.json'), 'utf8')).fields;
const batchIds = new Set(
  readFileSync(join(ROOT, 'batches', `${LOT}.works.jsonl`), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l).id),
);

const file = process.argv[2];
const r = JSON.parse(readFileSync(file, 'utf8'));
const errors = [];

if (!batchIds.has(r.id)) errors.push(`UUID not in batch: ${r.id}`);
for (const k of Object.keys(r)) {
  if (!['id', 'status', 'metadata', 'sources', 'note'].includes(k)) errors.push(`root key: ${k}`);
}
if (!['ok', 'review', 'blocked'].includes(r.status)) errors.push(`status: ${r.status}`);
if (r.status !== 'ok' && !r.note) errors.push('note required for review/blocked');
if (!Array.isArray(r.sources)) errors.push('sources must be an array');

const md = r.metadata ?? {};
for (const k of Object.keys(md)) {
  if (!FIELDS.includes(k)) {
    errors.push(`metadata key: ${k}`);
    continue;
  }
  const val = md[k];
  if (k === 'pacing') {
    if (!vocab.pacing.includes(val)) errors.push(`pacing value: ${val}`);
  } else {
    if (!Array.isArray(val)) {
      errors.push(`${k} not array`);
      continue;
    }
    if (new Set(val).size !== val.length) errors.push(`${k} has duplicates`);
    for (const v of val) if (!vocab[k].includes(v)) errors.push(`${k} value not in vocab: ${v}`);
  }
}

if (errors.length) {
  console.log('INVALID\n' + errors.join('\n'));
  process.exit(1);
}
console.log('OK');
