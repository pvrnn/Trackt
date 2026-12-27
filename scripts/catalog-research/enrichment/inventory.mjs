import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expectedCanonicalId, providerExternalId } from './canonical.mjs';
import {
  BATCH_SIZE,
  DEFAULT_SEED_DIR,
  KIND_ORDER,
  PILOT_SIZE,
  RELATION_TYPES,
  SEED_FILES,
  workPaths,
} from './config.mjs';
import { writeJsonl } from './jsonl.mjs';
import { METADATA_FIELDS } from './schema.mjs';

const COVERAGE_FIELDS = [
  ...new Set([
    ...METADATA_FIELDS,
    'providerScore',
    'ratingCount',
    'providerPopularity',
    'tagline',
    'startDate',
    'episodeRuntime',
    'totalSeasons',
    'totalEpisodes',
    'seriesType',
    'seasonName',
    'platforms',
    'igdbStatus',
    'igdbType',
    'parentTitle',
    'editionTitle',
  ]),
];

const present = (value) =>
  value !== undefined &&
  value !== null &&
  value !== '' &&
  (!Array.isArray(value) || value.length > 0) &&
  (typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 0);

function slim(row, homes, index, sourceSeed) {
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
    metadata: row.metadata ?? {},
    description: (row.description ?? '').slice(0, 1200),
    homes,
    index,
  };
}

async function build(seedDir, force) {
  const paths = workPaths(seedDir);
  let previousManifest = null;
  try {
    previousManifest = JSON.parse(await readFile(paths.manifestPath, 'utf8'));
  } catch {}
  const records = new Map();
  const relations = new Map();
  const seedHashes = {};
  const copyConflicts = [];

  for (const seed of SEED_FILES) {
    const path = resolve(seedDir, seed.name);
    const bytes = await readFile(path);
    seedHashes[seed.name] = createHash('sha256').update(bytes).digest('hex');
    if (previousManifest && !force) {
      const oldHash = previousManifest.seedHashes?.[seed.name];
      if (oldHash && oldHash !== seedHashes[seed.name]) {
        throw new Error(
          `${seed.name} changed since inventory generation; replay enrichment-patch.jsonl instead or use --force`,
        );
      }
    }
    const data = JSON.parse(bytes.toString('utf8'));
    for (const [order, row] of (data.catalog_media ?? []).entries()) {
      if (!KIND_ORDER.includes(row.kind))
        throw new Error(`Unknown kind ${row.kind} in ${seed.name}`);
      const expected = expectedCanonicalId(row);
      if (expected !== row.id) {
        throw new Error(
          `Canonical identity mismatch in ${seed.name}: ${row.id} should be ${expected}`,
        );
      }
      const priority = seed.priority[row.kind] ?? 99;
      const existing = records.get(row.id);
      if (!existing) {
        records.set(row.id, { row, homes: [seed.name], priority, order, sourceSeed: seed.name });
        continue;
      }
      if (!existing.homes.includes(seed.name)) existing.homes.push(seed.name);
      const printKindChange =
        ['manga', 'webtoon'].includes(existing.row.kind) && ['manga', 'webtoon'].includes(row.kind);
      if (existing.row.kind !== row.kind && !printKindChange) {
        throw new Error(`Conflicting kinds for canonical id ${row.id}`);
      }
      if (providerExternalId(existing.row) !== providerExternalId(row)) {
        throw new Error(`Conflicting provider ids for canonical id ${row.id}`);
      }
      if (existing.row.kind !== row.kind || existing.row.seasonNumber !== row.seasonNumber) {
        copyConflicts.push({
          id: row.id,
          seeds: [existing.sourceSeed, seed.name],
          kinds: [existing.row.kind, row.kind],
          seasons: [existing.row.seasonNumber, row.seasonNumber],
        });
      }
      if (priority < existing.priority) {
        existing.row = row;
        existing.priority = priority;
        existing.order = order;
        existing.sourceSeed = seed.name;
      }
    }
    for (const edge of data.catalog_media_relation ?? []) {
      if (!edge?.fromId || !edge?.toId || !RELATION_TYPES.includes(edge.type)) {
        throw new Error(`${seed.name}: invalid catalog relation ${JSON.stringify(edge)}`);
      }
      const normalized =
        edge.type === 'related' && edge.fromId > edge.toId
          ? { fromId: edge.toId, toId: edge.fromId, type: edge.type }
          : { fromId: edge.fromId, toId: edge.toId, type: edge.type };
      const key = `${normalized.fromId}|${normalized.toId}|${normalized.type}`;
      const existing = relations.get(key);
      if (existing) {
        if (!existing.seeds.includes(seed.name)) existing.seeds.push(seed.name);
      } else {
        relations.set(key, { ...normalized, seeds: [seed.name] });
      }
    }
  }

  const byKind = Object.fromEntries(KIND_ORDER.map((kind) => [kind, []]));
  for (const record of records.values()) byKind[record.row.kind].push(record);
  for (const kind of KIND_ORDER) {
    byKind[kind].sort(
      (a, b) => a.priority - b.priority || a.order - b.order || a.row.id.localeCompare(b.row.id),
    );
  }

  const inventory = [];
  const coverage = {};
  const index = { kinds: {}, anilist: {}, tmdb: { movie: {}, series: {} }, igdb: {} };
  for (const kind of KIND_ORDER) {
    const rows = byKind[kind];
    coverage[kind] = {
      total: rows.length,
      fields: Object.fromEntries(COVERAGE_FIELDS.map((field) => [field, 0])),
      tagCount: 0,
    };
    rows.forEach((record, position) => {
      const work = slim(record.row, record.homes, position, record.sourceSeed);
      inventory.push(work);
      index.kinds[work.id] = kind;
      const externalId = providerExternalId(work);
      if (kind === 'movie') index.tmdb.movie[externalId] = work.id;
      else if (kind === 'series') {
        index.tmdb.series[externalId] ??= {};
        index.tmdb.series[externalId][work.seasonNumber] = work.id;
      } else if (kind === 'game') index.igdb[externalId] = work.id;
      else index.anilist[externalId] = { id: work.id, kind };
      for (const field of COVERAGE_FIELDS) {
        if (present(work.metadata?.[field])) coverage[kind].fields[field]++;
      }
      coverage[kind].tagCount += Array.isArray(work.metadata?.tags) ? work.metadata.tags.length : 0;
    });
  }

  const batches = [];
  const pilots = [];
  await mkdir(paths.batchesDir, { recursive: true });
  await mkdir(paths.pilotsDir, { recursive: true });
  for (const kind of KIND_ORDER) {
    const works = inventory.filter((work) => work.kind === kind);
    for (let offset = 0; offset < works.length; offset += BATCH_SIZE) {
      const number = Math.floor(offset / BATCH_SIZE) + 1;
      const name = `${kind}-${String(number).padStart(4, '0')}`;
      const selected = works.slice(offset, offset + BATCH_SIZE);
      if (selected.length > BATCH_SIZE) throw new Error('Batch size exceeds 200');
      const batch = {
        name,
        kind,
        start: offset,
        end: offset + selected.length - 1,
        works: selected,
      };
      const relative = `batches/${name}.json`;
      await writeFile(resolve(paths.workDir, relative), JSON.stringify(batch));
      batches.push({
        name,
        kind,
        start: offset,
        count: selected.length,
        path: relative,
        result: `results/${name}.jsonl`,
      });
    }
    const selected = works.slice(0, PILOT_SIZE);
    if (selected.length) {
      const name = `${kind}-pilot`;
      const batch = {
        name,
        kind,
        start: 0,
        end: selected.length - 1,
        pilot: true,
        works: selected,
      };
      const relative = `pilots/${name}.json`;
      await writeFile(resolve(paths.workDir, relative), JSON.stringify(batch));
      pilots.push({
        name,
        kind,
        count: selected.length,
        path: relative,
        result: `results/${name}.jsonl`,
      });
    }
  }

  await writeJsonl(paths.inventoryPath, inventory);
  await writeJsonl(
    paths.relationsBeforePath,
    [...relations.values()].sort((a, b) =>
      `${a.fromId}|${a.toId}|${a.type}`.localeCompare(`${b.fromId}|${b.toId}|${b.type}`),
    ),
  );
  await writeFile(paths.indexPath, JSON.stringify(index));
  await writeFile(paths.coveragePath, `${JSON.stringify(coverage, null, 2)}\n`);
  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    seedDir: resolve(seedDir),
    seedHashes,
    uniqueWorks: inventory.length,
    uniqueRelations: relations.size,
    duplicateCopies: [...records.values()].reduce(
      (sum, record) => sum + record.homes.length - 1,
      0,
    ),
    copyConflicts,
    batchSize: BATCH_SIZE,
    pilotSize: PILOT_SIZE,
    counts: Object.fromEntries(KIND_ORDER.map((kind) => [kind, byKind[kind].length])),
    batches,
    pilots,
  };
  await writeFile(paths.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

async function main() {
  const argv = process.argv.slice(2);
  const seedDir = resolve(
    argv.includes('--seeds') ? argv[argv.indexOf('--seeds') + 1] : DEFAULT_SEED_DIR,
  );
  const manifest = await build(seedDir, argv.includes('--force'));
  console.log(
    JSON.stringify(
      {
        uniqueWorks: manifest.uniqueWorks,
        uniqueRelations: manifest.uniqueRelations,
        duplicateCopies: manifest.duplicateCopies,
        copyConflicts: manifest.copyConflicts.length,
        counts: manifest.counts,
        batches: manifest.batches.length,
        pilots: manifest.pilots.length,
      },
      null,
      2,
    ),
  );
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}

export { build as buildInventory, COVERAGE_FIELDS, present };
