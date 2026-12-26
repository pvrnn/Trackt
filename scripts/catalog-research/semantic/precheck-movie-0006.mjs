// Pré-validation lot movie-0006 : valeurs contre vocabulary.json v14 + UUID dans le batch.
// Usage : node precheck-movie-0006.mjs <fichier-json-resultat>
import { readFileSync } from 'node:fs';

const ROOT = '/home/paulv/src/Trackt/apps/catalog/seed/enrichment/semantic';
const vocab = JSON.parse(readFileSync(`${ROOT}/vocabulary.json`, 'utf8')).fields;
const batchIds = new Set(
  readFileSync(`${ROOT}/batches/movie-0006.works.jsonl`, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l).id),
);

const result = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const errors = [];

if (!batchIds.has(result.id)) errors.push(`UUID absent du lot: ${result.id}`);

const meta = result.metadata ?? {};
for (const field of ['tags', 'moods', 'settings', 'universeTypes']) {
  const arr = meta[field];
  if (arr === undefined) continue;
  if (!Array.isArray(arr)) {
    errors.push(`${field}: pas un tableau`);
    continue;
  }
  if (new Set(arr).size !== arr.length) errors.push(`${field}: doublons`);
  for (const v of arr) if (!vocab[field].includes(v)) errors.push(`${field}: "${v}" absent de v14`);
}
if (meta.pacing !== undefined && !vocab.pacing.includes(meta.pacing))
  errors.push(`pacing: "${meta.pacing}" absent de v14`);
for (const k of Object.keys(meta)) {
  if (!['tags', 'moods', 'settings', 'universeTypes', 'pacing'].includes(k))
    errors.push(`champ inattendu: ${k}`);
}

if (errors.length) {
  console.log('INVALID:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('OK');
