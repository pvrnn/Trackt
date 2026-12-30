import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { namedUniverses, UNIVERSES } from './universes.mjs';

export const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(SCRIPT_DIR, '../../..');
export const DEFAULT_SEED_DIR = resolve(REPO_ROOT, 'apps/catalog/seed');
export const DEFAULT_WORK_DIR = resolve(DEFAULT_SEED_DIR, 'enrichment/semantic');
export const DEFAULT_VOCABULARY_PATH = resolve(
  REPO_ROOT,
  'scripts/catalog-research/enrichment/vocabulary.json',
);
export const DEFAULT_PATCH_PATH = resolve(SCRIPT_DIR, '../semantic-patch.jsonl');
export const DEFAULT_PATCH_MANIFEST_PATH = resolve(SCRIPT_DIR, '../semantic-patch-manifest.json');

export const KIND_ORDER = ['movie', 'series', 'anime', 'manga', 'webtoon', 'game'];
export const LIST_FIELDS = ['tags', 'moods', 'settings', 'universeTypes', 'universes'];
export const TARGET_FIELDS = [...LIST_FIELDS, 'pacing'];
export const BATCH_SIZE = 300;

export const SEED_FILES = [
  { name: 'top-movies-tmdb.json', priority: { movie: 0 } },
  { name: 'top-series-tmdb.json', priority: { series: 0 } },
  {
    name: 'top-anime-anilist.json',
    priority: { anime: 0, manga: 2, webtoon: 2 },
  },
  {
    name: 'top-manga-anilist.json',
    priority: { anime: 1, manga: 0, webtoon: 0 },
  },
  { name: 'top-games-igdb.json', priority: { game: 0 } },
];

export const SHOW_FIELD_MAP = {
  showTags: 'tags',
  showMoods: 'moods',
  showSettings: 'settings',
  showUniverseTypes: 'universeTypes',
  showPacing: 'pacing',
};

export const PROVIDER_DOMAINS = ['imdb.com', 'themoviedb.org', 'anilist.co', 'igdb.com'];

export const present = (value) =>
  value !== undefined &&
  value !== null &&
  value !== '' &&
  (!Array.isArray(value) || value.length > 0);

export const same = (left, right) => isDeepStrictEqual(left ?? null, right ?? null);

export function semanticPatch(work, entry) {
  const patch = {};
  if (work.copyConflictReasons?.length) return patch;
  for (const field of LIST_FIELDS) {
    const proposed = entry.metadata[field];
    if (!proposed?.length) continue;
    // Keep provider ranking: personalized picks use only the first ten tags.
    const original = work.metadata[field] ?? [];
    const additions = proposed.filter((value) => !original.includes(value));
    if (additions.length) patch[field] = [...original, ...additions];
  }
  if (!present(work.metadata.pacing) && present(entry.metadata.pacing)) {
    patch.pacing = entry.metadata.pacing;
  }
  return patch;
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

export async function writeJson(path, value) {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

export async function readCopyResolutions(root, manifest) {
  const report = await readJson(resolve(root, 'copy-resolutions.json')).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!report) return null;
  for (const [seed, hash] of Object.entries(report.beforeHashes)) {
    if (hash !== manifest.seedHashes[seed]) throw new Error(`Stale copy resolution for ${seed}`);
  }
  return report;
}

// The original batch files remain immutable, including their per-copy season numbers.
export function resolveBatchCopies(work, resolutions) {
  const change = resolutions?.changes[work.id];
  if (!change) return work;
  if (
    work.kind !== change.kind ||
    work.externalIds?.anilist !== change.anilist ||
    work.copies.length !== 2 ||
    work.copies.some((copy) => copy.kind !== work.kind || !resolutions.afterHashes[copy.seed])
  ) {
    throw new Error(`Stale copy identity for ${work.id}`);
  }
  const seasonNumber = change.seasonNumber ?? work.seasonNumber;
  return {
    ...work,
    seasonNumber,
    copyConflictReasons: [],
    copies: work.copies.map((copy) => ({ ...copy, seasonNumber })),
  };
}

export function targetMetadata(metadata = {}) {
  return Object.fromEntries(
    TARGET_FIELDS.filter((field) => metadata[field] !== undefined).map((field) => [
      field,
      structuredClone(metadata[field]),
    ]),
  );
}

export function contextMetadata(metadata = {}) {
  const context = {};
  for (const field of ['format', 'source', 'country', 'originCountry', 'originalLanguage']) {
    if (metadata[field] !== undefined) context[field] = structuredClone(metadata[field]);
  }
  const show = {};
  for (const [legacy, field] of Object.entries(SHOW_FIELD_MAP)) {
    if (metadata[legacy] !== undefined) show[field] = structuredClone(metadata[legacy]);
  }
  if (Object.keys(show).length) context.show = show;
  return context;
}

export function slimRow(row, sourceSeed) {
  const universes = namedUniverses(row);
  return {
    id: row.id,
    sourceSeed,
    kind: row.kind,
    title: row.title,
    synonyms: row.synonyms ?? [],
    year: row.year ?? null,
    status: row.status ?? null,
    genres: row.genres ?? [],
    partCount: row.partCount ?? null,
    seasonNumber: row.seasonNumber ?? null,
    externalIds: row.externalIds ?? {},
    metadata: targetMetadata(row.metadata),
    context: {
      ...contextMetadata(row.metadata),
      ...(universes.length ? { suggestedUniverses: universes } : {}),
    },
    description: (row.description ?? '').slice(0, 3000),
  };
}

export async function loadVocabulary(path = DEFAULT_VOCABULARY_PATH) {
  const bytes = await readFile(path);
  const source = JSON.parse(bytes.toString('utf8'));
  const fields = {};
  for (const field of TARGET_FIELDS) {
    if (field === 'universes') {
      fields.universes = UNIVERSES;
      continue;
    }
    const values = source.fields?.[field];
    if (!values || typeof values !== 'object' || Array.isArray(values)) {
      throw new Error(`Vocabulary field ${field} is missing or invalid`);
    }
    fields[field] = Object.keys(values);
  }
  return {
    version: source.version,
    sourcePath: path,
    sourceSha256: sha256(bytes),
    fields,
  };
}

export function serializeSeed(text, data) {
  const indent = text.match(/\n([ \t]+)"/)?.[1] ?? ' ';
  const serialized = `${JSON.stringify(data, null, indent)}${text.endsWith('\n') ? '\n' : ''}`;
  if (serialized !== text && JSON.stringify(JSON.parse(serialized)) !== JSON.stringify(data)) {
    throw new Error('Seed serialization changed the JSON value');
  }
  return serialized;
}

export function isHttpUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isIndependentSource(value) {
  if (!isHttpUrl(value)) return false;
  const hostname = new URL(value).hostname.toLowerCase();
  return !PROVIDER_DOMAINS.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`));
}

export async function semanticResultsFingerprint(workDir, manifest) {
  const hash = createHash('sha256');
  for (const batch of manifest.batches) {
    hash.update(batch.name);
    try {
      const bytes = await readFile(resolve(workDir, batch.resultPath));
      hash.update(sha256(bytes));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      hash.update('missing');
    }
  }
  return hash.digest('hex');
}

export function argValue(argv, flag, fallback) {
  const index = argv.indexOf(flag);
  return index >= 0 ? argv[index + 1] : fallback;
}
