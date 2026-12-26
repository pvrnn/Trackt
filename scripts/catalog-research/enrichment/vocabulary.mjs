import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ENRICHMENT_DIR } from './config.mjs';
import { cleanText, termKey } from './text.mjs';

export const DEFAULT_VOCABULARY_PATH = resolve(ENRICHMENT_DIR, 'vocabulary.json');
export const GAME_ONLY_FIELDS = new Set([
  'gameplayMechanics',
  'gameModes',
  'cameraPerspectives',
  'worldStructures',
]);

export class Vocabulary {
  constructor(data) {
    this.data = data;
    this.indexes = new Map();
    for (const [field, entries] of Object.entries(data.fields)) {
      const index = new Map();
      for (const [canonical, definition] of Object.entries(entries)) {
        index.set(termKey(canonical), canonical);
        for (const alias of definition.aliases ?? []) index.set(termKey(alias), canonical);
      }
      this.indexes.set(field, index);
    }
    this.excluded = new Set(data.excludedTerms.map(termKey));
    this.routeFields = new Set(data.routeFields);
    this.spoilers = data.spoilerPatterns.map((source) => new RegExp(source, 'i'));
  }

  canonical(field, value) {
    return this.indexes.get(field)?.get(termKey(value)) ?? null;
  }

  isCanonical(field, value) {
    return typeof value === 'string' && this.canonical(field, value) === value;
  }

  isSpoiler(value) {
    const text = cleanText(value);
    return this.spoilers.some((pattern) => pattern.test(text));
  }

  isExcluded(value) {
    return this.excluded.has(termKey(value));
  }

  resolve(value, kind) {
    const key = termKey(value);
    if (!key || this.excluded.has(key) || this.isSpoiler(value)) return [];
    const matches = [];
    for (const [field, index] of this.indexes) {
      if (GAME_ONLY_FIELDS.has(field) && kind !== 'game') continue;
      const canonical = index.get(key);
      if (canonical) matches.push({ field, value: canonical, direct: true });
    }
    const routed = matches.some((match) => this.routeFields.has(match.field));
    const filtered = routed ? matches.filter((match) => match.field !== 'tags') : matches;
    for (const match of [...filtered]) {
      if (match.field !== 'tags') continue;
      const effects = this.data.tagEffects[match.value] ?? {};
      for (const [field, raw] of Object.entries(effects)) {
        for (const effect of Array.isArray(raw) ? raw : [raw]) {
          const canonical = this.canonical(field, effect);
          if (canonical) filtered.push({ field, value: canonical, direct: false });
        }
      }
    }
    const seen = new Set();
    return filtered.filter((match) => {
      const key = `${match.field}\0${match.value}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
}

export function findVocabularyProblems(data) {
  const problems = [];
  const indexes = new Map();
  for (const [field, entries] of Object.entries(data.fields)) {
    const index = new Map();
    for (const [canonical, definition] of Object.entries(entries)) {
      for (const raw of [canonical, ...(definition.aliases ?? [])]) {
        const key = termKey(raw);
        if (!index.has(key)) index.set(key, new Set());
        index.get(key).add(canonical);
      }
    }
    for (const [key, values] of index) {
      if (values.size > 1)
        problems.push(`Alias collision in ${field}: ${key} -> ${[...values].join(', ')}`);
    }
    indexes.set(field, new Map([...index].map(([key, values]) => [key, [...values][0]])));
  }
  for (const [tag, effects] of Object.entries(data.tagEffects ?? {})) {
    if (indexes.get('tags')?.get(termKey(tag)) !== tag)
      problems.push(`Unknown tag effect source: ${tag}`);
    for (const [field, raw] of Object.entries(effects)) {
      for (const value of Array.isArray(raw) ? raw : [raw]) {
        if (indexes.get(field)?.get(termKey(value)) !== value) {
          problems.push(`Unknown tag effect in ${tag}: ${field}.${value}`);
        }
      }
    }
  }
  const vocabulary = new Vocabulary(data);
  const kinds = ['movie', 'series', 'anime', 'manga', 'webtoon', 'game'];
  for (const [tag, effects] of Object.entries(data.tagEffects ?? {})) {
    for (const value of effects.tags ?? []) {
      if (indexes.get('tags')?.get(termKey(value)) !== value) continue;
      const invalidKinds = kinds.filter(
        (kind) =>
          !vocabulary
            .resolve(value, kind)
            .some((match) => match.field === 'tags' && match.value === value),
      );
      if (invalidKinds.length) {
        problems.push(`Routed tag effect in ${tag}: tags.${value} (${invalidKinds.join(', ')})`);
      }
    }
  }
  return problems;
}

export function loadVocabulary(path = DEFAULT_VOCABULARY_PATH) {
  return new Vocabulary(JSON.parse(readFileSync(path, 'utf8')));
}
