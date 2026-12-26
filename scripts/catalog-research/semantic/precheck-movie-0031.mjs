// Pré-validation personnelle du lot movie-0031 (autorisée par WORKER_RULES.md) :
// vérifie l'UUID dans batches/movie-0031.works.jsonl et les valeurs canoniques v14
// avant chaque append-result. Ne génère aucune annotation sémantique.
import { readFile } from 'node:fs/promises';

const ROOT = '/home/paulv/src/Trackt/apps/catalog/seed/enrichment/semantic';
const BATCH = 'movie-0031';
const TARGET = ['tags', 'moods', 'settings', 'universeTypes', 'pacing'];

const file = process.argv[2];
if (!file) {
  console.error('usage: node precheck-movie-0031.mjs <tmp-json>');
  process.exit(1);
}

const vocab = JSON.parse(await readFile(`${ROOT}/vocabulary.json`, 'utf8')).fields;
const entry = JSON.parse(await readFile(file, 'utf8'));
const works = (await readFile(`${ROOT}/batches/${BATCH}.works.jsonl`, 'utf8'))
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));
const work = works.find((w) => w.id === entry.id);

const errs = [];
if (!work) errs.push('UUID absent du batch');
for (const [k, v] of Object.entries(entry.metadata ?? {})) {
  if (!TARGET.includes(k)) {
    errs.push(`champ interdit ${k}`);
    continue;
  }
  const arr = Array.isArray(v) ? v : [v];
  if (Array.isArray(v) && new Set(v).size !== v.length) errs.push(`${k}: doublons`);
  for (const x of arr) {
    if (!vocab[k].includes(x)) errs.push(`${k}: valeur non canonique ${JSON.stringify(x)}`);
  }
  if (work && JSON.stringify(v) === JSON.stringify(work.metadata?.[k])) {
    errs.push(`${k}: inchangé vs seed (doit être omis)`);
  }
}
if (!Array.isArray(entry.sources)) errs.push('sources absent ou non-liste');

if (errs.length) {
  console.error(`PRECHECK FAIL ${entry.id}: ${errs.join(' | ')}`);
  process.exit(1);
}
console.log(`PRECHECK OK ${entry.id}`);
