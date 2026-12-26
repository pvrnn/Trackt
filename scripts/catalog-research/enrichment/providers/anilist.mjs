import {
  addRelation,
  addSource,
  applyTerms,
  createEntry,
  finalizeEntry,
  setMetadata,
} from '../entry.mjs';
import { fetchWithRateLimit, mapLimit, readCache, writeCache } from '../http.mjs';
import { validateEntry } from '../schema.mjs';
import { cleanText, personKey, uniqueNames, uniqueStrings } from '../text.mjs';

const ENDPOINT = 'https://graphql.anilist.co';
const CACHE_VERSION = 'anilist:media-enrichment-v1';
const PRINT = new Set(['manga', 'webtoon']);
const SCREEN = new Set(['anime', 'series', 'movie']);

export const ANILIST_MEDIA_QUERY = `
query ($ids: [Int], $page: Int) {
  Page(page: $page, perPage: 50) {
    pageInfo { total currentPage lastPage hasNextPage }
    media(id_in: $ids) {
      id idMal type format isAdult status seasonYear episodes chapters volumes duration
      title { romaji english native }
      synonyms genres averageScore popularity
      startDate { year month day } endDate { year month day }
      source(version: 3) countryOfOrigin
      tags { name rank category isGeneralSpoiler isMediaSpoiler }
      studios(isMain: true) { nodes { name } }
      staff(perPage: 25, sort: [RELEVANCE]) { edges { role node { id name { full } } } }
      characters(perPage: 25, sort: [RELEVANCE]) {
        edges { role node { id name { full } } voiceActors(language: JAPANESE) { id name { full } } }
      }
      recommendations(perPage: 25, sort: [RATING_DESC]) {
        nodes { rating mediaRecommendation { id type format } }
      }
      relations { edges { relationType node {
        id idMal type format status seasonYear episodes chapters
        title { romaji english native }
        startDate { year month day } endDate { year month day }
        duration volumes source(version: 3) countryOfOrigin
      } } }
    }
  }
}`;

const ANIME_ROLES = new Set([
  'Director',
  'Original Creator',
  'Original Story',
  'Series Composition',
  'Script',
  'Character Design',
  'Music',
]);
const MANGA_ROLES = new Set(['Story & Art', 'Story', 'Art', 'Original Creator', 'Original Story']);
const RELATION_RULES = {
  SEQUEL: { type: 'sequel', direction: 'forward' },
  PREQUEL: { type: 'sequel', direction: 'reverse' },
  SIDE_STORY: { type: 'spinoff', direction: 'forward' },
  SPIN_OFF: { type: 'spinoff', direction: 'forward' },
  PARENT: { type: 'spinoff', direction: 'reverse' },
  ALTERNATIVE: { type: 'related', direction: 'forward' },
  SUMMARY: { type: 'related', direction: 'forward' },
  FULL_STORY: { type: 'related', direction: 'forward' },
};

export function isoDate(date) {
  if (!date?.year) return null;
  const month = date.month >= 1 && date.month <= 12 ? String(date.month).padStart(2, '0') : null;
  const day = month && date.day >= 1 && date.day <= 31 ? String(date.day).padStart(2, '0') : null;
  return [date.year, month, day].filter((part) => part != null).join('-');
}

export function baseCreditRole(role) {
  return cleanText(role).replace(/\s*\([^()]*\)\s*$/, '');
}

function titleOf(media) {
  return media?.title?.english ?? media?.title?.romaji ?? media?.title?.native ?? null;
}

export function identityMatches(work, media) {
  if (!media || String(media.id) !== String(work.externalIds.anilist)) return false;
  if (work.kind === 'anime') return media.type === 'ANIME';
  return media.type === 'MANGA';
}

export function staffCredits(media, kind) {
  const allowed = kind === 'anime' ? ANIME_ROLES : MANGA_ROLES;
  const credits = [];
  const seen = new Set();
  for (const edge of media?.staff?.edges ?? []) {
    const role = baseCreditRole(edge.role);
    const name = cleanText(edge.node?.name?.full);
    if (!allowed.has(role) || !name) continue;
    const key = `${role}\0${name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    credits.push({
      role,
      name,
      provider: 'anilist',
      ...(edge.node?.id != null ? { providerId: edge.node.id } : {}),
    });
  }
  return credits;
}

export function voiceActorCredits(media) {
  const roleOrder = { MAIN: 0, SUPPORTING: 1, BACKGROUND: 2 };
  const edges = (media?.characters?.edges ?? [])
    .map((edge, index) => ({ edge, index }))
    .sort(
      (a, b) => (roleOrder[a.edge.role] ?? 9) - (roleOrder[b.edge.role] ?? 9) || a.index - b.index,
    );
  const credits = [];
  for (const { edge } of edges) {
    const character = cleanText(edge.node?.name?.full);
    const actor = edge.voiceActors?.find((candidate) => cleanText(candidate?.name?.full));
    if (!character || !actor) continue;
    credits.push({
      role: 'Voice Actor',
      name: cleanText(actor.name.full),
      provider: 'anilist',
      ...(actor.id != null ? { providerId: actor.id } : {}),
      character,
      ...(edge.node?.id != null ? { characterId: edge.node.id } : {}),
      order: credits.length,
    });
    if (credits.length >= 10) break;
  }
  return credits;
}

function mergeCredits(fresh, existing) {
  const merged = [];
  const positions = new Map();
  for (const credit of [...fresh, ...(existing ?? [])]) {
    if (!credit?.name || !credit?.role) continue;
    const key = `${credit.role}\0${personKey(credit.name)}\0${credit.character ?? ''}`;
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

function names(credits, roles) {
  return uniqueNames(
    credits.filter((credit) => roles.has(credit.role)).map((credit) => credit.name),
  );
}

function unionMetadata(entry, work, field, fresh) {
  setMetadata(entry, work, field, uniqueNames([...fresh, ...(work.metadata?.[field] ?? [])]));
}

export function resolveRecommendations(work, media, index) {
  const resolved = [];
  let missing = 0;
  const nodes = [...(media?.recommendations?.nodes ?? [])].sort(
    (a, b) => (b.rating ?? 0) - (a.rating ?? 0),
  );
  for (const node of nodes) {
    const target = node.mediaRecommendation;
    if (!target || (node.rating ?? 0) <= 0) continue;
    const canonical = index.anilist?.[target.id];
    if (!canonical) {
      missing++;
      continue;
    }
    if (canonical.id !== work.id) resolved.push(canonical.id);
  }
  return {
    ids: uniqueStrings([...resolved, ...(work.metadata?.recommendations ?? [])]).filter(
      (id) => id !== work.id,
    ),
    missing,
  };
}

export function planRelations(work, media, index, sourceUrl) {
  const relations = [];
  const skips = [];
  for (const edge of media?.relations?.edges ?? []) {
    const rule = RELATION_RULES[edge.relationType];
    const target = index.anilist?.[edge.node?.id];
    if (edge.relationType === 'ADAPTATION' && target) {
      const sourcePrint = PRINT.has(work.kind);
      const targetPrint = PRINT.has(target.kind);
      const sourceScreen = SCREEN.has(work.kind);
      const targetScreen = SCREEN.has(target.kind);
      if (sourcePrint && targetScreen) {
        relations.push({
          fromId: work.id,
          toId: target.id,
          type: 'adaptation',
          confidence: 'high',
          source: sourceUrl,
        });
      } else if (sourceScreen && targetPrint) {
        relations.push({
          fromId: target.id,
          toId: work.id,
          type: 'adaptation',
          confidence: 'high',
          source: sourceUrl,
        });
      } else {
        skips.push({ id: edge.node?.id, reason: 'Ambiguous same-medium adaptation' });
      }
      continue;
    }
    if (!rule || !target) {
      skips.push({
        id: edge.node?.id,
        reason: rule ? 'Target absent from catalog' : `Unsupported ${edge.relationType}`,
      });
      continue;
    }
    let fromId = rule.direction === 'forward' ? work.id : target.id;
    let toId = rule.direction === 'forward' ? target.id : work.id;
    if (rule.type === 'related' && fromId > toId) [fromId, toId] = [toId, fromId];
    if (fromId !== toId)
      relations.push({ fromId, toId, type: rule.type, confidence: 'high', source: sourceUrl });
  }
  return { relations, skips };
}

function applyAniListTerms(entry, work, media, vocabulary) {
  const fresh = (media?.tags ?? []).map((tag) => ({
    name: tag.name,
    rank: tag.rank,
    spoiler: Boolean(tag.isGeneralSpoiler || tag.isMediaSpoiler),
    category: tag.category,
  }));
  const explicit = fresh.filter((tag) => tag.category === 'Demographic' && !tag.spoiler);
  applyTerms(entry, work, explicit, vocabulary, {
    directFields: new Set(['demographics']),
    allowEmptyTags: true,
  });
  const covered = new Set(entry.metadata.demographics ?? []);
  const remaining = [
    ...fresh.filter((tag) => tag.category !== 'Demographic'),
    ...(work.metadata?.tags ?? []).map((name) => ({ name })),
  ].filter((tag) => {
    const matches = vocabulary.resolve(tag.name, work.kind);
    const demographic = matches.find((match) => match.field === 'demographics');
    return !demographic || !covered.has(demographic.value);
  });
  applyTerms(entry, work, remaining, vocabulary, { allowEmptyTags: true });
}

export function buildAniListEntry(work, media, sourceUrl, options) {
  const { index, vocabulary } = options;
  const entry = createEntry(work);
  entry.identity.matched = identityMatches(work, media);
  entry.identity.observedTitle = titleOf(media);
  entry.identity.observedYear = media?.seasonYear ?? media?.startDate?.year ?? null;
  if (!entry.identity.matched) {
    entry.errors.push('AniList id or media type does not match the catalog identity');
    addSource(entry, sourceUrl, ['identity']);
    return finalizeEntry(entry, work);
  }
  if (
    entry.identity.observedYear &&
    work.year &&
    Math.abs(entry.identity.observedYear - work.year) > 1
  ) {
    entry.warnings.push(
      `Year differs: catalog ${work.year}, AniList ${entry.identity.observedYear}`,
    );
  }
  addSource(entry, sourceUrl, [
    'tags',
    'demographics',
    'studios',
    'credits',
    'directors',
    'writers',
    'creators',
    'authors',
    'composers',
    'recommendations',
    'source',
    'country',
    'originCountry',
    'startDate',
    'endDate',
    'duration',
    'volumes',
    'format',
  ]);

  applyAniListTerms(entry, work, media, vocabulary);
  const staff = staffCredits(media, work.kind);
  const credits = mergeCredits([...staff, ...voiceActorCredits(media)], work.metadata?.credits);
  setMetadata(entry, work, 'credits', credits);
  unionMetadata(
    entry,
    work,
    'studios',
    (media?.studios?.nodes ?? []).map((studio) => studio.name),
  );
  unionMetadata(entry, work, 'directors', names(staff, new Set(['Director'])));
  unionMetadata(entry, work, 'writers', names(staff, new Set(['Script', 'Series Composition'])));
  unionMetadata(
    entry,
    work,
    'creators',
    names(staff, new Set(['Original Creator', 'Original Story'])),
  );
  unionMetadata(entry, work, 'composers', names(staff, new Set(['Music'])));
  unionMetadata(entry, work, 'authors', work.kind === 'anime' ? [] : names(staff, MANGA_ROLES));

  const recommendations = resolveRecommendations(work, media, index);
  setMetadata(entry, work, 'recommendations', recommendations.ids);
  if (recommendations.missing)
    entry.warnings.push(`${recommendations.missing} recommendation target(s) absent from catalog`);
  const planned = planRelations(work, media, index, sourceUrl);
  for (const relation of planned.relations) addRelation(entry, relation);
  entry.relationSkips = planned.skips;

  const source = cleanText(media?.source).toLowerCase().replaceAll('_', ' ');
  setMetadata(entry, work, 'source', source);
  const country = cleanText(media?.countryOfOrigin).toUpperCase();
  setMetadata(entry, work, 'country', country);
  setMetadata(entry, work, 'originCountry', country ? [country] : []);
  setMetadata(entry, work, 'startDate', isoDate(media?.startDate));
  setMetadata(entry, work, 'endDate', isoDate(media?.endDate));
  setMetadata(entry, work, 'duration', media?.duration);
  setMetadata(entry, work, 'volumes', media?.volumes);
  setMetadata(entry, work, 'format', cleanText(media?.format).toLowerCase().replaceAll('_', ' '));
  return finalizeEntry(entry, work);
}

async function fetchMissing(works, options, mediaById, errors) {
  const { cacheDir, refresh, onProgress } = options;
  for (let offset = 0; offset < works.length; offset += 50) {
    const chunk = works.slice(offset, offset + 50);
    const ids = chunk.map((work) => Number(work.externalIds.anilist));
    const result = await fetchWithRateLimit({
      provider: 'anilist',
      cacheDir,
      intervalMs: 2100,
      url: ENDPOINT,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: { query: ANILIST_MEDIA_QUERY, variables: { ids, page: 1 } },
      timeoutMs: 60_000,
      retries: 4,
    });
    if (result.body?.errors?.length) {
      throw new Error(
        `AniList GraphQL: ${result.body.errors.map((error) => error.message).join('; ')}`,
      );
    }
    const media = result.body?.data?.Page?.media ?? [];
    for (const node of media) {
      mediaById.set(String(node.id), node);
      await writeCache(cacheDir, 'anilist', `${CACHE_VERSION}:${node.id}`, node, result.sourceUrl);
    }
    for (const work of chunk) {
      if (!mediaById.has(String(work.externalIds.anilist))) {
        errors.set(work.id, `AniList returned no media for id ${work.externalIds.anilist}`);
      }
    }
    onProgress?.(
      `AniList ${Math.min(offset + chunk.length, works.length)}/${works.length} fetched${refresh ? ' (refresh)' : ''}`,
    );
  }
}

export async function collectAniListWorks(works, options) {
  const { cacheDir, index, vocabulary, refresh = false, concurrency = 2, onProgress } = options;
  const mediaById = new Map();
  const sourceById = new Map();
  const errors = new Map();
  const missing = [];
  await mapLimit(works, concurrency, async (work) => {
    const id = String(work.externalIds.anilist);
    if (!refresh) {
      const cached = await readCache(cacheDir, 'anilist', `${CACHE_VERSION}:${id}`);
      if (cached) {
        mediaById.set(id, cached.body?.body ?? cached.body);
        sourceById.set(id, cached.sourceUrl ?? ENDPOINT);
        return;
      }
    }
    missing.push(work);
  });
  await fetchMissing(missing, { cacheDir, refresh, onProgress }, mediaById, errors);
  for (const id of mediaById.keys()) {
    if (!sourceById.has(id)) sourceById.set(id, ENDPOINT);
  }
  const entries = await mapLimit(works, concurrency, async (work) => {
    const id = String(work.externalIds.anilist);
    const media = mediaById.get(id);
    if (!media) {
      const entry = createEntry(work);
      entry.errors.push(errors.get(work.id) ?? 'AniList media unavailable');
      return finalizeEntry(entry, work);
    }
    const entry = buildAniListEntry(work, media, sourceById.get(id) ?? ENDPOINT, {
      index,
      vocabulary,
    });
    const validation = validateEntry(entry, work, vocabulary);
    if (validation.length)
      throw new Error(`Invalid AniList entry ${work.id}: ${validation.join('; ')}`);
    return entry;
  });
  return entries;
}
