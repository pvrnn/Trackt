#!/usr/bin/env node
// Pré-validation locale pour le lot movie-0003 : vocab v14, UUID dans le batch,
// champs racine/metadonnees, doublons, champ inchange vs seed. Ne genere rien.
import { readFileSync } from 'node:fs';

const ROOT = '/home/paulv/src/Trackt/apps/catalog/seed/enrichment/semantic';
const lot = process.argv[2];
const tmpPath = process.argv[3];
if (!lot || !tmpPath) {
  console.error('usage: precheck-movie-0003.mjs <LOT> <tmp.json>');
  process.exit(2);
}

const vocab = JSON.parse(readFileSync(`${ROOT}/vocabulary.json`, 'utf8'));
const fields = vocab.fields;
const batchLines = readFileSync(`${ROOT}/batches/${lot}.works.jsonl`, 'utf8')
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));
const batchById = new Map(batchLines.map((w) => [w.id, w]));

let data;
try {
  data = JSON.parse(readFileSync(tmpPath, 'utf8'));
} catch (e) {
  console.error('INVALID: tmp JSON illisible: ' + e.message);
  process.exit(1);
}

const errors = [];
const rootKeys = new Set(['id', 'status', 'metadata', 'sources', 'note']);
for (const k of Object.keys(data)) if (!rootKeys.has(k)) errors.push(`cle racine inattendue: ${k}`);
const seed = batchById.get(data.id);
if (!seed) errors.push(`UUID absent du lot: ${data.id}`);
if (!['ok', 'review', 'blocked'].includes(data.status))
  errors.push(`statut invalide: ${data.status}`);
if (!Array.isArray(data.sources)) errors.push('sources doit etre un tableau');
if (data.status === 'review' || data.status === 'blocked') {
  if (!data.note) errors.push('note obligatoire pour review/blocked');
  if (data.metadata && Object.keys(data.metadata).length)
    errors.push('metadata doit etre vide pour review/blocked');
}
const meta = data.metadata ?? {};
const seedMeta = (seed && seed.metadata) || {};
const targetFields = ['tags', 'moods', 'settings', 'universeTypes', 'pacing'];
for (const k of Object.keys(meta)) {
  if (!targetFields.includes(k)) {
    errors.push(`champ metadata inattendu: ${k}`);
    continue;
  }
  if (k === 'pacing') {
    if (!fields.pacing.includes(meta[k])) errors.push(`pacing hors vocab: ${meta[k]}`);
  } else {
    if (!Array.isArray(meta[k])) {
      errors.push(`${k} doit etre un tableau`);
      continue;
    }
    const seen = new Set();
    for (const v of meta[k]) {
      if (!fields[k].includes(v)) errors.push(`${k} hors vocab v14: ${v}`);
      if (seen.has(v)) errors.push(`${k} doublon: ${v}`);
      seen.add(v);
    }
  }
  if (seed && JSON.stringify(seedMeta[k] ?? null) === JSON.stringify(meta[k])) {
    errors.push(`champ inchange vs seed (doit etre omis): ${k}`);
  }
}
if (errors.length) {
  console.error('INVALID:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('PRECHECK OK: ' + data.id);
