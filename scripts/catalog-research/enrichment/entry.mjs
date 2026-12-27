import { isDeepStrictEqual } from 'node:util';
import { providerExternalId } from './canonical.mjs';
import { IDENTITY_PROVIDER } from './config.mjs';
import { changedFields } from './schema.mjs';
import { cleanText, uniqueStrings } from './text.mjs';

const clone = (value) => (value === undefined ? undefined : structuredClone(value));
const isEmpty = (value) =>
  value == null || value === '' || (Array.isArray(value) && value.length === 0);

export function createEntry(work) {
  const provider = IDENTITY_PROVIDER[work.kind];
  return {
    id: work.id,
    status: 'partial',
    metadata: {},
    baseMetadata: {},
    sources: [],
    inferredFields: [],
    confidence: 'low',
    identity: {
      provider,
      externalId: providerExternalId(work),
      matched: false,
      ...(work.kind === 'series' ? { seasonNumber: work.seasonNumber } : {}),
    },
    relations: [],
    warnings: [],
    errors: [],
    unmappedTerms: [],
    tagScores: {},
    showTagScores: {},
  };
}

export function setMetadata(entry, work, field, value, options = {}) {
  if (isEmpty(value) && (!options.allowEmpty || isEmpty(work.metadata?.[field]))) return;
  if (!(field in entry.baseMetadata)) {
    entry.baseMetadata[field] = clone(work.metadata?.[field] ?? null);
  }
  entry.metadata[field] = clone(value);
  if (options.inferred && !entry.inferredFields.includes(field)) entry.inferredFields.push(field);
}

export function addSource(entry, url, fields) {
  const existing = entry.sources.find((source) => source.url === url);
  if (existing) existing.fields = uniqueStrings([...existing.fields, ...fields]);
  else entry.sources.push({ url, fields: uniqueStrings(fields) });
}

export function addRelation(entry, relation) {
  const key = (value) =>
    `${value.fromId}|${value.toId}|${value.type}|${value.confidence}|${value.source}`;
  if (!entry.relations.some((existing) => key(existing) === key(relation))) {
    entry.relations.push(relation);
  }
}

export function applyTerms(entry, work, terms, vocabulary, options = {}) {
  const directFields = options.directFields ?? new Set();
  const tagOrder = new Map((entry.metadata.tags ?? []).map((tag, index) => [tag, index]));
  let position = Array.isArray(terms) ? terms.length : 0;
  for (const [index, raw] of (terms ?? []).entries()) {
    const term = typeof raw === 'string' ? { name: raw } : raw;
    const name = cleanText(term?.name);
    if (!name || term.spoiler || vocabulary.isSpoiler(name) || vocabulary.isExcluded(name))
      continue;
    const resolved = vocabulary.resolve(name, work.kind);
    const matches = resolved.filter(
      (match) =>
        (!options.includeFields || options.includeFields.has(match.field)) &&
        !options.excludeFields?.has(match.field),
    );
    if (!matches.length) {
      if (!resolved.length) entry.unmappedTerms.push(name);
      continue;
    }
    const score = Number.isFinite(term.rank)
      ? Math.max(0, Math.min(100, term.rank))
      : Math.max(0, 100 - index);
    for (const match of matches) {
      const inferred = match.field !== 'tags' && (!match.direct || !directFields.has(match.field));
      if (match.field === 'tags') {
        if (!tagOrder.has(match.value)) tagOrder.set(match.value, position--);
        entry.tagScores[match.value] = Math.max(entry.tagScores[match.value] ?? 0, score);
      } else if (match.field === 'pacing') {
        if (entry.metadata.pacing && entry.metadata.pacing !== match.value) {
          entry.warnings.push(`Conflicting pacing terms; kept ${entry.metadata.pacing}`);
        } else {
          setMetadata(entry, work, 'pacing', match.value, { inferred });
        }
      } else {
        const values = uniqueStrings([...(entry.metadata[match.field] ?? []), match.value]);
        setMetadata(entry, work, match.field, values, { inferred });
      }
    }
  }
  entry.unmappedTerms = uniqueStrings(entry.unmappedTerms).slice(0, 200);
  entry.warnings = uniqueStrings(entry.warnings);
  if (tagOrder.size || options.allowEmptyTags) {
    const tags = [...tagOrder.keys()].sort(
      (a, b) =>
        (entry.tagScores[b] ?? 0) - (entry.tagScores[a] ?? 0) || tagOrder.get(a) - tagOrder.get(b),
    );
    setMetadata(entry, work, 'tags', tags, { allowEmpty: options.allowEmptyTags });
  }
}

export function finalizeEntry(entry, _work) {
  const changed = changedFields(entry);
  const hasMetadata = Object.keys(entry.metadata).length > 0;
  entry.warnings = uniqueStrings(entry.warnings);
  entry.errors = uniqueStrings(entry.errors);
  entry.inferredFields = uniqueStrings(entry.inferredFields);

  if (!entry.sources.length && entry.errors.length) entry.status = 'error';
  else if (!entry.identity.matched) entry.status = 'unverified';
  else if (entry.errors.length || !hasMetadata) entry.status = 'partial';
  else if (changed.length) entry.status = 'enriched';
  else entry.status = 'already_complete';

  if (entry.status === 'error' || entry.status === 'unverified') {
    entry.metadata = {};
    entry.baseMetadata = {};
    entry.tagScores = {};
    entry.showTagScores = {};
    entry.relations = [];
    entry.inferredFields = [];
  }
  if (entry.status === 'partial' && !entry.errors.length && !entry.warnings.length) {
    entry.warnings.push('No reliable enrichment was found');
  }
  if (entry.status === 'error' || entry.status === 'unverified' || entry.status === 'partial') {
    entry.confidence = 'low';
  } else if (entry.inferredFields.length || entry.warnings.length) {
    entry.confidence = 'medium';
  } else {
    entry.confidence = 'high';
  }
  return entry;
}

export function sameMetadata(left, right) {
  return isDeepStrictEqual(left ?? null, right ?? null);
}
