// Pré-validation locale pour le lot series-0027 (vocab v14 + UUID + diff seed).
// Usage: node precheck-series-0027.mjs <tmp-file.json>
import { readFileSync } from 'node:fs';

const LOT = 'series-0027';
const ROOT = '/home/paulv/src/Trackt/apps/catalog/seed/enrichment/semantic';
const file = process.argv[2];
if (!file) {
  console.error('usage: node precheck-series-0027.mjs <file>');
  process.exit(2);
}

const vocab = JSON.parse(readFileSync(`${ROOT}/vocabulary.json`, 'utf8')).fields;
const batch = readFileSync(`${ROOT}/batches/${LOT}.works.jsonl`, 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l));
const byId = new Map(batch.map((w) => [w.id, w]));

const result = JSON.parse(readFileSync(file, 'utf8'));
const errors = [];
const warns = [];

const work = byId.get(result.id);
if (!work) errors.push(`UUID ${result.id} absent du lot`);
else console.log(`titre batch: ${work.title} (${work.year})`);

if (!['ok', 'review', 'blocked'].includes(result.status))
  errors.push(`statut invalide: ${result.status}`);
if (result.status !== 'ok' && !result.note) errors.push('note obligatoire pour review/blocked');
if (result.status !== 'ok' && result.metadata && Object.keys(result.metadata).length)
  errors.push('metadata doit être vide pour review/blocked');

const rootKeys = Object.keys(result).filter(
  (k) => !['id', 'status', 'metadata', 'sources', 'note'].includes(k),
);
if (rootKeys.length) errors.push(`champs racine invalides: ${rootKeys}`);

if (!Array.isArray(result.sources)) errors.push('sources obligatoire (tableau, vide autorisé)');

const meta = result.metadata ?? {};
for (const k of Object.keys(meta)) {
  if (!['tags', 'moods', 'settings', 'universeTypes', 'pacing'].includes(k))
    errors.push(`champ metadata invalide: ${k}`);
}

for (const field of ['tags', 'moods', 'settings', 'universeTypes']) {
  const val = meta[field];
  if (val === undefined) continue;
  if (!Array.isArray(val)) {
    errors.push(`${field} doit être un tableau`);
    continue;
  }
  const seen = new Set();
  for (const v of val) {
    if (!vocab[field].includes(v)) errors.push(`${field}: valeur hors vocab v14: ${v}`);
    if (seen.has(v)) errors.push(`${field}: doublon: ${v}`);
    seen.add(v);
  }
}
if (meta.pacing !== undefined && !vocab.pacing.includes(meta.pacing))
  errors.push(`pacing hors vocab: ${meta.pacing}`);

// diff vs seed
if (work) {
  const seed = work.metadata ?? {};
  for (const field of ['tags', 'moods', 'settings', 'universeTypes', 'pacing']) {
    if (meta[field] === undefined) continue;
    const s = seed[field];
    const same = Array.isArray(meta[field])
      ? JSON.stringify(s ?? []) === JSON.stringify(meta[field])
      : s === meta[field];
    if (same) warns.push(`champ ${field} identique au seed (devrait être omis)`);
  }
  if (
    Object.keys(meta).length === 0 &&
    result.status === 'ok' &&
    !result.note &&
    (!result.sources || result.sources.length === 0)
  ) {
    warns.push('metadata {} sans note ni sources');
  }
  // doublon exact d'un genre plain dans tags
  const genres = (work.genres ?? []).map((g) => g.toLowerCase());
  for (const t of meta.tags ?? []) {
    if (genres.includes(t.toLowerCase())) warns.push(`tag ${t} duplique exactement un genre`);
  }
}

if (errors.length) {
  console.log('INVALID');
  errors.forEach((e) => console.log('  ERR ' + e));
  process.exit(1);
}
console.log('OK' + (warns.length ? ' (avertissements)' : ''));
warns.forEach((w) => console.log('  WARN ' + w));
