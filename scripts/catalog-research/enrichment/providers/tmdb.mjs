import { addSource, applyTerms, createEntry, finalizeEntry, setMetadata } from '../entry.mjs';
import { mapLimit, requestJson, tmdbCredentials, tmdbRequest } from '../http.mjs';
import { validateEntry } from '../schema.mjs';
import { cleanText, termKey, uniqueNames, uniqueStrings } from '../text.mjs';

const WRITER_JOBS = new Set(['Screenplay', 'Writer', 'Story']);
const MUSIC_JOBS = new Set(['Original Music Composer', 'Music', 'Composer']);
const DIRECTOR_JOBS = new Set(['Director', 'Co-Director']);
const PRODUCER_JOBS = new Set(['Producer', 'Executive Producer', 'Co-Producer']);
const AUDIENCE_RATINGS = {
  G: 'All Ages',
  'TV-G': 'All Ages',
  'TV-Y': 'Children',
  'TV-Y7': 'Children',
  'PG-13': 'Teens',
  'TV-14': 'Teens',
  R: 'Adults',
  'NC-17': 'Adults',
  'TV-MA': 'Adults',
};

const SOURCE_KEYWORDS = new Map(
  Object.entries({
    'based on novel': 'novel',
    'based on novel or book': 'novel',
    'based on book': 'novel',
    'based on comic': 'comic book',
    'based on comic book': 'comic book',
    'based on graphic novel': 'comic book',
    'based on manga': 'manga',
    'based on webcomic or webtoon': 'webtoon',
    'based on webtoon': 'webtoon',
    'based on true story': 'true story',
    'based on video game': 'video game',
    'based on play': 'play',
    'based on play or musical': 'play',
    'based on young adult novel': 'young adult novel',
    'based on short story': 'short story',
    'based on television series': 'television series',
    'based on tv series': 'television series',
    "based on children's book": "children's book",
  }).map(([keyword, source]) => [termKey(keyword), source]),
);
const SOURCE_ONLY_KEYWORDS = new Set(
  [...SOURCE_KEYWORDS.keys()].filter((keyword) => keyword !== termKey('based on true story')),
);
const yearOf = (date) => Number(/^(\d{4})/.exec(date ?? '')?.[1]) || null;
const names = (items) =>
  uniqueNames(
    (items ?? [])
      .map((item) => cleanText(typeof item === 'string' ? item : item?.name))
      .filter(Boolean),
  );
const sourceForKeyword = (keyword) => SOURCE_KEYWORDS.get(termKey(keyword));
const isSourceOnlyKeyword = (keyword) => SOURCE_ONLY_KEYWORDS.has(termKey(keyword));

function union(entry, work, field, fresh, options = {}) {
  setMetadata(
    entry,
    work,
    field,
    uniqueNames([...fresh, ...(work.metadata?.[field] ?? [])]),
    options,
  );
}

function mergeCredits(fresh, existing) {
  const merged = [];
  const positions = new Map();
  for (const credit of [...fresh, ...(existing ?? [])]) {
    if (!credit?.name || !credit?.role) continue;
    const key = `${credit.role}\0${credit.providerId ?? cleanText(credit.name).toLowerCase()}\0${credit.character ?? ''}\0${credit.job ?? ''}`;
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

function roleForJob(job) {
  if (DIRECTOR_JOBS.has(job)) return 'Director';
  if (WRITER_JOBS.has(job)) return 'Writer';
  if (MUSIC_JOBS.has(job)) return 'Composer';
  if (PRODUCER_JOBS.has(job)) return 'Producer';
  return null;
}

function crewCredits(crew) {
  const credits = [];
  const seen = new Set();
  for (const member of crew ?? []) {
    const job = cleanText(member?.job);
    const role = roleForJob(job);
    const name = cleanText(member?.name);
    if (!role || !name) continue;
    const key = `${role}\0${member.id}\0${job}`;
    if (seen.has(key)) continue;
    seen.add(key);
    credits.push({
      role,
      name,
      provider: 'tmdb',
      ...(member.id != null ? { providerId: member.id } : {}),
      job,
      ...(member.department ? { department: cleanText(member.department) } : {}),
    });
  }
  return credits;
}

function castCredits(cast) {
  return (cast ?? [])
    .map((member, index) => ({ member, index }))
    .sort((a, b) => (a.member.order ?? a.index) - (b.member.order ?? b.index))
    .slice(0, 12)
    .map(({ member, index }, order) => ({
      role: 'Cast',
      name: cleanText(member.name),
      provider: 'tmdb',
      ...(member.id != null ? { providerId: member.id } : {}),
      ...(member.character ? { character: cleanText(member.character) } : {}),
      order: Number.isInteger(member.order) ? member.order : (order ?? index),
    }))
    .filter((credit) => credit.name);
}

function aggregateCastCredits(cast) {
  return (cast ?? [])
    .map((member, index) => ({ member, index }))
    .sort((a, b) => (a.member.order ?? a.index) - (b.member.order ?? b.index))
    .slice(0, 12)
    .map(({ member, index }, order) => {
      const role = [...(member.roles ?? [])].sort(
        (a, b) => (b.episode_count ?? 0) - (a.episode_count ?? 0),
      )[0];
      return {
        role: 'Cast',
        name: cleanText(member.name),
        provider: 'tmdb',
        ...(member.id != null ? { providerId: member.id } : {}),
        ...(role?.character ? { character: cleanText(role.character) } : {}),
        order: Number.isInteger(member.order) ? member.order : (order ?? index),
      };
    })
    .filter((credit) => credit.name);
}

function aggregateCrewCredits(crew) {
  const flattened = [];
  for (const member of crew ?? []) {
    for (const entry of member.jobs ?? []) {
      flattened.push({ ...member, job: entry.job, credit_id: entry.credit_id });
    }
  }
  return crewCredits(flattened);
}

function episodeCrewCredits(season) {
  return crewCredits((season?.episodes ?? []).flatMap((episode) => episode.crew ?? []));
}

function keywordNames(raw, kind) {
  if (kind === 'movie') return (raw?.keywords?.keywords ?? []).map((keyword) => keyword.name);
  return (raw?.keywords?.results ?? []).map((keyword) => keyword.name);
}

function applySourceKeywords(entry, work, raw, kind) {
  for (const keyword of keywordNames(raw, kind)) {
    const source = sourceForKeyword(keyword);
    if (source) setMetadata(entry, work, 'source', source);
  }
}

function applyKeywords(entry, work, raw, vocabulary) {
  const fresh = keywordNames(raw, work.kind).filter((name) => !isSourceOnlyKeyword(name));
  const existing = work.metadata?.tags ?? [];
  applyTerms(entry, work, [...fresh, ...existing], vocabulary, { allowEmptyTags: true });
}

function resolveMovieRecommendations(work, raw, index) {
  const ids = [];
  let missing = 0;
  for (const target of raw?.recommendations?.results ?? []) {
    if (target.media_type && target.media_type !== 'movie') continue;
    const id = index.tmdb?.movie?.[target.id];
    if (!id) {
      missing++;
      continue;
    }
    if (id !== work.id) ids.push(id);
  }
  return {
    ids: uniqueStrings([...ids, ...(work.metadata?.recommendations ?? [])]).filter(
      (id) => id !== work.id,
    ),
    missing,
  };
}

function resolveShowRecommendations(work, show, index) {
  const ids = [];
  let missing = 0;
  const ownSeasons = new Set(Object.values(index.tmdb?.series?.[work.externalIds.tmdb] ?? {}));
  for (const target of show?.recommendations?.results ?? []) {
    if (target.media_type && target.media_type !== 'tv') continue;
    const seasons = index.tmdb?.series?.[target.id];
    const seasonNumbers = Object.keys(seasons ?? {})
      .map(Number)
      .filter(Number.isInteger)
      .sort((a, b) => a - b);
    if (!seasonNumbers.length) {
      missing++;
      continue;
    }
    const id = seasons[seasonNumbers[0]];
    if (!ownSeasons.has(id)) ids.push(id);
  }
  return {
    ids: uniqueStrings([...ids, ...(work.metadata?.recommendations ?? [])]).filter(
      (id) => !ownSeasons.has(id),
    ),
    missing,
  };
}

function movieContentRatings(raw) {
  const ratings = [];
  const audiences = new Set();
  for (const result of raw?.release_dates?.results ?? []) {
    const country = result.iso_3166_1;
    if (!/^[A-Z]{2}$/.test(country ?? '')) continue;
    for (const release of result.release_dates ?? []) {
      const rating = cleanText(release.certification);
      if (!rating) continue;
      ratings.push({ country, rating });
      if (country === 'US' && AUDIENCE_RATINGS[rating]) audiences.add(AUDIENCE_RATINGS[rating]);
    }
  }
  const unique = [
    ...new Map(ratings.map((rating) => [`${rating.country}\0${rating.rating}`, rating])).values(),
  ];
  return { ratings: unique, audiences: [...audiences] };
}

function identity(entry, work, observed) {
  entry.identity.matched = observed.matched;
  entry.identity.observedTitle = observed.title ?? null;
  entry.identity.observedYear = observed.year ?? null;
  if (work.kind === 'series') entry.identity.observedSeasonNumber = observed.seasonNumber ?? null;
  if (!observed.matched) entry.errors.push('TMDB id or season does not match the catalog identity');
  if (observed.year && work.year && Math.abs(observed.year - work.year) > 1) {
    entry.warnings.push(`Year differs: catalog ${work.year}, TMDB ${observed.year}`);
  }
}

export function buildTmdbMovieEntry(work, raw, sourceUrl, options) {
  const { index, vocabulary } = options;
  const entry = createEntry(work);
  identity(entry, work, {
    matched: String(raw?.id) === String(work.externalIds.tmdb),
    title: raw?.title,
    year: yearOf(raw?.release_date),
  });
  addSource(entry, sourceUrl, [
    'tags',
    'credits',
    'directors',
    'writers',
    'composers',
    'studios',
    'recommendations',
    'collection',
    'contentRatings',
    'audiences',
    'source',
  ]);
  if (!entry.identity.matched) return finalizeEntry(entry, work);

  applyKeywords(entry, work, raw, vocabulary);
  applySourceKeywords(entry, work, raw, 'movie');
  const crew = crewCredits(raw?.credits?.crew);
  const credits = mergeCredits(
    [...castCredits(raw?.credits?.cast), ...crew],
    work.metadata?.credits,
  );
  setMetadata(entry, work, 'credits', credits);
  union(entry, work, 'directors', names(crew.filter((credit) => credit.role === 'Director')));
  union(entry, work, 'writers', names(crew.filter((credit) => credit.role === 'Writer')));
  union(entry, work, 'composers', names(crew.filter((credit) => credit.role === 'Composer')));
  union(entry, work, 'studios', names(raw?.production_companies));
  union(entry, work, 'originCountry', raw?.origin_country ?? []);
  union(
    entry,
    work,
    'spokenLanguages',
    names(raw?.spoken_languages?.map((language) => language.english_name)),
  );
  setMetadata(entry, work, 'originalLanguage', raw?.original_language);
  if (Number.isInteger(raw?.runtime) && raw.runtime > 0)
    setMetadata(entry, work, 'runtime', raw.runtime);
  setMetadata(entry, work, 'releaseDate', raw?.release_date);
  if (raw?.belongs_to_collection?.name) {
    setMetadata(entry, work, 'collection', {
      id: raw.belongs_to_collection.id,
      name: cleanText(raw.belongs_to_collection.name),
      provider: 'tmdb',
    });
  }
  const recommendations = resolveMovieRecommendations(work, raw, index);
  setMetadata(entry, work, 'recommendations', recommendations.ids);
  if (recommendations.missing)
    entry.warnings.push(`${recommendations.missing} recommendation target(s) absent from catalog`);
  const ratings = movieContentRatings(raw);
  setMetadata(entry, work, 'contentRatings', ratings.ratings);
  setMetadata(entry, work, 'audiences', ratings.audiences, { inferred: true });
  return finalizeEntry(entry, work);
}

export function buildTmdbSeasonEntry(work, show, showUrl, season, seasonUrl, options) {
  const { index, vocabulary } = options;
  const entry = createEntry(work);
  identity(entry, work, {
    matched:
      String(show?.id ?? work.externalIds.tmdb) === String(work.externalIds.tmdb) &&
      season?.season_number === work.seasonNumber,
    title: show?.name ?? work.title,
    year: yearOf(season?.air_date) ?? yearOf(show?.first_air_date),
    seasonNumber: season?.season_number,
  });
  if (showUrl)
    addSource(entry, showUrl, [
      'tags',
      'moods',
      'settings',
      'universeTypes',
      'pacing',
      'publicationFormats',
      'recommendations',
      'creators',
      'networks',
      'studios',
      'originCountry',
      'spokenLanguages',
      'originalLanguage',
      'episodeRuntime',
      'source',
    ]);
  addSource(entry, seasonUrl, ['credits', 'directors', 'writers', 'composers', 'airDate']);
  if (options.showError) entry.errors.push(options.showError);
  if (!entry.identity.matched) return finalizeEntry(entry, work);

  if (show) {
    applyKeywords(entry, work, show, vocabulary);
    applySourceKeywords(entry, work, show, 'series');
    const recommendations = resolveShowRecommendations(work, show, index);
    setMetadata(entry, work, 'recommendations', recommendations.ids);
    if (recommendations.missing)
      entry.warnings.push(
        `${recommendations.missing} show recommendation target(s) absent from catalog`,
      );
    union(entry, work, 'creators', names(show?.created_by));
    union(entry, work, 'networks', names(show?.networks));
    union(entry, work, 'studios', names(show?.production_companies));
    union(entry, work, 'originCountry', show?.origin_country ?? []);
    union(
      entry,
      work,
      'spokenLanguages',
      names(show?.spoken_languages?.map((language) => language.english_name)),
    );
    setMetadata(entry, work, 'originalLanguage', show?.original_language);
    const runtime = show?.episode_run_time?.find((value) => Number.isInteger(value) && value > 0);
    if (runtime) setMetadata(entry, work, 'episodeRuntime', runtime);
  }
  const cast = season?.aggregate_credits?.cast?.length
    ? aggregateCastCredits(season.aggregate_credits.cast)
    : castCredits(season?.credits?.cast);
  const crew = season?.aggregate_credits?.crew?.length
    ? aggregateCrewCredits(season.aggregate_credits.crew)
    : season?.credits?.crew?.length
      ? crewCredits(season.credits.crew)
      : episodeCrewCredits(season);
  const credits = mergeCredits([...cast, ...crew], work.metadata?.credits);
  setMetadata(entry, work, 'credits', credits);
  union(entry, work, 'directors', names(crew.filter((credit) => credit.role === 'Director')));
  union(entry, work, 'writers', names(crew.filter((credit) => credit.role === 'Writer')));
  union(entry, work, 'composers', names(crew.filter((credit) => credit.role === 'Composer')));
  setMetadata(entry, work, 'airDate', season?.air_date);
  return finalizeEntry(entry, work);
}

function errorEntry(work, error) {
  const entry = createEntry(work);
  entry.errors.push(error instanceof Error ? error.message : String(error));
  return finalizeEntry(entry, work);
}

function assertValid(entry, work, vocabulary) {
  const errors = validateEntry(entry, work, vocabulary);
  if (errors.length) {
    const error = new Error(`Invalid TMDB entry ${work.id}: ${errors.join('; ')}`);
    error.isValidation = true;
    throw error;
  }
  return entry;
}

export async function collectTmdbWorks(works, options) {
  const { cacheDir, index, vocabulary, refresh = false, concurrency = 4, onProgress } = options;
  const credentials = await tmdbCredentials();
  const get = async (path, params, key) =>
    requestJson({
      provider: 'tmdb',
      cacheDir,
      key,
      intervalMs: 40,
      refresh,
      ...tmdbRequest(credentials, path, params),
    });

  const movies = works.filter((work) => work.kind === 'movie');
  const series = works.filter((work) => work.kind === 'series');
  const movieEntries = await mapLimit(movies, concurrency, async (work) => {
    try {
      const result = await get(
        `/movie/${work.externalIds.tmdb}`,
        {
          language: 'en-US',
          append_to_response: 'credits,keywords,recommendations,external_ids,release_dates',
        },
        `tmdb:movie-enrichment-v1:${work.externalIds.tmdb}`,
      );
      return assertValid(
        buildTmdbMovieEntry(work, result.body, result.sourceUrl, { index, vocabulary }),
        work,
        vocabulary,
      );
    } catch (error) {
      if (error.isValidation || [401, 403, 429].includes(error.status) || error.status >= 500)
        throw error;
      return errorEntry(work, error);
    }
  });

  const groups = new Map();
  for (const work of series) {
    const id = work.externalIds.tmdb;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(work);
  }
  const seasonEntries = await mapLimit(
    [...groups.values()],
    Math.max(1, Math.min(8, concurrency)),
    async (group) => {
      const showId = group[0].externalIds.tmdb;
      let show = null;
      let showUrl = null;
      let showError = null;
      try {
        const result = await get(
          `/tv/${showId}`,
          {
            language: 'en-US',
            append_to_response: 'credits,keywords,recommendations,external_ids,content_ratings',
          },
          `tmdb:show-enrichment-v1:${showId}`,
        );
        show = result.body;
        showUrl = result.sourceUrl;
      } catch (error) {
        if (error.isValidation || [401, 403, 429].includes(error.status) || error.status >= 500)
          throw error;
        showError = error.message;
      }
      const entries = await mapLimit(group, concurrency, async (work) => {
        try {
          const result = await get(
            `/tv/${showId}/season/${work.seasonNumber}`,
            {
              language: 'en-US',
              append_to_response: 'credits,aggregate_credits,external_ids',
            },
            `tmdb:season-enrichment-v1:${showId}:${work.seasonNumber}`,
          );
          return assertValid(
            buildTmdbSeasonEntry(work, show, showUrl, result.body, result.sourceUrl, {
              index,
              vocabulary,
              showError,
            }),
            work,
            vocabulary,
          );
        } catch (error) {
          if (error.isValidation || [401, 403, 429].includes(error.status) || error.status >= 500)
            throw error;
          return errorEntry(work, error);
        }
      });
      onProgress?.(`TMDB show ${showId}: ${entries.length} season(s)`);
      return entries;
    },
  );
  const byId = new Map(
    [...movieEntries, ...seasonEntries.flat()].map((entry) => [entry.id, entry]),
  );
  return works.map((work) => byId.get(work.id));
}
