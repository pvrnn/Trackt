import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const lot = 'movie-0033';
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, '../../../apps/catalog/seed/enrichment/semantic');
const file = process.argv[2];
if (!file) throw new Error('usage: node precheck-movie-0033.mjs <result.json>');
const result = JSON.parse(fs.readFileSync(file, 'utf8'));
const vocabulary = JSON.parse(fs.readFileSync(path.join(root, 'vocabulary.json'), 'utf8'));
if (vocabulary.version !== 14) throw new Error('vocabulary is not v14');
const works = fs
  .readFileSync(path.join(root, `batches/${lot}.works.jsonl`), 'utf8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line));
const work = works.find((entry) => entry.id === result.id);
const fail = (message) => {
  throw new Error(`${result.id}: ${message}`);
};
if (!work) fail('UUID absent from batch');
const allowedRoot = new Set(['id', 'status', 'metadata', 'sources', 'note']);
if (Object.keys(result).some((key) => !allowedRoot.has(key))) fail('unexpected root field');
if (!['ok', 'review', 'blocked'].includes(result.status)) fail('invalid status');
if (!result.metadata || typeof result.metadata !== 'object' || Array.isArray(result.metadata))
  fail('invalid metadata');
if (!Array.isArray(result.sources)) fail('sources must be an array');
const allowedFields = new Set(['tags', 'moods', 'settings', 'universeTypes', 'pacing']);
for (const [field, value] of Object.entries(result.metadata)) {
  if (!allowedFields.has(field)) fail(`unexpected metadata field ${field}`);
  if (field === 'pacing') {
    if (!vocabulary.fields.pacing.includes(value)) fail(`invalid pacing ${value}`);
  } else {
    if (!Array.isArray(value)) fail(`${field} must be an array`);
    if (new Set(value).size !== value.length) fail(`duplicate in ${field}`);
    for (const item of value)
      if (!vocabulary.fields[field].includes(item)) fail(`invalid ${field} value ${item}`);
  }
  if (JSON.stringify(work.metadata?.[field]) === JSON.stringify(value))
    fail(`unchanged field ${field}`);
}
if (result.metadata.universeTypes?.includes('Shared Universe'))
  fail('Shared Universe is a tag, not a universeType');
const genres = new Set((work.genres || []).map((genre) => genre.toLowerCase()));
for (const tag of result.metadata.tags || work.metadata?.tags || []) {
  if (genres.has(tag.toLowerCase())) fail(`tag duplicates plain genre: ${tag}`);
}
if (['review', 'blocked'].includes(result.status) && Object.keys(result.metadata).length)
  fail('review/blocked metadata must be empty');
if (
  (['review', 'blocked'].includes(result.status) || Object.keys(result.metadata).length === 0) &&
  !result.note?.trim() &&
  result.sources.length === 0
)
  fail('note or sources required');
for (const source of result.sources) {
  try {
    new URL(source);
  } catch {
    fail(`invalid source URL ${source}`);
  }
}
console.log(`OK ${work.title} (${work.id})`);
