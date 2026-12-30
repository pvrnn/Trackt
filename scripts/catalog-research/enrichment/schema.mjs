import { isDeepStrictEqual } from 'node:util';
import { isUuid, providerExternalId } from './canonical.mjs';
import { IDENTITY_PROVIDER, RELATION_TYPES } from './config.mjs';
import { cleanText, personKey, termKey, uniqueStrings } from './text.mjs';

export const STATUSES = ['enriched', 'already_complete', 'partial', 'unverified', 'error'];
export const CONFIDENCE_LEVELS = ['high', 'medium', 'low'];

export const CATEGORICAL_LIST_FIELDS = [
  'tags',
  'showTags',
  'moods',
  'showMoods',
  'settings',
  'showSettings',
  'universeTypes',
  'showUniverseTypes',
  'demographics',
  'audiences',
  'gameplayMechanics',
  'gameModes',
  'cameraPerspectives',
  'worldStructures',
  'publicationFormats',
  'showPublicationFormats',
  'productionTechniques',
  'characterProfile',
  'contentWarnings',
];

export const NAME_LIST_FIELDS = [
  'universes',
  'directors',
  'writers',
  'creators',
  'authors',
  'studios',
  'developers',
  'publishers',
  'composers',
  'networks',
  'originCountry',
  'spokenLanguages',
];

export const ID_LIST_FIELDS = ['recommendations', 'showRecommendations'];
export const SCALAR_FIELDS = new Set([
  'pacing',
  'showPacing',
  'originalLanguage',
  'runtime',
  'episodeRuntime',
  'duration',
  'volumes',
  'releaseDate',
  'airDate',
  'startDate',
  'endDate',
  'source',
  'country',
  'format',
  'igdbUrl',
]);
export const OBJECT_FIELDS = new Set(['collection', 'franchise']);
export const OBJECT_LIST_FIELDS = new Set(['credits', 'contentRatings']);
export const LIST_FIELDS = new Set([
  ...CATEGORICAL_LIST_FIELDS,
  ...NAME_LIST_FIELDS,
  ...ID_LIST_FIELDS,
  ...OBJECT_LIST_FIELDS,
]);
export const METADATA_FIELDS = new Set([...LIST_FIELDS, ...SCALAR_FIELDS, ...OBJECT_FIELDS]);
export const MERGE_LIST_FIELDS = new Set(LIST_FIELDS);
export const SHOW_FIELD_TARGETS = {
  showTags: 'tags',
  showMoods: 'moods',
  showSettings: 'settings',
  showUniverseTypes: 'universeTypes',
  showPacing: 'pacing',
  showPublicationFormats: 'publicationFormats',
};
export const vocabularyFieldFor = (field) => SHOW_FIELD_TARGETS[field] ?? field;

export const CREDIT_ROLES = new Set([
  'Cast',
  'Director',
  'Writer',
  'Screenplay',
  'Story',
  'Music',
  'Composer',
  'Creator',
  'Original Creator',
  'Original Story',
  'Series Composition',
  'Script',
  'Character Design',
  'Art',
  'Story & Art',
  'Voice Actor',
  'Developer',
  'Publisher',
  'Producer',
  'Production',
  'Author',
  'Illustrator',
  'Studio',
  'Other',
]);

const HTTP_URL = /^https?:\/\/\S+$/i;
const DATE = /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/;
const NON_NEGATIVE_INTEGER_FIELDS = new Set(['runtime', 'episodeRuntime', 'duration', 'volumes']);

function isText(value) {
  return typeof value === 'string' && cleanText(value).length > 0;
}

function isHttpUrl(value) {
  if (typeof value !== 'string' || !HTTP_URL.test(value)) return false;
  try {
    const url = new URL(value);
    return !['api_key', 'token', 'access_token', 'client_secret', 'authorization'].some((key) =>
      url.searchParams.has(key),
    );
  } catch {
    return false;
  }
}

function validateStringList(field, value, errors, at) {
  if (!Array.isArray(value) || value.some((item) => !isText(item))) {
    errors.push(`${at} must be an array of non-empty strings`);
    return;
  }
  const cleaned = value.map(cleanText);
  const key = NAME_LIST_FIELDS.includes(field) ? personKey : termKey;
  if (new Set(cleaned.map(key)).size !== cleaned.length) {
    errors.push(`${at} contains duplicates or spelling variants`);
  }
  if (field === 'originCountry' && cleaned.some((item) => !/^[A-Z]{2}$/.test(item))) {
    errors.push(`${at} must contain ISO 3166-1 alpha-2 country codes`);
  }
}

function validateCredit(credit, index, errors) {
  const at = `metadata.credits[${index}]`;
  if (!credit || typeof credit !== 'object' || Array.isArray(credit)) {
    errors.push(`${at} must be an object`);
    return;
  }
  if (!isText(credit.name)) errors.push(`${at}.name is required`);
  if (!isText(credit.role) || !CREDIT_ROLES.has(credit.role)) {
    errors.push(`${at}.role must be a controlled English role`);
  }
  if (credit.provider !== undefined && !['tmdb', 'anilist', 'igdb'].includes(credit.provider)) {
    errors.push(`${at}.provider is invalid`);
  }
  if (
    credit.providerId !== undefined &&
    !(
      (typeof credit.providerId === 'string' && isText(credit.providerId)) ||
      Number.isInteger(credit.providerId)
    )
  ) {
    errors.push(`${at}.providerId must be a string or integer`);
  }
  if (credit.order !== undefined && (!Number.isInteger(credit.order) || credit.order < 0)) {
    errors.push(`${at}.order must be a non-negative integer`);
  }
  if (credit.provider === 'tmdb' && credit.role === 'Cast' && credit.order === undefined) {
    errors.push(`${at}.order is required for TMDB cast credits`);
  }
  for (const key of ['character', 'job', 'department']) {
    if (credit[key] !== undefined && !isText(credit[key])) errors.push(`${at}.${key} must be text`);
  }
  if (
    credit.characterId !== undefined &&
    !(
      (typeof credit.characterId === 'string' && isText(credit.characterId)) ||
      Number.isInteger(credit.characterId)
    )
  ) {
    errors.push(`${at}.characterId must be a string or integer`);
  }
}

function validateContentRating(rating, index, errors) {
  const at = `metadata.contentRatings[${index}]`;
  if (
    !rating ||
    !isText(rating.country) ||
    !/^[A-Z]{2}$/.test(rating.country) ||
    !isText(rating.rating)
  ) {
    errors.push(`${at} must have an ISO country and a non-empty rating`);
  }
}

export function validateMetadata(
  metadata,
  kind,
  vocabulary,
  errors,
  at = 'metadata',
  workId = null,
) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    errors.push(`${at} must be an object`);
    return;
  }
  for (const [field, value] of Object.entries(metadata)) {
    const path = `${at}.${field}`;
    if (!METADATA_FIELDS.has(field)) {
      errors.push(`${path} is not an allowed enrichment field`);
      continue;
    }
    if (CATEGORICAL_LIST_FIELDS.includes(field)) {
      validateStringList(field, value, errors, path);
      if (!Array.isArray(value)) continue;
      const vocabularyField = vocabularyFieldFor(field);
      for (const item of value) {
        if (!vocabulary.isCanonical(vocabularyField, item))
          errors.push(`${path} has uncontrolled value ${item}`);
        if (vocabulary.isSpoiler(item)) errors.push(`${path} contains a spoiler: ${item}`);
      }
      if (field === 'tags' || field === 'showTags') {
        for (const item of value) {
          if (
            !vocabulary
              .resolve(item, kind)
              .some((match) => match.field === 'tags' && match.value === item)
          ) {
            errors.push(`${path} contains a routed, excluded or non-theme value: ${item}`);
          }
        }
      }
    } else if (NAME_LIST_FIELDS.includes(field) || ID_LIST_FIELDS.includes(field)) {
      validateStringList(field, value, errors, path);
      if (ID_LIST_FIELDS.includes(field) && Array.isArray(value)) {
        for (const id of value) {
          if (!isUuid(id)) errors.push(`${path} contains a non-UUID value`);
          if (workId && id === workId) errors.push(`${path} cannot recommend the work itself`);
        }
      }
    } else if (field === 'credits' && Array.isArray(value)) {
      value.forEach((credit, index) => validateCredit(credit, index, errors));
    } else if (field === 'contentRatings' && Array.isArray(value)) {
      value.forEach((rating, index) => validateContentRating(rating, index, errors));
    } else if (OBJECT_LIST_FIELDS.has(field) && !Array.isArray(value)) {
      errors.push(`${path} must be an array`);
    } else if (SCALAR_FIELDS.has(field)) {
      if (NON_NEGATIVE_INTEGER_FIELDS.has(field)) {
        if (!Number.isInteger(value) || value < 0)
          errors.push(`${path} must be a non-negative integer`);
      } else if (['releaseDate', 'airDate', 'startDate', 'endDate'].includes(field)) {
        if (typeof value !== 'string' || !DATE.test(value))
          errors.push(`${path} must be a partial ISO date`);
      } else if (field === 'pacing' || field === 'showPacing') {
        if (!vocabulary.isCanonical(vocabularyFieldFor(field), value))
          errors.push(`${path} has uncontrolled pacing`);
      } else if (field === 'igdbUrl') {
        if (!isHttpUrl(value)) errors.push(`${path} must be a safe http(s) URL`);
      } else if (!isText(value)) {
        errors.push(`${path} must be non-empty text`);
      }
    } else if (OBJECT_FIELDS.has(field)) {
      if (!value || typeof value !== 'object' || Array.isArray(value) || !isText(value.name)) {
        errors.push(`${path} must be an object with a name`);
      }
      if (value?.id !== undefined && !(isText(value.id) || Number.isInteger(value.id))) {
        errors.push(`${path}.id must be text or an integer`);
      }
      if (value?.provider !== undefined && !['tmdb', 'anilist', 'igdb'].includes(value.provider)) {
        errors.push(`${path}.provider is invalid`);
      }
    }
  }
}

export function validateEntry(entry, work, vocabulary) {
  const errors = [];
  if (!entry || typeof entry !== 'object' || Array.isArray(entry))
    return ['entry must be an object'];
  if (entry.id !== work.id) errors.push(`id must be ${work.id}`);
  if (!STATUSES.includes(entry.status)) errors.push(`invalid status ${entry.status}`);
  if (!CONFIDENCE_LEVELS.includes(entry.confidence))
    errors.push(`invalid confidence ${entry.confidence}`);
  validateMetadata(entry.metadata, work.kind, vocabulary, errors, 'metadata', work.id);
  if (
    !entry.baseMetadata ||
    typeof entry.baseMetadata !== 'object' ||
    Array.isArray(entry.baseMetadata)
  ) {
    errors.push('baseMetadata must be an object');
  } else {
    for (const field of Object.keys(entry.metadata ?? {})) {
      if (!(field in entry.baseMetadata))
        errors.push(`baseMetadata.${field} is required for replay`);
    }
    for (const field of Object.keys(entry.baseMetadata)) {
      if (!METADATA_FIELDS.has(field))
        errors.push(`baseMetadata.${field} is not an allowed enrichment field`);
    }
  }

  const identity = entry.identity;
  const provider = IDENTITY_PROVIDER[work.kind];
  if (
    !identity ||
    identity.provider !== provider ||
    identity.externalId !== providerExternalId(work)
  ) {
    errors.push('identity does not match the work provider id');
  } else {
    if (typeof identity.matched !== 'boolean') errors.push('identity.matched must be boolean');
    if (work.kind === 'series' && identity.seasonNumber !== work.seasonNumber) {
      errors.push('identity.seasonNumber does not match the season row');
    }
  }
  if (
    ['enriched', 'already_complete', 'partial'].includes(entry.status) &&
    identity?.matched !== true
  ) {
    errors.push(`${entry.status} requires a verified provider identity`);
  }
  if (['unverified', 'error'].includes(entry.status) && Object.keys(entry.metadata ?? {}).length) {
    errors.push(`${entry.status} cannot carry metadata`);
  }

  if (!Array.isArray(entry.sources)) {
    errors.push('sources must be an array');
  } else {
    entry.sources.forEach((source, index) => {
      if (
        !source ||
        !isHttpUrl(source.url) ||
        !Array.isArray(source.fields) ||
        !source.fields.length ||
        source.fields.some((field) => !isText(field))
      ) {
        errors.push(`sources[${index}] must have a safe URL and at least one field`);
      }
    });
  }
  if (
    ['enriched', 'already_complete', 'partial'].includes(entry.status) &&
    !entry.sources?.length
  ) {
    errors.push(`${entry.status} requires at least one consulted source`);
  }

  for (const field of ['inferredFields', 'warnings', 'errors', 'unmappedTerms']) {
    if (
      entry[field] !== undefined &&
      (!Array.isArray(entry[field]) || entry[field].some((item) => !isText(item)))
    ) {
      errors.push(`${field} must be an array of non-empty strings`);
    }
  }
  for (const field of entry.inferredFields ?? []) {
    if (!METADATA_FIELDS.has(field)) errors.push(`inferredFields names an unknown field ${field}`);
    if (!(field in (entry.metadata ?? {})))
      errors.push(`inferredFields.${field} is absent from metadata`);
  }
  if (entry.status === 'partial' && !entry.errors?.length && !entry.warnings?.length) {
    errors.push('partial requires an error or warning explaining the missing data');
  }

  for (const [field, scoreField] of [
    ['tags', 'tagScores'],
    ['showTags', 'showTagScores'],
  ]) {
    const tags = entry.metadata?.[field] ?? [];
    const scores = entry[scoreField];
    if (!tags.length) continue;
    if (!scores || typeof scores !== 'object' || Array.isArray(scores)) {
      errors.push(`${scoreField} is required when ${field} are present`);
      continue;
    }
    let previous = Infinity;
    for (const tag of tags) {
      const score = scores[tag];
      if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 100) {
        errors.push(`${scoreField}.${tag} must be between 0 and 100`);
        continue;
      }
      if (score > previous) errors.push(`${field} must be sorted by descending ${scoreField}`);
      previous = score;
    }
  }
  if (!Array.isArray(entry.relations)) {
    errors.push('relations must be an array');
  } else {
    entry.relations.forEach((relation, index) => {
      const at = `relations[${index}]`;
      if (
        !relation ||
        !isUuid(relation.fromId) ||
        !isUuid(relation.toId) ||
        relation.fromId === relation.toId
      ) {
        errors.push(`${at} must have two different canonical UUID endpoints`);
      }
      if (!RELATION_TYPES.includes(relation.type)) errors.push(`${at}.type is invalid`);
      if (!CONFIDENCE_LEVELS.includes(relation.confidence))
        errors.push(`${at}.confidence is invalid`);
      if (!isHttpUrl(relation.source)) errors.push(`${at}.source must be a safe URL`);
    });
  }

  const changed = Object.keys(entry.metadata ?? {}).filter(
    (field) => !isDeepStrictEqual(entry.metadata[field], entry.baseMetadata?.[field] ?? null),
  );
  if (entry.status === 'enriched' && !changed.length)
    errors.push('enriched has no change from baseMetadata');
  if (entry.status === 'already_complete' && changed.length) {
    errors.push('already_complete cannot change baseMetadata');
  }
  return errors;
}

export function changedFields(entry) {
  return Object.keys(entry.metadata ?? {}).filter(
    (field) => !isDeepStrictEqual(entry.metadata[field], entry.baseMetadata?.[field] ?? null),
  );
}

export function normalizeNameList(value) {
  return uniqueStrings(value);
}
