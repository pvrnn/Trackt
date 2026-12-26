import {
  addRelation,
  addSource,
  applyTerms,
  createEntry,
  finalizeEntry,
  setMetadata,
} from '../entry.mjs';
import { mapLimit, readCache, writeCache } from '../http.mjs';
import { validateEntry } from '../schema.mjs';
import { cleanText, personKey, termKey, uniqueNames, uniqueStrings } from '../text.mjs';
import { createIgdbMcpClient, IGDB_MCP_URL } from './igdb-mcp.mjs';

const GAME_CACHE = 'igdb:game-enrichment-v1';
const ENTITY_CACHE = 'igdb:entity-enrichment-v1';
const GAME_FIELDS = [
  'id',
  'name',
  'slug',
  'summary',
  'url',
  'first_release_date',
  'total_rating',
  'total_rating_count',
  'genres',
  'themes',
  'keywords',
  'game_modes',
  'player_perspectives',
  'involved_companies',
  'similar_games',
  'franchises',
  'franchise',
  'collection',
  'parent_game',
  'version_parent',
  'remakes',
  'remasters',
  'expansions',
  'dlcs',
  'standalone_expansions',
  'age_ratings',
  'platforms',
];
const ENTITY_FIELDS = {
  genre: ['id', 'name', 'slug'],
  theme: ['id', 'name', 'slug'],
  keyword: ['id', 'name', 'slug'],
  game_mode: ['id', 'name', 'slug'],
  player_perspective: ['id', 'name', 'slug'],
  involved_company: ['id', 'company', 'developer', 'publisher', 'porting', 'supporting'],
  company: ['id', 'name', 'slug', 'country'],
  franchise: ['id', 'name'],
  collection: ['id', 'name'],
  age_rating: ['id', 'game', 'category', 'rating', 'content_descriptions'],
  age_rating_category: ['id', 'name', 'rating'],
};
const THEME_EXCLUDED_FIELDS = new Set(['gameModes', 'cameraPerspectives']);
const KEYWORD_FIELDS = new Set([
  'gameplayMechanics',
  'worldStructures',
  'productionTechniques',
  'characterProfile',
  'contentWarnings',
]);
const IGDB_IGNORED_KEYWORD_PATTERNS = [
  /^fan translation\s*-/i,
  /^previously on\s*-/i,
  /^steam\b/i,
  /^playstation\b/i,
  /^xbox\b/i,
  /^wii\b/i,
  /^nintendo\b/i,
  /^virtual console$/i,
  /^games on demand$/i,
  /^retroachievements$/i,
  /^digital distribution$/i,
  /^original soundtrack release$/i,
  /^greatest hits$/i,
  /^downloadable content$/i,
  /^platform exclusive$/i,
  /^free-to-play$/i,
  /^tie-in$/i,
  /^high definition graphics$/i,
  /^\d+\s*fps\b/i,
  /^bink video$/i,
  /^achievements$/i,
  /^difficulty level$/i,
];
const ignoredIgdbKeyword = (name) =>
  IGDB_IGNORED_KEYWORD_PATTERNS.some((pattern) => pattern.test(name));
const BOARD_COUNTRIES = {
  ESRB: 'US',
  USK: 'DE',
  CERO: 'JP',
  ACB: 'AU',
  CLASSIND: 'BR',
  CLASS_IND: 'BR',
};

const idOf = (value) => (typeof value === 'object' && value !== null ? value.id : value);
const idsOf = (rows, field) =>
  uniqueStrings(
    (rows ?? []).flatMap((row) => {
      const value = row?.[field];
      return (Array.isArray(value) ? value : [value])
        .map(idOf)
        .filter((id) => id != null)
        .map(String);
    }),
  );
const yearOf = (value) => {
  const date = isoDate(value);
  return date ? Number(date.slice(0, 4)) : null;
};

function isoDate(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number' || /^\d{10,13}$/.test(String(value))) {
    const numeric = Number(value);
    const date = new Date(numeric < 1_000_000_000_000 ? numeric * 1000 : numeric);
    return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
  }
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value));
  return match?.[1] ?? null;
}

function schemaArguments(tool, entity) {
  const schema = tool?.inputSchema ?? {};
  const properties = schema.properties ?? {};
  const key = ['entity', 'entity_name', 'entityName', 'name', 'type'].find(
    (candidate) => candidate in properties,
  );
  if (key) return { [key]: entity };
  if ((schema.required ?? []).length) return null;
  return {};
}

function fieldsFromSchema(value, depth = 0) {
  if (!value || depth > 5 || typeof value !== 'object') return null;
  for (const key of ['fields', 'properties']) {
    const candidate = value[key];
    if (Array.isArray(candidate)) {
      const fields = candidate.flatMap((field) => {
        if (typeof field === 'string') return [field];
        if (typeof field?.name === 'string') return [field.name];
        return [];
      });
      if (fields.length) return new Set(fields);
    }
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
      const fields = Object.keys(candidate);
      if (fields.length) return new Set(fields);
    }
  }
  for (const nested of Object.values(value)) {
    const fields = fieldsFromSchema(nested, depth + 1);
    if (fields) return fields;
  }
  return null;
}

function mergeCredits(fresh, existing) {
  const merged = [];
  const positions = new Map();
  for (const credit of [...fresh, ...(existing ?? [])]) {
    if (!credit?.name || !credit?.role) continue;
    const key = `${credit.role}\0${personKey(credit.name)}`;
    if (positions.has(key)) {
      const at = positions.get(key);
      merged[at] = { ...merged[at], ...credit };
    } else {
      positions.set(key, merged.length);
      merged.push({ ...credit });
    }
  }
  return merged;
}

function union(entry, work, field, fresh, options = {}) {
  setMetadata(
    entry,
    work,
    field,
    uniqueNames([...fresh, ...(work.metadata?.[field] ?? [])]),
    options,
  );
}

function directTerms(entry, work, field, terms, vocabulary, inferred = false) {
  const values = [...(entry.metadata[field] ?? [])];
  for (const term of terms) {
    const canonical =
      vocabulary.canonical(field, term) ??
      vocabulary.resolve(term, work.kind).find((match) => match.field === field)?.value;
    if (canonical) values.push(canonical);
    else if (!vocabulary.isExcluded(term) && !vocabulary.isSpoiler(term))
      entry.unmappedTerms.push(term);
  }
  setMetadata(entry, work, field, uniqueStrings(values), { inferred });
}

function genreMechanics(entry, work, terms, vocabulary) {
  for (const term of terms) {
    const matches = vocabulary
      .resolve(term, work.kind)
      .filter((match) => ['gameplayMechanics', 'worldStructures'].includes(match.field));
    if (!matches.length && !vocabulary.isExcluded(term) && !vocabulary.isSpoiler(term))
      entry.unmappedTerms.push(term);
    for (const match of matches) {
      setMetadata(
        entry,
        work,
        match.field,
        uniqueStrings([...(entry.metadata[match.field] ?? []), match.value]),
        { inferred: true },
      );
    }
  }
}

const IGDB_SOURCE_KEYWORDS = new Map(
  Object.entries({
    'based on - board game': 'board game',
    'based on - comics': 'comic book',
    'based on - comic': 'comic book',
    'based on - novel': 'novel',
    'based on - book': 'novel',
    'based on - film': 'film',
    'based on - movie': 'film',
    'based on - tv': 'television series',
    'based on - anime': 'anime',
    'based on - manga': 'manga',
    'based on - visual novel': 'visual novel',
    'based on - tabletop': 'tabletop game',
  }).map(([keyword, source]) => [termKey(keyword), source]),
);

function igdbSource(keyword) {
  return IGDB_SOURCE_KEYWORDS.get(termKey(keyword)) ?? null;
}

function related(fromId, toId, confidence = 'medium') {
  return fromId < toId
    ? { fromId, toId, type: 'related', confidence, source: IGDB_MCP_URL }
    : { fromId: toId, toId: fromId, type: 'related', confidence, source: IGDB_MCP_URL };
}

function contentRatings(game, entities) {
  const ratings = [];
  let skipped = 0;
  for (const id of idsOf([game], 'age_ratings')) {
    const raw = entities.age_rating.get(id);
    if (!raw) continue;
    const categoryRow = entities.age_rating_category.get(String(idOf(raw.category)));
    const rawCategory =
      typeof raw.category === 'object'
        ? raw.category?.name
        : typeof raw.category === 'string'
          ? raw.category
          : (categoryRow?.name ?? categoryRow?.rating);
    const category = cleanText(rawCategory);
    const rating = cleanText(typeof raw.rating === 'object' ? raw.rating?.name : raw.rating);
    const board = category.toUpperCase().replace(/[^A-Z_]/g, '');
    const country = BOARD_COUNTRIES[board];
    if (!country || !rating) {
      skipped++;
      continue;
    }
    ratings.push({ country, rating });
  }
  return {
    ratings: [
      ...new Map(ratings.map((rating) => [`${rating.country}\0${rating.rating}`, rating])).values(),
    ],
    skipped,
  };
}

export function buildIgdbEntry(work, game, options) {
  const { index, vocabulary, entities } = options;
  const entry = createEntry(work);
  entry.identity.matched = String(game?.id) === String(work.externalIds.igdb);
  entry.identity.observedTitle = game?.name ?? null;
  entry.identity.observedYear = yearOf(game?.first_release_date);
  if (!entry.identity.matched) {
    entry.errors.push('IGDB id does not match the catalog identity');
    addSource(entry, IGDB_MCP_URL, ['identity']);
    return finalizeEntry(entry, work);
  }
  if (
    entry.identity.observedYear &&
    work.year &&
    Math.abs(entry.identity.observedYear - work.year) > 1
  ) {
    entry.warnings.push(`Year differs: catalog ${work.year}, IGDB ${entry.identity.observedYear}`);
  }
  addSource(entry, IGDB_MCP_URL, [
    'tags',
    'moods',
    'settings',
    'universeTypes',
    'audiences',
    'gameplayMechanics',
    'worldStructures',
    'productionTechniques',
    'characterProfile',
    'contentWarnings',
    'gameModes',
    'cameraPerspectives',
    'developers',
    'publishers',
    'credits',
    'recommendations',
    'franchise',
    'collection',
    'releaseDate',
    'contentRatings',
    'igdbUrl',
  ]);
  const namesFor = (field, entity) =>
    idsOf([game], field)
      .map((id) => cleanText(entities[entity].get(id)?.name))
      .filter(Boolean);
  const genreNames = namesFor('genres', 'genre');
  const themeNames = namesFor('themes', 'theme');
  const allKeywordNames = namesFor('keywords', 'keyword').filter(
    (name) => !ignoredIgdbKeyword(name),
  );
  const keywordNames = allKeywordNames.filter((name) => !igdbSource(name));
  const sourceValues = uniqueStrings(allKeywordNames.map(igdbSource).filter(Boolean));
  if (sourceValues.length) {
    const existingSource = cleanText(work.metadata?.source);
    setMetadata(entry, work, 'source', existingSource || sourceValues[0]);
    addSource(entry, IGDB_MCP_URL, ['source']);
    if (new Set([existingSource, ...sourceValues].filter(Boolean)).size > 1) {
      entry.warnings.push(`Conflicting source keywords; kept ${existingSource || sourceValues[0]}`);
    }
  }
  applyTerms(
    entry,
    work,
    [
      ...themeNames.map((name) => ({ name })),
      ...(work.metadata?.tags ?? []).map((name) => ({ name })),
    ],
    vocabulary,
    {
      allowEmptyTags: true,
      excludeFields: THEME_EXCLUDED_FIELDS,
    },
  );
  applyTerms(
    entry,
    work,
    keywordNames.map((name) => ({ name })),
    vocabulary,
    {
      includeFields: KEYWORD_FIELDS,
    },
  );
  genreMechanics(entry, work, genreNames, vocabulary);
  directTerms(entry, work, 'gameModes', namesFor('game_modes', 'game_mode'), vocabulary);
  directTerms(
    entry,
    work,
    'cameraPerspectives',
    namesFor('player_perspectives', 'player_perspective'),
    vocabulary,
  );
  entry.unmappedTerms = uniqueStrings(entry.unmappedTerms).slice(0, 200);

  const developers = [];
  const publishers = [];
  const companyCredits = [];
  for (const id of idsOf([game], 'involved_companies')) {
    const involved = entities.involved_company.get(id);
    if (!involved) continue;
    const companyId = String(idOf(involved.company));
    const company = entities.company.get(companyId);
    const name = cleanText(company?.name);
    if (!name) continue;
    if (involved.developer) {
      developers.push(name);
      companyCredits.push({
        role: 'Developer',
        name,
        provider: 'igdb',
        providerId: company?.id ?? companyId,
      });
    }
    if (involved.publisher) {
      publishers.push(name);
      companyCredits.push({
        role: 'Publisher',
        name,
        provider: 'igdb',
        providerId: company?.id ?? companyId,
      });
    }
  }
  union(entry, work, 'developers', developers);
  union(entry, work, 'publishers', publishers);
  setMetadata(entry, work, 'credits', mergeCredits(companyCredits, work.metadata?.credits));

  const recommendations = [];
  let missingRecommendations = 0;
  for (const id of idsOf([game], 'similar_games')) {
    const canonical = index.igdb?.[id];
    if (!canonical) missingRecommendations++;
    else if (canonical !== work.id) recommendations.push(canonical);
  }
  setMetadata(
    entry,
    work,
    'recommendations',
    uniqueStrings([...recommendations, ...(work.metadata?.recommendations ?? [])]).filter(
      (id) => id !== work.id,
    ),
  );
  if (missingRecommendations)
    entry.warnings.push(`${missingRecommendations} similar game(s) absent from catalog`);

  const franchiseId = idOf(game?.franchise ?? game?.franchises?.[0]);
  const franchise = entities.franchise.get(String(franchiseId));
  if (franchise?.name)
    setMetadata(entry, work, 'franchise', {
      id: franchise.id ?? franchiseId,
      name: cleanText(franchise.name),
      provider: 'igdb',
    });
  const collectionId = idOf(game?.collection);
  const collection = entities.collection.get(String(collectionId));
  if (collection?.name)
    setMetadata(entry, work, 'collection', {
      id: collection.id ?? collectionId,
      name: cleanText(collection.name),
      provider: 'igdb',
    });
  setMetadata(entry, work, 'releaseDate', isoDate(game?.first_release_date));
  setMetadata(
    entry,
    work,
    'igdbUrl',
    game?.url ?? (game?.slug ? `https://www.igdb.com/games/${game.slug}` : null),
  );
  const ratings = contentRatings(game, entities);
  setMetadata(entry, work, 'contentRatings', ratings.ratings);
  if (ratings.skipped)
    entry.warnings.push(
      `${ratings.skipped} age rating(s) left unknown because board or country was ambiguous`,
    );

  for (const field of [
    'parent_game',
    'version_parent',
    'expansions',
    'dlcs',
    'standalone_expansions',
    'remasters',
  ]) {
    for (const id of idsOf([game], field)) {
      const target = index.igdb?.[id];
      if (target && target !== work.id) addRelation(entry, related(work.id, target));
    }
  }
  const remakeIds = idsOf([game], 'remakes');
  if (remakeIds.length) {
    entry.relationSkips = remakeIds.map((id) => ({
      id,
      reason: 'Remake direction not verified by schema',
    }));
    entry.warnings.push(
      `${remakeIds.length} remake relation(s) skipped because their direction was not verified`,
    );
  }
  return finalizeEntry(entry, work);
}

function errorEntry(work, error) {
  const entry = createEntry(work);
  entry.errors.push(error instanceof Error ? error.message : String(error));
  return finalizeEntry(entry, work);
}

async function createRepository(options, client) {
  const { cacheDir, refresh = false, concurrency = 2, onProgress } = options;
  const fieldCache = new Map();
  const warnings = [];
  const entityMaps = new Map();
  let schemaFields = null;
  try {
    const tools = await client.listTools();
    const tool = tools.find((candidate) => candidate.name === 'get_schema');
    const args = schemaArguments(tool, 'game');
    if (tool && args) {
      const schema = await client.call('get_schema', args);
      schemaFields = fieldsFromSchema(schema);
    }
  } catch (error) {
    warnings.push(`get_schema unavailable: ${error.message}; using bounded reactive fields`);
  }
  onProgress?.(
    schemaFields
      ? `IGDB schema: ${schemaFields.size} game fields`
      : 'IGDB schema unavailable; reactive mode',
  );

  async function details(entity, ids, fields, required = ['id']) {
    let allowed = fieldCache.get(entity) ?? [...fields];
    if (schemaFields && entity === 'game')
      allowed = allowed.filter((field) => schemaFields.has(field));
    for (const field of required) {
      if (!allowed.includes(field)) allowed.push(field);
    }
    for (let attempt = 0; attempt < 30; attempt++) {
      try {
        const result = await client.call('get_details', { entity, ids, fields: allowed });
        fieldCache.set(entity, allowed);
        const rows = result?.results ?? result?.data ?? result;
        return Array.isArray(rows) ? rows : (rows?.results ?? []);
      } catch (error) {
        const match = /Field '([^']+)' not found/.exec(error.message);
        const field = match?.[1];
        if (!field || !allowed.includes(field) || required.includes(field)) throw error;
        allowed = allowed.filter((candidate) => candidate !== field);
        fieldCache.set(entity, allowed);
        warnings.push(`IGDB ${entity}: dropped unsupported field ${field}`);
        onProgress?.(warnings.at(-1));
      }
    }
    throw new Error(`IGDB ${entity}: too many unsupported fields`);
  }

  async function games(works) {
    const rows = new Map();
    const missing = [];
    await mapLimit(works, concurrency, async (work) => {
      const id = String(work.externalIds.igdb);
      if (!refresh) {
        const cached = await readCache(cacheDir, 'igdb', `${GAME_CACHE}:${id}`);
        if (cached) {
          rows.set(id, cached.body?.body ?? cached.body);
          return;
        }
      }
      missing.push(work);
    });
    for (let offset = 0; offset < missing.length; offset += 100) {
      const chunk = missing.slice(offset, offset + 100);
      const ids = chunk.map((work) => Number(work.externalIds.igdb));
      const fetched = await details('game', ids, GAME_FIELDS, ['id', 'name']);
      for (const row of fetched) {
        rows.set(String(row.id), row);
        await writeCache(cacheDir, 'igdb', `${GAME_CACHE}:${row.id}`, row, IGDB_MCP_URL);
      }
      onProgress?.(
        `IGDB games ${Math.min(offset + chunk.length, missing.length)}/${missing.length}`,
      );
    }
    return rows;
  }

  async function entities(entity, ids, fields = ENTITY_FIELDS[entity], required = ['id']) {
    if (!entityMaps.has(entity)) entityMaps.set(entity, new Map());
    const map = entityMaps.get(entity);
    const unique = [...new Set(ids.filter((id) => id != null).map(String))].filter(
      (id) => !map.has(id),
    );
    const missing = [];
    await mapLimit(unique, concurrency, async (id) => {
      if (refresh) {
        missing.push(id);
        return;
      }
      const cached = await readCache(cacheDir, 'igdb', `${ENTITY_CACHE}:${entity}:${id}`);
      if (cached) map.set(id, cached.body?.body ?? cached.body);
      else missing.push(id);
    });
    for (let offset = 0; offset < missing.length; offset += 100) {
      const chunk = missing.slice(offset, offset + 100);
      try {
        const fetched = await details(entity, chunk.map(Number), fields, required);
        for (const row of fetched) {
          map.set(String(row.id), row);
          await writeCache(
            cacheDir,
            'igdb',
            `${ENTITY_CACHE}:${entity}:${row.id}`,
            row,
            IGDB_MCP_URL,
          );
        }
      } catch (error) {
        warnings.push(`IGDB ${entity}: ${error.message}`);
        onProgress?.(warnings.at(-1));
      }
    }
    return map;
  }

  return { games, entities, warnings, entityMaps };
}

export async function collectIgdbWorks(works, options) {
  const client =
    options.client ??
    (await (options.clientFactory ?? createIgdbMcpClient)({ cacheDir: options.cacheDir }));
  try {
    const repository = await createRepository(options, client);
    const games = await repository.games(works);
    const fields = [
      'genres',
      'themes',
      'keywords',
      'game_modes',
      'player_perspectives',
      'involved_companies',
      'franchises',
      'franchise',
      'collection',
      'age_ratings',
    ];
    const rows = [...games.values()];
    const entityNames = {
      genres: 'genre',
      themes: 'theme',
      keywords: 'keyword',
      game_modes: 'game_mode',
      player_perspectives: 'player_perspective',
      involved_companies: 'involved_company',
      franchises: 'franchise',
      franchise: 'franchise',
      collection: 'collection',
      age_ratings: 'age_rating',
    };
    for (const field of fields) {
      await repository.entities(entityNames[field], idsOf(rows, field));
    }
    const involved = repository.entityMaps.get('involved_company') ?? new Map();
    await repository.entities(
      'company',
      [...involved.values()]
        .map((row) => idOf(row.company))
        .filter((id) => id != null)
        .map(String),
    );
    const ageRatings = repository.entityMaps.get('age_rating') ?? new Map();
    const categoryIds = [...ageRatings.values()]
      .map((row) => idOf(row.category))
      .filter((id) => typeof id === 'number')
      .map(String);
    if (categoryIds.length) await repository.entities('age_rating_category', categoryIds);
    const entities = Object.fromEntries(
      [...repository.entityMaps.entries()].map(([entity, map]) => [entity, map]),
    );
    for (const name of Object.keys(entityNames)) {
      const entity = entityNames[name];
      if (!entities[entity]) entities[entity] = new Map();
    }
    entities.company ??= new Map();
    entities.age_rating_category ??= new Map();

    return works.map((work) => {
      const game = games.get(String(work.externalIds.igdb));
      if (!game) return errorEntry(work, `IGDB returned no game for id ${work.externalIds.igdb}`);
      const entry = buildIgdbEntry(work, game, {
        index: options.index,
        vocabulary: options.vocabulary,
        entities,
      });
      const errors = validateEntry(entry, work, options.vocabulary);
      if (errors.length) throw new Error(`Invalid IGDB entry ${work.id}: ${errors.join('; ')}`);
      return entry;
    });
  } finally {
    client.close?.();
  }
}
