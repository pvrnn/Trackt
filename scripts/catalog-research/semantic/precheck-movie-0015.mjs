import fs from 'node:fs';
import path from 'node:path';

const lot = 'movie-0015';
const root = '/home/paulv/src/Trackt/apps/catalog/seed/enrichment/semantic';
const vocab = JSON.parse(fs.readFileSync(path.join(root, 'vocabulary.json'), 'utf8'));
if (vocab.version !== 14) throw new Error('Vocabulary is not v14');
const works = new Map(
  fs
    .readFileSync(path.join(root, `batches/${lot}.works.jsonl`), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
    .map((work) => [work.id, work]),
);
const allowedRoot = new Set(['id', 'status', 'metadata', 'sources', 'note']);
const fields = ['tags', 'moods', 'settings', 'universeTypes', 'pacing'];
let failed = false;

for (const file of process.argv.slice(2)) {
  const result = JSON.parse(fs.readFileSync(file, 'utf8'));
  const errors = [];
  const work = works.get(result.id);
  if (!work) errors.push('UUID absent du lot');
  for (const key of Object.keys(result))
    if (!allowedRoot.has(key)) errors.push(`champ racine ${key}`);
  if (!['ok', 'review', 'blocked'].includes(result.status)) errors.push('statut');
  if (!result.metadata || typeof result.metadata !== 'object' || Array.isArray(result.metadata))
    errors.push('metadata');
  if (!Array.isArray(result.sources)) errors.push('sources');
  if ((result.status !== 'ok' || Object.keys(result.metadata ?? {}).length === 0) && !result.note)
    errors.push('note requise');
  for (const key of Object.keys(result.metadata ?? {})) {
    if (!fields.includes(key)) {
      errors.push(`champ metadata ${key}`);
      continue;
    }
    const value = result.metadata[key];
    const values = key === 'pacing' ? [value] : value;
    if (key === 'pacing' ? typeof value !== 'string' : !Array.isArray(value))
      errors.push(`type ${key}`);
    if (Array.isArray(values)) {
      if (new Set(values).size !== values.length) errors.push(`doublon ${key}`);
      for (const item of values)
        if (!vocab.fields[key].includes(item)) errors.push(`${key}: ${item}`);
    } else if (!vocab.fields[key].includes(value)) errors.push(`${key}: ${value}`);
    if (work && JSON.stringify(work.metadata?.[key]) === JSON.stringify(value))
      errors.push(`${key} inchangé`);
  }
  if (work && result.metadata?.tags) {
    const genres = new Set(work.genres.map((genre) => genre.toLowerCase()));
    for (const tag of result.metadata.tags)
      if (genres.has(tag.toLowerCase())) errors.push(`tag doublon du genre: ${tag}`);
  }
  if (result.metadata?.universeTypes?.includes('Shared Universe'))
    errors.push('Shared Universe en UT');
  if (errors.length) {
    failed = true;
    console.error(`INVALID ${path.basename(file)}: ${errors.join('; ')}`);
  } else console.log(`OK ${path.basename(file)} ${result.id}`);
}
if (failed) process.exit(1);
