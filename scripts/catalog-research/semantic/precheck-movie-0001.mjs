import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(scriptDir, '../../../apps/catalog/seed/enrichment/semantic');
const vocabulary = JSON.parse(await readFile(resolve(root, 'vocabulary.json'), 'utf8'));
if (vocabulary.version !== 14) throw new Error('VOCABULARY_NOT_V14');
const works = new Map();
for (const line of (await readFile(resolve(root, 'batches/movie-0001.works.jsonl'), 'utf8')).split(
  '\n',
)) {
  if (line.trim()) {
    const work = JSON.parse(line);
    works.set(work.id, work);
  }
}

let failed = false;
for (const file of process.argv.slice(2)) {
  const errors = [];
  let entry;
  try {
    entry = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    console.error(`${file}: INVALID_JSON ${error.message}`);
    failed = true;
    continue;
  }
  const work = works.get(entry?.id);
  if (!work) errors.push('ID_NOT_IN_BATCH');
  const rootKeys = Object.keys(entry ?? {});
  for (const key of rootKeys) {
    if (!['id', 'status', 'metadata', 'sources', 'note'].includes(key))
      errors.push(`ROOT_FIELD ${key}`);
  }
  if (!['ok', 'review', 'blocked'].includes(entry?.status)) errors.push('STATUS');
  if (!entry || typeof entry.metadata !== 'object' || Array.isArray(entry.metadata))
    errors.push('METADATA');
  if (!Array.isArray(entry?.sources)) errors.push('SOURCES');
  if (
    ['review', 'blocked'].includes(entry?.status) &&
    (!entry.note || Object.keys(entry.metadata ?? {}).length)
  )
    errors.push('REVIEW_NOTE_OR_METADATA');
  if (
    entry?.status === 'ok' &&
    Object.keys(entry.metadata ?? {}).length === 0 &&
    !entry.note &&
    entry.sources?.length === 0
  )
    errors.push('EMPTY_NOTE_REQUIRED');
  for (const [field, value] of Object.entries(entry?.metadata ?? {})) {
    if (!['tags', 'moods', 'settings', 'universeTypes', 'pacing'].includes(field)) {
      errors.push(`METADATA_FIELD ${field}`);
      continue;
    }
    if (field === 'pacing') {
      if (!vocabulary.fields.pacing.includes(value)) errors.push(`PACING ${value}`);
    } else {
      if (!Array.isArray(value)) {
        errors.push(`NOT_ARRAY ${field}`);
        continue;
      }
      if (new Set(value).size !== value.length) errors.push(`DUPLICATE ${field}`);
      for (const item of value) {
        if (!vocabulary.fields[field].includes(item)) errors.push(`VOCAB ${field} ${item}`);
      }
    }
    if (work && JSON.stringify(work.metadata?.[field]) === JSON.stringify(value))
      errors.push(`UNCHANGED ${field}`);
  }
  if (work) {
    const tags = entry.metadata?.tags ?? work.metadata?.tags ?? [];
    const genres = new Set((work.genres ?? []).map((genre) => genre.toLowerCase()));
    for (const tag of tags) {
      if (genres.has(tag.toLowerCase())) errors.push(`GENRE_DUPLICATE ${tag}`);
    }
  }
  for (const ut of entry?.metadata?.universeTypes ?? work?.metadata?.universeTypes ?? []) {
    if (ut === 'Shared Universe') errors.push('SHARED_UNIVERSE_UT');
  }
  if (errors.length) {
    failed = true;
    for (const error of errors) console.error(`${file}: INVALID ${error}`);
  } else {
    console.log(`PRECHECK_OK ${entry.id}`);
  }
}
if (failed) process.exit(1);
