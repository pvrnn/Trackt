import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DEFAULT_WORK_DIR, readJson } from './common.mjs';

// Pre-validation locale au lot series-0017 : champs racine, vocabulaire v14,
// doublons dans les listes, UUID présent dans le batch, note requise.
// Usage: node precheck-series-0017.mjs <fichier-resultat.json>
const file = process.argv[2];
if (!file) {
  console.error('usage: node precheck-series-0017.mjs <file>');
  process.exit(1);
}
const root = DEFAULT_WORK_DIR;
const batch = 'series-0017';
const vocab = await readJson(resolve(root, 'vocabulary.json'));
const entry = JSON.parse(await readFile(file, 'utf8'));

const errors = [];
const rootKeys = Object.keys(entry).sort();
const allowedRoot = ['id', 'metadata', 'note', 'sources', 'status'];
for (const k of rootKeys) if (!allowedRoot.includes(k)) errors.push(`root field invalide: ${k}`);

if (typeof entry.id !== 'string') errors.push('id manquant');
if (!['ok', 'review', 'blocked'].includes(entry.status))
  errors.push(`statut invalide: ${entry.status}`);
if (!Array.isArray(entry.sources)) errors.push('sources manquant ou non tableau');

const worksText = await readFile(resolve(root, 'batches', `${batch}.works.jsonl`), 'utf8');
if (!worksText.includes(entry.id)) errors.push('UUID absent du batch');

const targetFields = ['tags', 'moods', 'settings', 'universeTypes', 'pacing'];
const metadata = entry.metadata ?? {};
for (const k of Object.keys(metadata)) {
  if (!targetFields.includes(k)) errors.push(`champ metadata invalide: ${k}`);
}
for (const field of ['tags', 'moods', 'settings', 'universeTypes']) {
  const list = metadata[field];
  if (list === undefined) continue;
  if (!Array.isArray(list)) {
    errors.push(`${field} non tableau`);
    continue;
  }
  const seen = new Set();
  for (const v of list) {
    if (!vocab.fields[field].includes(v)) errors.push(`${field}: valeur hors vocabulaire: ${v}`);
    if (seen.has(v)) errors.push(`${field}: doublon: ${v}`);
    seen.add(v);
  }
}
if (metadata.pacing !== undefined && !vocab.fields.pacing.includes(metadata.pacing)) {
  errors.push(`pacing hors vocabulaire: ${metadata.pacing}`);
}
if ((entry.status === 'review' || entry.status === 'blocked') && !entry.note) {
  errors.push('note obligatoire pour review/blocked');
}
if (
  entry.status === 'ok' &&
  Object.keys(metadata).length === 0 &&
  !entry.note &&
  (!entry.sources || entry.sources.length === 0)
) {
  errors.push('metadata vide sans note ni sources');
}

if (errors.length) {
  console.error('PRECHECK_FAIL\n' + errors.join('\n'));
  process.exit(1);
}
console.log('PRECHECK_OK');
