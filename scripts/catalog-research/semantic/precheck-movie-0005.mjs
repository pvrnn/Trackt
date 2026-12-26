// Pré-validation personnelle du lot movie-0005 (script autorisé par WORKER_RULES.md,
// nom propre au lot). Ne génère aucune annotation : contrôle uniquement forme,
// vocabulaire v14, UUID dans le batch et diff vs seed avant append-result.mjs.
// Usage: node precheck-movie-0005.mjs <chemin-tmp.json>
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const ROOT = '/home/paulv/src/Trackt/apps/catalog/seed/enrichment/semantic';
const BATCH = 'movie-0005';
const TARGET_FIELDS = ['tags', 'moods', 'settings', 'universeTypes', 'pacing'];
const LIST_FIELDS = ['tags', 'moods', 'settings', 'universeTypes'];
const ROOT_FIELDS = new Set(['id', 'status', 'metadata', 'sources', 'note']);
const STATUSES = new Set(['ok', 'review', 'blocked']);

const file = process.argv[2];
if (!file) {
  console.error('usage: node precheck-movie-0005.mjs <tmp.json>');
  process.exit(1);
}

let entry;
try {
  entry = JSON.parse(await readFile(file, 'utf8'));
} catch {
  console.error('INVALID_JSON');
  process.exit(1);
}

const problems = [];
for (const k of Object.keys(entry)) if (!ROOT_FIELDS.has(k)) problems.push(`root field ${k}`);

const worksText = await readFile(resolve(ROOT, 'batches', `${BATCH}.works.jsonl`), 'utf8');
const line = worksText.split('\n').find((l) => l.trim() && l.includes(`"id":"${entry.id}"`));
if (!line) {
  console.error('UUID_NOT_IN_BATCH');
  process.exit(1);
}
const work = JSON.parse(line);

const vocab = JSON.parse(await readFile(resolve(ROOT, 'vocabulary.json'), 'utf8'));

if (!STATUSES.has(entry.status)) problems.push('bad status');
if (['review', 'blocked'].includes(entry.status) && !entry.note?.trim())
  problems.push('note required');
if (entry.status !== 'ok' && entry.metadata && Object.keys(entry.metadata).length)
  problems.push('metadata must be empty for review/blocked');
if (!entry.metadata || typeof entry.metadata !== 'object' || Array.isArray(entry.metadata))
  problems.push('metadata object required');

for (const k of Object.keys(entry.metadata ?? {}))
  if (!TARGET_FIELDS.includes(k)) problems.push(`metadata field ${k} not allowed`);

for (const f of TARGET_FIELDS) {
  if (!(f in (entry.metadata ?? {}))) continue;
  const v = entry.metadata[f];
  const allowed = vocab.fields[f];
  if (LIST_FIELDS.includes(f)) {
    if (!Array.isArray(v)) {
      problems.push(`${f} not a list`);
      continue;
    }
    if (new Set(v).size !== v.length) problems.push(`${f} duplicates`);
    for (const item of v)
      if (!allowed.includes(item)) problems.push(`${f} non-canonical: ${JSON.stringify(item)}`);
  } else if (typeof v !== 'string' || !allowed.includes(v)) {
    problems.push(`${f} non-canonical: ${JSON.stringify(v)}`);
  }
  if (isDeepStrictEqual(v ?? null, work.metadata?.[f] ?? null))
    problems.push(`${f} unchanged vs seed, must be omitted`);
}

if (!Array.isArray(entry.sources)) problems.push('sources must be a list');
else {
  if (new Set(entry.sources).size !== entry.sources.length) problems.push('sources duplicates');
  for (const s of entry.sources)
    if (typeof s !== 'string' || !/^https?:\/\//.test(s)) problems.push(`bad source URL ${s}`);
}
if (
  !Object.keys(entry.metadata ?? {}).length &&
  !(entry.sources ?? []).length &&
  !entry.note?.trim()
)
  problems.push('no-change result needs note or sources');

if (problems.length) {
  for (const p of problems) console.error(`PRECHECK: ${p}`);
  process.exit(1);
}
console.log(`PRECHECK_OK ${entry.id}`);
