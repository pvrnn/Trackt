#!/usr/bin/env node
// Pré-validation locale du lot movie-0018 (vocabulaire v14) avant append-result.
// Usage : node precheck-movie-0018.mjs <tmp-file.json>
import { readFileSync } from 'node:fs';

const ROOT = '/home/paulv/src/Trackt/apps/catalog/seed/enrichment/semantic';
const LOT = 'movie-0018';
const file = process.argv[2];
if (!file) {
  console.error('usage: node precheck-movie-0018.mjs <file>');
  process.exit(2);
}

const result = JSON.parse(readFileSync(file, 'utf8'));
const vocab = JSON.parse(readFileSync(`${ROOT}/vocabulary.json`, 'utf8'));
const works = readFileSync(`${ROOT}/batches/${LOT}.works.jsonl`, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l));
const seed = works.find((w) => w.id === result.id);

const errors = [];
const allowedRoot = new Set(['id', 'status', 'metadata', 'sources', 'note']);
for (const k of Object.keys(result))
  if (!allowedRoot.has(k)) errors.push(`root field not allowed: ${k}`);
if (!seed) errors.push(`uuid not in batch: ${result.id}`);
if (!['ok', 'review', 'blocked'].includes(result.status))
  errors.push(`bad status: ${result.status}`);
if (result.status !== 'ok' && !result.note) errors.push('note required for review/blocked');
if (!Array.isArray(result.sources)) errors.push('sources must be an array (possibly empty)');

const meta = result.metadata ?? {};
const allowedMeta = new Set(['tags', 'moods', 'settings', 'universeTypes', 'pacing']);
for (const k of Object.keys(meta))
  if (!allowedMeta.has(k)) errors.push(`metadata field not allowed: ${k}`);

for (const field of ['tags', 'moods', 'settings', 'universeTypes']) {
  const v = meta[field];
  if (v === undefined) continue;
  if (!Array.isArray(v)) {
    errors.push(`${field} must be an array`);
    continue;
  }
  const seen = new Set();
  for (const val of v) {
    if (!vocab.fields[field].includes(val))
      errors.push(`${field}: invalid value ${JSON.stringify(val)}`);
    if (seen.has(val)) errors.push(`${field}: duplicate ${JSON.stringify(val)}`);
    seen.add(val);
  }
}
if (meta.pacing !== undefined && !vocab.fields.pacing.includes(meta.pacing)) {
  errors.push(`pacing: invalid value ${JSON.stringify(meta.pacing)}`);
}

if (seed) {
  const seedMeta = seed.metadata ?? {};
  for (const [k, v] of Object.entries(meta)) {
    if (JSON.stringify(seedMeta[k]) === JSON.stringify(v)) {
      errors.push(`field ${k} identical to seed: must be omitted`);
    } else if (seedMeta[k] === undefined && Array.isArray(v) && v.length === 0) {
      errors.push(`field ${k}: empty array on absent seed field is a no-op`);
    }
  }
}

if (errors.length) {
  console.error('PRECHECK FAIL:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('PRECHECK OK', result.id);
