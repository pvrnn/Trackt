// Pre-validation for movie-0040 results against vocabulary v14 and batch membership.
// Usage: node precheck-movie-0040.mjs <result.json>
import { readFileSync } from 'node:fs';

const LOT = 'movie-0040';
const ROOT = '/home/paulv/src/Trackt/apps/catalog/seed/enrichment/semantic';
const vocab = JSON.parse(readFileSync(`${ROOT}/vocabulary.json`, 'utf8'));
const batchIds = new Set(
  readFileSync(`${ROOT}/batches/${LOT}.works.jsonl`, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l).id),
);

const file = process.argv[2];
const r = JSON.parse(readFileSync(file, 'utf8'));
const errors = [];

const rootKeys = Object.keys(r).sort().join(',');
if (rootKeys !== 'id,metadata,sources,status' && rootKeys !== 'id,metadata,note,sources,status') {
  errors.push(`root keys invalid: ${rootKeys}`);
}
if (!batchIds.has(r.id)) errors.push('UUID not in batch');
if (!['ok', 'review', 'blocked'].includes(r.status)) errors.push('bad status');
if (!Array.isArray(r.sources)) errors.push('sources must be array');
if ((r.status === 'review' || r.status === 'blocked') && !r.note) errors.push('note required');
if (r.status !== 'ok' && Object.keys(r.metadata ?? {}).length > 0)
  errors.push('metadata must be empty for review/blocked');

const targetFields = ['tags', 'moods', 'settings', 'universeTypes', 'pacing'];
for (const [k, val] of Object.entries(r.metadata ?? {})) {
  if (!targetFields.includes(k)) {
    errors.push(`non-target field: ${k}`);
    continue;
  }
  if (k === 'pacing') {
    if (!vocab.fields.pacing.includes(val)) errors.push(`pacing invalid: ${val}`);
    continue;
  }
  if (!Array.isArray(val)) {
    errors.push(`${k} not array`);
    continue;
  }
  if (new Set(val).size !== val.length) errors.push(`${k} has duplicates`);
  for (const v of val) {
    if (!vocab.fields[k].includes(v)) errors.push(`${k} invalid value: ${v}`);
  }
}
for (const s of r.sources ?? []) {
  try {
    new URL(s);
  } catch {
    errors.push(`bad URL: ${s}`);
  }
}

if (errors.length) {
  console.log('INVALID');
  for (const e of errors) console.log(' - ' + e);
  process.exit(1);
}
console.log('OK');
