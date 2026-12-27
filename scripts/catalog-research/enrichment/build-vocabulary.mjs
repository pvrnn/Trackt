import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { format, resolveConfig } from 'prettier';
import { DEFAULT_SEED_DIR, ENRICHMENT_DIR } from './config.mjs';
import { termKey } from './text.mjs';
import {
  ADDITIONAL_TAGS,
  AUDIENCES,
  CAMERA_ALIASES,
  CAMERA_PERSPECTIVES,
  DEMOGRAPHIC_ALIASES,
  DEMOGRAPHICS,
  EXCLUDED_TERMS,
  GAME_MODE_ALIASES,
  GAME_MODES,
  GAMEPLAY_ALIASES,
  GAMEPLAY_MECHANICS,
  MOOD_ALIASES,
  MOODS,
  PACING,
  PACING_ALIASES,
  PILOT_CAMERA_ALIASES,
  PILOT_EXCLUDED,
  PILOT_GAMEPLAY,
  PILOT_GAMEPLAY_ALIASES,
  PILOT_GAME_MODE_ALIASES,
  PILOT_MOODS,
  PILOT_MOOD_ALIASES,
  PILOT_PRODUCTION_ALIASES,
  PILOT_PRODUCTION_TECHNIQUES,
  PILOT_SETTINGS,
  PILOT_SETTINGS_ALIASES,
  PILOT_TAGS,
  PILOT_TAG_ALIASES,
  PILOT_TAG_EFFECTS,
  PILOT_UNIVERSE_TYPES,
  PILOT2_TAGS,
  PILOT2_TAG_ALIASES,
  PILOT2_MOODS,
  PILOT2_MOOD_ALIASES,
  PILOT2_UNIVERSE_TYPES,
  PILOT2_GAMEPLAY,
  PILOT2_GAMEPLAY_ALIASES,
  PILOT2_GAME_MODES,
  PILOT2_GAME_MODE_ALIASES,
  PILOT2_PRODUCTION_TECHNIQUES,
  PILOT2_PRODUCTION_ALIASES,
  PILOT2_CHARACTER_PROFILE_ALIASES,
  PILOT2_CAMERA_PERSPECTIVES,
  PILOT2_CAMERA_ALIASES,
  PILOT2_EXCLUDED,
  PILOT2_TAG_EFFECTS,
  ROUTE_FIELDS,
  SETTINGS,
  SPOILER_PATTERNS,
  TAG_ALIASES,
  TAG_EFFECTS,
  UNIVERSE_TYPES,
  WORLD_STRUCTURES,
} from './vocabulary-rules.mjs';
import {
  CATALOG_CHARACTER_PROFILE,
  CATALOG_CHARACTER_PROFILE_ALIASES,
  CATALOG_CONTENT_WARNING_ALIASES,
  CATALOG_CONTENT_WARNINGS,
  CATALOG_EXCLUDED,
  CATALOG_GAME_MODE_ALIASES,
  CATALOG_GAME_MODES,
  CATALOG_GAMEPLAY,
  CATALOG_GAMEPLAY_ALIASES,
  CATALOG_GAME_WAVE,
  CATALOG_MOOD_ALIASES,
  CATALOG_MOVIE_WAVE,
  CATALOG_PRODUCTION_ALIASES,
  CATALOG_PRODUCTION_TECHNIQUES,
  CATALOG_PUBLICATION_ALIASES,
  CATALOG_PUBLICATION_FORMATS,
  CATALOG_SETTING_ALIASES,
  CATALOG_SETTINGS,
  CATALOG_SERIES_EXCLUDED,
  CATALOG_SERIES_PUBLICATION_ALIASES,
  CATALOG_SERIES_PUBLICATION_FORMATS,
  CATALOG_SERIES_SETTINGS,
  CATALOG_SERIES_SETTING_ALIASES,
  CATALOG_SERIES_TAGS,
  CATALOG_SERIES_TAG_ALIASES,
  CATALOG_SERIES_TAG_EFFECTS,
  CATALOG_TAGS,
  CATALOG_TAG_ALIASES,
  CATALOG_TAG_EFFECTS,
  CATALOG_WORLD_ALIASES,
  CATALOG_WORLD_STRUCTURES,
} from './vocabulary-catalog.mjs';
import { findVocabularyProblems } from './vocabulary.mjs';

const CONTENT_WARNINGS = [
  'Violence',
  'Gore',
  'Sexual Content',
  'Nudity',
  'Strong Language',
  'Drugs',
  'Alcohol',
  'Smoking',
  'Gambling',
  'Horror',
  'Scary',
  'Mature',
  'Torture',
  'Suicide',
  'Incest',
];

const aliasCanonical = new Map();
for (const [canonical, aliases] of [
  ...Object.entries(TAG_ALIASES),
  ...Object.entries(PILOT_TAG_ALIASES),
  ...Object.entries(PILOT2_TAG_ALIASES),
  ...Object.entries(CATALOG_TAG_ALIASES),
  ...Object.entries(CATALOG_SERIES_TAG_ALIASES),
  ...Object.entries(CATALOG_MOVIE_WAVE.tagAliases),
]) {
  aliasCanonical.set(termKey(canonical), canonical);
  for (const alias of aliases) aliasCanonical.set(termKey(alias), canonical);
}

async function existingTags(seedDir) {
  const tags = new Map();
  for (const name of ['top-anime-anilist.json', 'top-manga-anilist.json']) {
    let data;
    try {
      data = JSON.parse(await readFile(resolve(seedDir, name), 'utf8'));
    } catch {
      continue;
    }
    for (const row of data.catalog_media ?? []) {
      for (const raw of row.metadata?.tags ?? []) {
        const canonical = aliasCanonical.get(termKey(raw)) ?? raw;
        if (!tags.has(canonical)) tags.set(canonical, new Set());
        tags.get(canonical).add(raw);
      }
    }
  }
  return tags;
}

function field(values, aliases = {}) {
  return Object.fromEntries(
    [...new Set(values)]
      .sort((a, b) => a.localeCompare(b))
      .map((value) => [
        value,
        { aliases: [...new Set(aliases[value] ?? [])].sort((a, b) => a.localeCompare(b)) },
      ]),
  );
}

function mergeAliases(...maps) {
  const merged = {};
  for (const map of maps) {
    for (const [value, aliases] of Object.entries(map)) {
      merged[value] = [...new Set([...(merged[value] ?? []), ...aliases])];
    }
  }
  return merged;
}

const DECADE_SETTINGS = Array.from({ length: 34 }, (_, index) => `${1870 + index * 10}s`);

async function main() {
  const argv = process.argv.slice(2);
  const seedDir = resolve(
    argv.includes('--seeds') ? argv[argv.indexOf('--seeds') + 1] : DEFAULT_SEED_DIR,
  );
  const output = resolve(
    argv.includes('--out')
      ? argv[argv.indexOf('--out') + 1]
      : resolve(ENRICHMENT_DIR, 'vocabulary.json'),
  );
  const existing = await existingTags(seedDir);
  const tagValues = [
    ...existing.keys(),
    ...ADDITIONAL_TAGS,
    ...PILOT_TAGS,
    ...PILOT2_TAGS,
    ...CATALOG_TAGS,
    ...CATALOG_SERIES_TAGS,
    ...CATALOG_MOVIE_WAVE.tags,
  ];
  const tagAliases = Object.fromEntries(
    [...new Set(tagValues)].map((value) => [
      value,
      [
        ...(TAG_ALIASES[value] ?? []),
        ...(PILOT_TAG_ALIASES[value] ?? []),
        ...(PILOT2_TAG_ALIASES[value] ?? []),
        ...(CATALOG_TAG_ALIASES[value] ?? []),
        ...(CATALOG_SERIES_TAG_ALIASES[value] ?? []),
        ...(CATALOG_MOVIE_WAVE.tagAliases[value] ?? []),
        ...(existing.get(value) ?? []),
      ],
    ]),
  );
  const vocabulary = {
    version: 5,
    fields: {
      tags: field(tagValues, tagAliases),
      moods: field(
        [...MOODS, ...PILOT_MOODS, ...PILOT2_MOODS],
        mergeAliases(MOOD_ALIASES, PILOT_MOOD_ALIASES, PILOT2_MOOD_ALIASES, CATALOG_MOOD_ALIASES),
      ),
      pacing: field(PACING, PACING_ALIASES),
      settings: field(
        [
          ...SETTINGS,
          ...PILOT_SETTINGS,
          ...DECADE_SETTINGS,
          ...CATALOG_SETTINGS,
          ...CATALOG_SERIES_SETTINGS,
          ...CATALOG_MOVIE_WAVE.settings,
        ],
        mergeAliases(
          PILOT_SETTINGS_ALIASES,
          CATALOG_SETTING_ALIASES,
          CATALOG_SERIES_SETTING_ALIASES,
          CATALOG_MOVIE_WAVE.settingAliases,
        ),
      ),
      universeTypes: field([...UNIVERSE_TYPES, ...PILOT_UNIVERSE_TYPES, ...PILOT2_UNIVERSE_TYPES]),
      demographics: field(DEMOGRAPHICS, DEMOGRAPHIC_ALIASES),
      audiences: field(AUDIENCES),
      gameplayMechanics: field(
        [
          ...GAMEPLAY_MECHANICS,
          ...PILOT_GAMEPLAY,
          ...PILOT2_GAMEPLAY,
          ...CATALOG_GAMEPLAY,
          ...CATALOG_GAME_WAVE.gameplayMechanics,
        ],
        mergeAliases(
          GAMEPLAY_ALIASES,
          PILOT_GAMEPLAY_ALIASES,
          PILOT2_GAMEPLAY_ALIASES,
          CATALOG_GAMEPLAY_ALIASES,
          CATALOG_GAME_WAVE.gameplayAliases,
        ),
      ),
      gameModes: field(
        [...GAME_MODES, ...PILOT2_GAME_MODES, ...CATALOG_GAME_MODES],
        mergeAliases(
          GAME_MODE_ALIASES,
          PILOT_GAME_MODE_ALIASES,
          PILOT2_GAME_MODE_ALIASES,
          CATALOG_GAME_MODE_ALIASES,
        ),
      ),
      cameraPerspectives: field(
        [...CAMERA_PERSPECTIVES, ...PILOT2_CAMERA_PERSPECTIVES],
        mergeAliases(CAMERA_ALIASES, PILOT_CAMERA_ALIASES, PILOT2_CAMERA_ALIASES),
      ),
      worldStructures: field(
        [...WORLD_STRUCTURES, ...CATALOG_WORLD_STRUCTURES, ...CATALOG_GAME_WAVE.worldStructures],
        mergeAliases(CATALOG_WORLD_ALIASES, CATALOG_GAME_WAVE.worldAliases),
      ),
      publicationFormats: field(
        [
          ...ROUTE_FIELDS.publicationFormats,
          ...CATALOG_PUBLICATION_FORMATS,
          ...CATALOG_SERIES_PUBLICATION_FORMATS,
          ...CATALOG_MOVIE_WAVE.publicationFormats,
        ],
        mergeAliases(
          CATALOG_PUBLICATION_ALIASES,
          CATALOG_SERIES_PUBLICATION_ALIASES,
          CATALOG_MOVIE_WAVE.publicationAliases,
        ),
      ),
      productionTechniques: field(
        [
          ...ROUTE_FIELDS.productionTechniques,
          ...PILOT_PRODUCTION_TECHNIQUES,
          ...PILOT2_PRODUCTION_TECHNIQUES,
          ...CATALOG_PRODUCTION_TECHNIQUES,
          ...CATALOG_MOVIE_WAVE.productionTechniques,
          ...CATALOG_GAME_WAVE.productionTechniques,
        ],
        mergeAliases(
          PILOT_PRODUCTION_ALIASES,
          PILOT2_PRODUCTION_ALIASES,
          CATALOG_PRODUCTION_ALIASES,
          CATALOG_MOVIE_WAVE.productionAliases,
          CATALOG_GAME_WAVE.productionAliases,
        ),
      ),
      characterProfile: field(
        [
          ...ROUTE_FIELDS.characterProfile,
          ...CATALOG_CHARACTER_PROFILE,
          ...CATALOG_GAME_WAVE.characterProfile,
        ],
        mergeAliases(
          PILOT2_CHARACTER_PROFILE_ALIASES,
          CATALOG_CHARACTER_PROFILE_ALIASES,
          CATALOG_GAME_WAVE.characterAliases,
        ),
      ),
      contentWarnings: field(
        [...CONTENT_WARNINGS, ...CATALOG_CONTENT_WARNINGS, ...CATALOG_MOVIE_WAVE.contentWarnings],
        mergeAliases(CATALOG_CONTENT_WARNING_ALIASES, CATALOG_MOVIE_WAVE.contentWarningAliases),
      ),
    },
    routeFields: Object.keys(ROUTE_FIELDS),
    excludedTerms: [
      ...EXCLUDED_TERMS,
      ...PILOT_EXCLUDED,
      ...PILOT2_EXCLUDED,
      ...CATALOG_EXCLUDED,
      ...CATALOG_SERIES_EXCLUDED,
      ...CATALOG_MOVIE_WAVE.excluded,
      ...CATALOG_GAME_WAVE.excluded,
    ],
    spoilerPatterns: SPOILER_PATTERNS.map((pattern) => pattern.source),
    tagEffects: {
      ...TAG_EFFECTS,
      ...PILOT_TAG_EFFECTS,
      ...PILOT2_TAG_EFFECTS,
      ...CATALOG_TAG_EFFECTS,
      ...CATALOG_SERIES_TAG_EFFECTS,
      ...CATALOG_MOVIE_WAVE.tagEffects,
    },
  };
  const problems = findVocabularyProblems(vocabulary);
  if (problems.length) throw new Error(`Invalid vocabulary:\n${problems.join('\n')}`);
  const serialized = `${JSON.stringify(vocabulary, null, 2)}\n`;
  const config = await resolveConfig(output);
  await writeFile(output, await format(serialized, { ...config, filepath: output }));
  console.log(`Wrote ${output}: ${Object.keys(vocabulary.fields.tags).length} canonical tags`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
