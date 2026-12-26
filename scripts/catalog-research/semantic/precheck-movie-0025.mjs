// precheck-movie-0025.mjs — pré-validation locale (lot movie-0025) avant append-result
import { readFileSync } from 'node:fs';

const [, , lot, file] = process.argv;
if (!lot || !file) {
  console.error('usage: node precheck-movie-0025.mjs <LOT> <tmp-file>');
  process.exit(2);
}
const root = '/home/paulv/src/Trackt/apps/catalog/seed/enrichment/semantic';
const vocab = JSON.parse(readFileSync(`${root}/vocabulary.json`, 'utf8')).fields;
const batch = readFileSync(`${root}/batches/${lot}.works.jsonl`, 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l));
let res;
try {
  res = JSON.parse(readFileSync(file, 'utf8'));
} catch (e) {
  console.error('JSON invalide: ' + e.message);
  process.exit(1);
}
const work = batch.find((w) => w.id === res.id);
const errs = [];
if (!work) errs.push('UUID absent du lot');
const allowedRoot = ['id', 'status', 'metadata', 'sources', 'note'];
for (const k of Object.keys(res))
  if (!allowedRoot.includes(k)) errs.push(`champ racine invalide: ${k}`);
if (!['ok', 'review', 'blocked'].includes(res.status)) errs.push(`statut invalide: ${res.status}`);
if (res.status !== 'ok' && !res.note) errs.push('note obligatoire pour review/blocked');
if (!Array.isArray(res.sources)) errs.push('sources manquantes (tableau requis)');
const allowedMeta = ['tags', 'moods', 'settings', 'universeTypes', 'pacing'];
const meta = res.metadata ?? {};
for (const [k, v] of Object.entries(meta)) {
  if (!allowedMeta.includes(k)) {
    errs.push(`champ metadata invalide: ${k}`);
    continue;
  }
  if (k === 'pacing') {
    if (!vocab.pacing.includes(v)) errs.push(`pacing hors vocab: ${v}`);
  } else {
    if (!Array.isArray(v)) {
      errs.push(`${k}: pas un tableau`);
      continue;
    }
    if (new Set(v).size !== v.length) errs.push(`${k}: doublons dans la liste`);
    for (const val of v) if (!vocab[k].includes(val)) errs.push(`${k} hors vocab v14: ${val}`);
  }
  if (work) {
    const seedVal = work.metadata?.[k];
    const norm = (x) => JSON.stringify(x ?? (k === 'pacing' ? null : []));
    if (norm(seedVal) === norm(v)) errs.push(`${k}: identique au seed -> doit être omis`);
  }
}
if (
  res.status === 'ok' &&
  Object.keys(meta).length === 0 &&
  !res.note &&
  (!res.sources || res.sources.length === 0)
)
  errs.push('metadata vide sans note ni sources');
if (errs.length) {
  console.error('PRECHECK FAIL\n' + errs.join('\n'));
  process.exit(1);
}
console.log(`PRECHECK OK ${res.id}`);
