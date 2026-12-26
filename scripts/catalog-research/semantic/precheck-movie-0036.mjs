// Precheck personnel pour le lot movie-0036 (autorisé par WORKER_RULES.md).
// Vérifie vocab v14, UUID dans le lot, champs racine, doublons, diff vs seed.
// Usage : node precheck-movie-0036.mjs <fichier-tmp.json>
import { readFileSync } from 'node:fs';

const ROOT = '/home/paulv/src/Trackt/apps/catalog/seed/enrichment/semantic';
const LOT = 'movie-0036';
const FIELDS = ['tags', 'moods', 'settings', 'universeTypes', 'pacing'];

const file = process.argv[2];
if (!file) {
  console.error('usage: node precheck-movie-0036.mjs <tmp.json>');
  process.exit(2);
}

const vocab = JSON.parse(readFileSync(`${ROOT}/vocabulary.json`, 'utf8'));
if (vocab.version !== 14) {
  console.error(`INVALID: vocabulary version ${vocab.version} != 14`);
  process.exit(1);
}

const works = new Map();
for (const line of readFileSync(`${ROOT}/batches/${LOT}.works.jsonl`, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  const w = JSON.parse(line);
  works.set(w.id, w);
}

let result;
try {
  result = JSON.parse(readFileSync(file, 'utf8'));
} catch (e) {
  console.error(`INVALID: JSON parse error: ${e.message}`);
  process.exit(1);
}

const errors = [];
const rootKeys = Object.keys(result);
for (const k of rootKeys) {
  if (!['id', 'status', 'metadata', 'sources', 'note'].includes(k))
    errors.push(`root key not allowed: ${k}`);
}
if (typeof result.id !== 'string' || !works.has(result.id))
  errors.push(`UUID not in batch ${LOT}: ${result.id}`);
if (!['ok', 'review', 'blocked'].includes(result.status))
  errors.push(`bad status: ${result.status}`);
if (!Array.isArray(result.sources)) errors.push('sources must be an array');
else
  for (const s of result.sources) {
    if (typeof s !== 'string' || !/^https?:\/\//.test(s)) errors.push(`bad source URL: ${s}`);
  }

const meta = result.metadata ?? {};
for (const k of Object.keys(meta)) {
  if (!FIELDS.includes(k)) errors.push(`metadata field not allowed: ${k}`);
}
if (result.status === 'review' || result.status === 'blocked') {
  if (Object.keys(meta).length !== 0) errors.push('review/blocked requires empty metadata');
  if (!result.note) errors.push('review/blocked requires a note');
}

const work = works.get(result.id);
for (const [field, value] of Object.entries(meta)) {
  const allowed = vocab.fields[field];
  if (!allowed) continue;
  if (field === 'pacing') {
    if (!allowed.includes(value)) errors.push(`pacing not in vocab: ${value}`);
  } else {
    if (!Array.isArray(value)) {
      errors.push(`${field} must be an array`);
      continue;
    }
    const seen = new Set();
    for (const v of value) {
      if (!allowed.includes(v)) errors.push(`${field} value not in vocab v14: ${v}`);
      if (seen.has(v)) errors.push(`${field} duplicate value: ${v}`);
      seen.add(v);
    }
  }
  // diff vs seed : champ inchangé = omis
  if (work) {
    const seedVal = (work.metadata ?? {})[field];
    const norm = (x) => JSON.stringify(x ?? (field === 'pacing' ? null : []));
    if (norm(seedVal) === norm(value)) errors.push(`${field} identical to seed — must be omitted`);
  }
}

if (errors.length) {
  console.error('INVALID:\n' + errors.map((e) => ' - ' + e).join('\n'));
  process.exit(1);
}
console.log(
  `OK: ${result.id} status=${result.status} fields=${Object.keys(meta).join(',') || 'none'}`,
);
