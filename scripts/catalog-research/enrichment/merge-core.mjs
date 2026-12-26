import { readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  normalizeGenres,
  normalizeMediaMetadata,
} from '../../../packages/shared/src/media-metadata.ts';
import { expectedCanonicalId } from './canonical.mjs';
import { CARRIER_SEED, SEED_FILES, STRONG_RELATIONS } from './config.mjs';
import {
  CATEGORICAL_LIST_FIELDS,
  LIST_FIELDS,
  MERGE_LIST_FIELDS,
  NAME_LIST_FIELDS,
  validateMetadata,
  vocabularyFieldFor,
} from './schema.mjs';
import { cleanText, personKey, termKey } from './text.mjs';

const clone = (value) => structuredClone(value);
const same = (left, right) => isDeepStrictEqual(left ?? null, right ?? null);
const isEmpty = (value) =>
  value == null ||
  value === '' ||
  (Array.isArray(value) && !value.length) ||
  (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0);
const pairKey = (a, b) => [a, b].sort().join('|');

export async function loadSeedSet(seedDir, options = {}) {
  const seeds = new Map();
  const homes = new Map();
  for (const { name } of SEED_FILES) {
    let data;
    try {
      data = JSON.parse(await readFile(resolve(seedDir, name), 'utf8'));
    } catch (error) {
      if (options.optional && error.code === 'ENOENT') continue;
      throw error;
    }
    if (!Array.isArray(data.catalog_media)) throw new Error(`${name} has no catalog_media array`);
    const index = new Map();
    let dirty = false;
    for (const row of data.catalog_media) {
      const expected = expectedCanonicalId(row);
      if (expected !== row.id)
        throw new Error(`${name}: canonical identity mismatch for ${row.id}`);
      if (options.publish && Array.isArray(row.genres)) {
        const genres = normalizeGenres(row.genres);
        if (!same(row.genres, genres)) {
          row.genres = genres;
          dirty = true;
        }
      }
      if (options.publish && row.metadata) {
        const normalized = normalizeMediaMetadata(row.metadata);
        if (!same(row.metadata, normalized)) {
          row.metadata = normalized;
          dirty = true;
        }
      }
      index.set(row.id, row);
      if (!homes.has(row.id)) homes.set(row.id, []);
      homes.get(row.id).push({ seed: name, row });
    }
    seeds.set(name, { name, data, index, dirty });
  }
  return { seedDir: resolve(seedDir), seeds, homes };
}

function identityKeys(field, item) {
  if (field === 'credits') {
    if (item.providerId === undefined && !item.job && !item.department) {
      return [JSON.stringify([item.name, item.role, item.character])];
    }
    const keys = [];
    const identity = `${item.role}\0${item.character ?? ''}\0${item.job ?? ''}\0${item.department ?? ''}`;
    if (item.providerId !== undefined) {
      keys.push(`credit:id:${item.provider ?? ''}:${item.providerId}:${identity}`);
    }
    keys.push(`credit:name:${personKey(item.name)}:${identity}`);
    return keys;
  }
  if (field === 'contentRatings') return [`rating:${item.country}:${item.rating}`];
  if (typeof item === 'string')
    return [`${field}:${NAME_LIST_FIELDS.includes(field) ? personKey(item) : termKey(item)}`];
  return [`${field}:${JSON.stringify(item)}`];
}

function legacyCreditIndex(merged, item) {
  if (item.providerId !== undefined) return -1;
  return merged.findIndex(
    (candidate) =>
      candidate &&
      candidate.providerId !== undefined &&
      personKey(candidate.name) === personKey(item.name) &&
      candidate.role === item.role &&
      (candidate.character ?? '') === (item.character ?? '') &&
      (item.job === undefined || candidate.job === item.job) &&
      (item.department === undefined || candidate.department === item.department),
  );
}

function canonicalCurrent(field, item, kind, vocabulary) {
  if (!CATEGORICAL_LIST_FIELDS.includes(field)) return { status: 'canonical', value: item };
  const target = vocabularyFieldFor(field);
  const matches = vocabulary.resolve(item, kind);
  const match = matches.find((candidate) => candidate.field === target);
  if (match) return { status: 'canonical', value: match.value };
  if (!matches.length && !vocabulary.isExcluded(item) && !vocabulary.isSpoiler(item)) {
    return { status: 'unknown', value: item };
  }
  return { status: 'filtered', value: null };
}

export function mergeListValues(field, desired, current, options = {}) {
  const merged = clone(desired ?? []);
  const positions = new Map();
  const register = (item, index) => {
    for (const key of identityKeys(field, item)) positions.set(key, index);
  };
  merged.forEach(register);
  for (const raw of current ?? []) {
    const normalized = canonicalCurrent(field, raw, options.kind, options.vocabulary);
    if (normalized.status === 'unknown') {
      options.onUnknown?.(raw);
      continue;
    }
    if (normalized.status === 'filtered') {
      options.onFiltered?.(raw);
      continue;
    }
    const item = normalized.value;
    const keys = identityKeys(field, item);
    const key = keys.find((candidate) => positions.has(candidate));
    let at = key ? positions.get(key) : -1;
    if (at < 0 && field === 'credits') at = legacyCreditIndex(merged, item);
    if (at < 0) {
      register(item, merged.length);
      merged.push(clone(item));
      continue;
    }
    if (same(merged[at], item)) continue;
    if (
      NAME_LIST_FIELDS.includes(field) &&
      typeof merged[at] === 'string' &&
      typeof item === 'string'
    ) {
      const previous = merged[at];
      const normalized = cleanText(item);
      if (personKey(previous) === personKey(normalized)) {
        merged[at] = normalized;
        register(normalized, at);
        options.onNormalized?.({ field, kept: normalized, dropped: previous });
        continue;
      }
    }
    const complementaryCredit =
      field === 'credits' &&
      (merged[at].providerId === undefined) !== (item.providerId === undefined) &&
      personKey(merged[at].name) === personKey(item.name);
    if (!complementaryCredit) options.onConflict?.({ field, kept: merged[at], dropped: item });
    if (field === 'credits' && merged[at] && item && typeof item === 'object') {
      merged[at] = { ...item, ...merged[at] };
      register(merged[at], at);
    }
  }
  return merged;
}

function short(value) {
  const text = JSON.stringify(value ?? null);
  return text.length > 500 ? `${text.slice(0, 500)}…` : text;
}

function validationErrors(field, value, entry, vocabulary) {
  const errors = [];
  validateMetadata({ [field]: value }, entry.kind, vocabulary, errors, 'metadata', entry.id);
  return errors;
}

export function applyMetadataEntries(seedSet, entries, options = {}) {
  const report = options.report;
  const finalValues = new Map();
  for (const entry of entries) {
    const copies = seedSet.homes.get(entry.id);
    if (!copies?.length) {
      report.metadata.missingRows.push({ id: entry.id, sourceSeed: entry.sourceSeed });
      continue;
    }
    const reference = copies.find((copy) => copy.seed === entry.sourceSeed) ?? copies[0];
    const metadata = normalizeMediaMetadata(entry.metadata ?? {});
    const baseMetadata = normalizeMediaMetadata(entry.baseMetadata ?? {});
    for (const [field, desired] of Object.entries(metadata)) {
      const key = `${entry.id}\0${field}`;
      const desiredErrors = validationErrors(field, desired, entry, options.vocabulary);
      if (desiredErrors.length) {
        report.metadata.conflicts.push({
          id: entry.id,
          field,
          reason: 'Desired value failed validation',
          errors: desiredErrors,
        });
        continue;
      }
      if (MERGE_LIST_FIELDS.has(field)) {
        if (
          !Array.isArray(desired) ||
          copies.some(
            (copy) =>
              copy.row.metadata?.[field] != null && !Array.isArray(copy.row.metadata[field]),
          )
        ) {
          report.metadata.conflicts.push({
            id: entry.id,
            field,
            reason: 'List field has a non-list seed value',
          });
          continue;
        }
        let unknown = false;
        let combined = clone(desired);
        for (const copy of copies) {
          combined = mergeListValues(field, combined, copy.row.metadata?.[field] ?? [], {
            kind: entry.kind,
            vocabulary: options.vocabulary,
            onUnknown: (value) => {
              unknown = true;
              report.metadata.conflicts.push({
                id: entry.id,
                field,
                seed: copy.seed,
                reason: 'Unknown categorical value in current seed; field kept for review',
                value: short(value),
              });
            },
            onFiltered: (value) => {
              report.metadata.normalizedCount++;
              if (report.metadata.normalizedExamples.length < 100) {
                report.metadata.normalizedExamples.push({
                  id: entry.id,
                  field,
                  seed: copy.seed,
                  value: short(value),
                });
              }
            },
            onNormalized: (change) => {
              report.metadata.normalizedCount++;
              if (report.metadata.normalizedExamples.length < 100) {
                report.metadata.normalizedExamples.push({
                  id: entry.id,
                  field,
                  seed: copy.seed,
                  value: short(change.dropped),
                  normalized: short(change.kept),
                });
              }
            },
            onConflict: (conflict) => {
              report.metadata.listConflicts.push({
                id: entry.id,
                seed: copy.seed,
                ...conflict,
                kept: short(conflict.kept),
                dropped: short(conflict.dropped),
              });
            },
          });
        }
        if (unknown) continue;
        const combinedErrors = validationErrors(field, combined, entry, options.vocabulary);
        if (combinedErrors.length) {
          report.metadata.conflicts.push({
            id: entry.id,
            field,
            reason: 'Merged value failed validation',
            errors: combinedErrors,
          });
          continue;
        }
        for (const copy of copies) {
          const current = copy.row.metadata?.[field] ?? null;
          if (same(current, combined)) {
            report.metadata.alreadyCount++;
            continue;
          }
          copy.row.metadata ??= {};
          copy.row.metadata[field] = clone(combined);
          seedSet.seeds.get(copy.seed).dirty = true;
          report.metadata.appliedCount++;
          report.metadata.byField[field] = (report.metadata.byField[field] ?? 0) + 1;
          if (report.metadata.appliedExamples.length < 100) {
            report.metadata.appliedExamples.push({
              id: entry.id,
              field,
              seed: copy.seed,
              from: short(current),
              to: short(combined),
            });
          }
        }
        finalValues.set(key, combined);
        continue;
      }

      const values = copies.map((copy) => copy.row.metadata?.[field] ?? null);
      if (values.every((value) => same(value, desired))) {
        report.metadata.alreadyCount++;
        finalValues.set(key, clone(desired));
        continue;
      }
      const current = reference.row.metadata?.[field] ?? null;
      const base = baseMetadata[field] ?? null;
      const acceptable =
        same(current, desired) || same(current, base) || (isEmpty(base) && isEmpty(current));
      if (!acceptable) {
        report.metadata.conflicts.push({
          id: entry.id,
          field,
          referenceSeed: reference.seed,
          reason: 'Reference seed changed since collection; kept the newer seed value',
          current: short(current),
          base: short(base),
          desired: short(desired),
        });
        continue;
      }
      let converged = true;
      for (const copy of copies) {
        const before = copy.row.metadata?.[field] ?? null;
        if (same(before, desired)) {
          report.metadata.alreadyCount++;
          continue;
        }
        const acceptableCopy =
          same(before, current) || same(before, base) || (isEmpty(base) && isEmpty(before));
        if (!acceptableCopy) {
          converged = false;
          report.metadata.copyConflicts.push({
            id: entry.id,
            field,
            seed: copy.seed,
            reason: 'Copy changed since collection; kept the newer copy value',
            before: short(before),
            base: short(base),
            reference: short(current),
            desired: short(desired),
          });
          continue;
        }
        copy.row.metadata ??= {};
        copy.row.metadata[field] = clone(desired);
        seedSet.seeds.get(copy.seed).dirty = true;
        report.metadata.appliedCount++;
        report.metadata.byField[field] = (report.metadata.byField[field] ?? 0) + 1;
        if (report.metadata.appliedExamples.length < 100) {
          report.metadata.appliedExamples.push({
            id: entry.id,
            field,
            seed: copy.seed,
            from: short(before),
            to: short(desired),
          });
        }
      }
      if (converged) finalValues.set(key, clone(desired));
      else finalValues.delete(key);
    }
  }
  return finalValues;
}

export function applyRelations(seedSet, relations, report) {
  const accepted = [];
  const existingByPair = new Map();
  const indexEdge = (seed, edge) => {
    const key = pairKey(edge.fromId, edge.toId);
    if (!existingByPair.has(key)) existingByPair.set(key, []);
    existingByPair.get(key).push({ seed, edge });
  };
  const unindexEdge = (seed, edge) => {
    const key = pairKey(edge.fromId, edge.toId);
    const indexed = existingByPair.get(key) ?? [];
    const at = indexed.findIndex((candidate) => candidate.seed === seed && candidate.edge === edge);
    if (at >= 0) indexed.splice(at, 1);
  };
  for (const seed of seedSet.seeds.values()) {
    for (const edge of seed.data.catalog_media_relation ?? []) indexEdge(seed, edge);
  }
  for (const original of relations) {
    const relation =
      original.type === 'related' && original.fromId > original.toId
        ? { ...original, fromId: original.toId, toId: original.fromId }
        : original;
    if (relation.confidence === 'low') {
      report.relations.heldBack.push(relation);
      continue;
    }
    const fromHomes = seedSet.homes.get(relation.fromId);
    const toHomes = seedSet.homes.get(relation.toId);
    if (!fromHomes?.length || !toHomes?.length) {
      report.relations.missingEndpoints.push(relation);
      continue;
    }
    const key = pairKey(relation.fromId, relation.toId);
    const existing = [...(existingByPair.get(key) ?? [])];
    if (
      existing.some(
        ({ edge }) =>
          edge.type === relation.type &&
          edge.fromId === relation.fromId &&
          edge.toId === relation.toId,
      )
    ) {
      report.relations.alreadyCount++;
      accepted.push(relation);
      continue;
    }
    const strong = existing.filter(({ edge }) => STRONG_RELATIONS.has(edge.type));
    if (strong.length) {
      if (!STRONG_RELATIONS.has(relation.type)) {
        report.relations.alreadyCount++;
        accepted.push(relation);
      } else {
        report.relations.conflicts.push({ relation, existing: strong.map(({ edge }) => edge) });
      }
      continue;
    }
    const common = fromHomes
      .map((copy) => copy.seed)
      .filter((name) => toHomes.some((copy) => copy.seed === name));
    const targets = common.length ? common : [CARRIER_SEED];
    if (targets.some((name) => !seedSet.seeds.has(name))) {
      report.relations.missingEndpoints.push({ ...relation, reason: 'No carrier seed' });
      continue;
    }
    for (const { seed, edge } of existing) {
      if (edge.type !== 'related') continue;
      const edges = seed.data.catalog_media_relation;
      const at = edges.indexOf(edge);
      if (at >= 0) edges.splice(at, 1);
      unindexEdge(seed, edge);
      seed.dirty = true;
      report.relations.replacedCount++;
    }
    for (const name of targets) {
      const seed = seedSet.seeds.get(name);
      seed.data.catalog_media_relation ??= [];
      if (
        seed.data.catalog_media_relation.some(
          (edge) =>
            edge.type === relation.type &&
            edge.fromId === relation.fromId &&
            edge.toId === relation.toId,
        )
      )
        continue;
      const added = { fromId: relation.fromId, toId: relation.toId, type: relation.type };
      seed.data.catalog_media_relation.push(added);
      indexEdge(seed, added);
      seed.dirty = true;
      report.relations.appliedCount++;
      report.relations.byType[relation.type] = (report.relations.byType[relation.type] ?? 0) + 1;
    }
    accepted.push(relation);
  }
  return accepted;
}

export async function writeSeedSet(
  seedSet,
  apply,
  stamp = new Date().toISOString().replace(/[:.]/g, '-'),
) {
  const written = [];
  if (!apply) return written;
  for (const seed of seedSet.seeds.values()) {
    if (!seed.dirty) continue;
    const path = resolve(seedSet.seedDir, seed.name);
    await writeFile(`${path}.pre-enrichment-${stamp}.bak`, await readFile(path));
    const temporary = `${path}.tmp-${stamp}`;
    await writeFile(temporary, `${JSON.stringify(seed.data, null, 1)}\n`);
    await rename(temporary, path);
    written.push(seed.name);
  }
  return written;
}

export function emptyMergeReport() {
  return {
    metadata: {
      appliedCount: 0,
      alreadyCount: 0,
      normalizedCount: 0,
      byField: {},
      appliedExamples: [],
      normalizedExamples: [],
      conflicts: [],
      copyConflicts: [],
      listConflicts: [],
      missingRows: [],
    },
    relations: {
      appliedCount: 0,
      alreadyCount: 0,
      replacedCount: 0,
      byType: {},
      conflicts: [],
      heldBack: [],
      missingEndpoints: [],
    },
  };
}

export { pairKey, same, isEmpty, LIST_FIELDS };
