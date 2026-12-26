#!/usr/bin/env node
// Pre-validation for movie-0035: check vocab v14 values + UUID in batch + diff vs seed
import { readFileSync } from 'node:fs';

const D = '/home/paulv/src/Trackt/apps/catalog/seed/enrichment/semantic';
const lot = 'movie-0035';

const vocab = JSON.parse(readFileSync(`${D}/vocabulary.json`, 'utf8'));
const fields = vocab.fields;

const batchMap = new Map();
for (const line of readFileSync(`${D}/batches/${lot}.works.jsonl`, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  const w = JSON.parse(line);
  batchMap.set(w.id, w);
}

const resultFile = process.argv[2];
if (!resultFile) {
  console.error('usage: precheck.mjs <result-file.json>');
  process.exit(1);
}

const result = JSON.parse(readFileSync(resultFile, 'utf8'));
const errors = [];
const warnings = [];

// 1. UUID in batch
const work = batchMap.get(result.id);
if (!work) {
  errors.push(`UUID ${result.id} not found in batch`);
}

// 2. Root fields
const allowedRoot = ['id', 'status', 'metadata', 'sources', 'note'];
for (const k of Object.keys(result)) {
  if (!allowedRoot.includes(k)) errors.push(`unexpected root field: ${k}`);
}

// 3. Status
if (!['ok', 'review', 'blocked'].includes(result.status))
  errors.push(`invalid status: ${result.status}`);
if (result.status === 'review' || result.status === 'blocked') {
  if (!result.note) errors.push('note required for review/blocked');
  if (result.metadata && Object.keys(result.metadata).length > 0)
    errors.push('metadata must be empty for review/blocked');
}

// 4. Metadata fields
const allowedFields = ['tags', 'moods', 'settings', 'universeTypes', 'pacing'];
if (result.metadata) {
  for (const [field, value] of Object.entries(result.metadata)) {
    if (!allowedFields.includes(field)) {
      errors.push(`unexpected metadata field: ${field}`);
      continue;
    }
    if (field === 'pacing') {
      if (!fields.pacing.includes(value)) errors.push(`pacing value not in vocab: ${value}`);
    } else {
      if (!Array.isArray(value)) {
        errors.push(`${field} must be an array`);
        continue;
      }
      const seen = new Set();
      for (const v of value) {
        if (!fields[field].includes(v)) errors.push(`${field} value not in vocab v14: "${v}"`);
        if (seen.has(v)) errors.push(`${field} duplicate value: "${v}"`);
        seen.add(v);
      }
    }
    // Check diff vs seed
    if (work && work.metadata) {
      const seedVal = work.metadata[field];
      if (JSON.stringify(seedVal) === JSON.stringify(value)) {
        errors.push(`${field} unchanged from seed (must be omitted)`);
      }
    }
  }
}

// 5. Sources
if (!Array.isArray(result.sources)) errors.push('sources must be an array');
else {
  for (const s of result.sources) {
    if (typeof s !== 'string' || !s.startsWith('http')) errors.push(`invalid source URL: ${s}`);
  }
}

// 6. metadata:{} requires note or sources
if (result.status === 'ok' && result.metadata && Object.keys(result.metadata).length === 0) {
  if (!result.note && (!result.sources || result.sources.length === 0)) {
    errors.push('empty metadata requires a note or sources');
  }
}

if (errors.length > 0) {
  console.log('INVALID');
  for (const e of errors) console.log(`  ERROR: ${e}`);
  process.exit(1);
}
if (warnings.length > 0) {
  for (const w of warnings) console.log(`  WARN: ${w}`);
}
console.log('OK');
