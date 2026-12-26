// Pré-validation locale pour le lot movie-0021 (complément à append-result.mjs).
// Usage : node precheck-movie-0021.mjs <chemin-tmp-wsl>
import { readFileSync } from 'node:fs';

const ROOT = '/home/paulv/src/Trackt/apps/catalog/seed/enrichment/semantic';
const LOT = 'movie-0021';
const tmpPath = process.argv[2];
if (!tmpPath) {
  console.error('usage: node precheck-movie-0021.mjs <tmp.json>');
  process.exit(2);
}

const vocab = JSON.parse(readFileSync(`${ROOT}/vocabulary.json`, 'utf8')).fields;
const batch = readFileSync(`${ROOT}/batches/${LOT}.works.jsonl`, 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l));
const result = JSON.parse(readFileSync(tmpPath, 'utf8'));

const errors = [];
const work = batch.find((w) => w.id === result.id);
if (!work) errors.push(`UUID ${result.id} absent du lot`);

if (!['ok', 'review', 'blocked'].includes(result.status))
  errors.push(`statut invalide: ${result.status}`);
if (!Array.isArray(result.sources)) errors.push('sources absent ou non tableau');

const ALLOWED = ['tags', 'moods', 'settings', 'universeTypes', 'pacing'];
if (result.metadata && typeof result.metadata === 'object') {
  for (const [field, value] of Object.entries(result.metadata)) {
    if (!ALLOWED.includes(field)) {
      errors.push(`champ inconnu: ${field}`);
      continue;
    }
    if (field === 'pacing') {
      if (!vocab.pacing.includes(value)) errors.push(`pacing hors vocab: ${value}`);
    } else {
      if (!Array.isArray(value)) {
        errors.push(`${field} non tableau`);
        continue;
      }
      const seen = new Set();
      for (const v of value) {
        if (!vocab[field].includes(v)) errors.push(`${field} hors vocab v14: ${v}`);
        if (seen.has(v)) errors.push(`${field} doublon: ${v}`);
        seen.add(v);
      }
    }
    if (work) {
      const seedVal = work.metadata?.[field];
      if (JSON.stringify(seedVal ?? null) === JSON.stringify(value)) {
        errors.push(`champ ${field} identique au seed → doit être omis`);
      }
    }
  }
} else errors.push('metadata absent ou invalide');

if (result.status !== 'ok' && !result.note) errors.push('note obligatoire pour review/blocked');

if (errors.length) {
  console.log('PRECheck FAIL:\n' + errors.map((e) => ' - ' + e).join('\n'));
  process.exit(1);
}
console.log(`PREcheck OK: ${result.id} (${work ? work.title : '?'})`);
