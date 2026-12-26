import fs from 'node:fs';

// Pré-validation locale pour le lot movie-0023 (vocab v14 + UUID + diff vs seed).
// Usage: node precheck-movie-0023.mjs <tmp-file.json>
const LOT = 'movie-0023';
const ROOT = '/home/paulv/src/Trackt/apps/catalog/seed/enrichment/semantic';
const file = process.argv[2];
if (!file) {
  console.error('usage: node precheck-movie-0023.mjs <file>');
  process.exit(1);
}

const vocab = JSON.parse(fs.readFileSync(`${ROOT}/vocabulary.json`, 'utf8'));
const entry = JSON.parse(fs.readFileSync(file, 'utf8'));
const errors = [];

const worksText = fs.readFileSync(`${ROOT}/batches/${LOT}.works.jsonl`, 'utf8');
let work = null;
for (const line of worksText.split('\n')) {
  if (!line.trim()) continue;
  const w = JSON.parse(line);
  if (w.id === entry.id) {
    work = w;
    break;
  }
}
if (!work) errors.push('UUID absent du batch');

const allowedRoot = ['id', 'status', 'metadata', 'sources', 'note'];
for (const k of Object.keys(entry))
  if (!allowedRoot.includes(k)) errors.push(`champ racine invalide: ${k}`);
if (!['ok', 'review', 'blocked'].includes(entry.status))
  errors.push(`statut invalide: ${entry.status}`);
if ((entry.status === 'review' || entry.status === 'blocked') && !entry.note)
  errors.push('note obligatoire');
if (!Array.isArray(entry.sources)) errors.push('sources obligatoire (tableau)');

const fields = ['tags', 'moods', 'settings', 'universeTypes', 'pacing'];
const meta = entry.metadata ?? {};
for (const [k, v] of Object.entries(meta)) {
  if (!fields.includes(k)) {
    errors.push(`champ metadata invalide: ${k}`);
    continue;
  }
  if (k === 'pacing') {
    if (!vocab.fields.pacing.includes(v)) errors.push(`pacing invalide: ${v}`);
  } else {
    if (!Array.isArray(v)) {
      errors.push(`${k} doit être un tableau`);
      continue;
    }
    const seen = new Set();
    for (const val of v) {
      if (!vocab.fields[k].includes(val)) errors.push(`valeur ${k} invalide: ${val}`);
      if (seen.has(val)) errors.push(`doublon ${k}: ${val}`);
      seen.add(val);
    }
  }
  // champ inchangé vs seed -> INVALID chez append-result
  if (
    work &&
    work.metadata &&
    JSON.stringify(work.metadata[k] ?? null) === JSON.stringify(v ?? null)
  ) {
    errors.push(`champ ${k} identique au seed (doit être omis)`);
  }
}
if (
  entry.status === 'ok' &&
  Object.keys(meta).length === 0 &&
  !entry.note &&
  (!entry.sources || entry.sources.length === 0)
) {
  errors.push('metadata vide sans note ni sources');
}

if (errors.length) {
  console.error('PRECHECK INVALID:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('PRECHECK OK');
