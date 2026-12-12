import type { ExternalIds } from '@trackt/shared';

/**
 * How far an ongoing manga or webtoon has got. AniList and MAL state a chapter
 * total only once a work has ended, so ~3,600 publishing works carry
 * `partCount: null`; this reads a running count from MangaDex and MangaUpdates
 * instead, reached through the AniList id that MangaDex lists among its links.
 *
 * Every source here lags or misses rather than overshoots — MangaUpdates'
 * `latest_chapter` is the last scanlation it indexed (Vagabond: 2), MangaDex's
 * aggregate has nothing for a licensed webtoon — so the readings are combined
 * by taking the highest.
 */

const MANGADEX_URL = 'https://api.mangadex.org';
const MANGAUPDATES_URL = 'https://api.mangaupdates.com/v1';
const CONTENT_RATINGS = ['safe', 'suggestive', 'erotica', 'pornographic'];
/** Titles tried against MangaDex search: the catalog title, then this many synonyms. */
const SEARCH_SYNONYMS = 2;
/** Above any real serial (One Piece is ~1,200); a larger reading is a bad record. */
const MAX_PLAUSIBLE_CHAPTER = 5000;

export interface LatestChapterWork {
  title: string;
  synonyms: string[];
  externalIds: ExternalIds;
}

export interface LatestChapterResult {
  latestChapter: number | null;
  /** Ids resolved on the way, to store so the next run skips the search. */
  externalIds: { mangadex?: string; mangaupdates?: number };
}

export interface LatestChapterOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** The highest plausible reading, as a whole chapter, or null. */
export function pickLatestChapter(readings: readonly (number | null | undefined)[]): number | null {
  const valid = readings
    .filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
    .map((n) => Math.floor(n))
    .filter((n) => n > 0 && n <= MAX_PLAUSIBLE_CHAPTER);
  return valid.length > 0 ? Math.max(...valid) : null;
}

/** "652 Chapters (Ongoing)", "Prologue + 317 Chapters + S1 Review" → the stated count. */
export function chaptersFromStatus(status: string | null | undefined): number | null {
  if (!status) return null;
  const counts = [...status.matchAll(/(\d[\d,]*)\s+(?:chapters?|episodes?)\b/gi)].map((match) =>
    Number(match[1]!.replaceAll(',', '')),
  );
  return pickLatestChapter(counts);
}

/**
 * MangaDex's `mu` link is the MangaUpdates series id in base 36 (`njeqwry` →
 * 51239621230). An all-digit value is a pre-2022 id the v1 API cannot resolve.
 */
export function mangaUpdatesIdFromLink(link: string | undefined): number | null {
  if (!link || !/^[0-9a-z]+$/i.test(link) || /^\d+$/.test(link)) return null;
  const id = parseInt(link, 36);
  return Number.isSafeInteger(id) ? id : null;
}

/** The largest chapter number in a MangaDex aggregate, across every language. */
export function maxAggregateChapter(aggregate: unknown): number | null {
  const volumes = (aggregate as { volumes?: unknown })?.volumes;
  if (!volumes || typeof volumes !== 'object') return null;
  const numbers: number[] = [];
  for (const volume of Object.values(volumes as Record<string, { chapters?: unknown }>)) {
    if (!volume?.chapters || typeof volume.chapters !== 'object') continue;
    for (const key of Object.keys(volume.chapters)) numbers.push(Number(key));
  }
  return pickLatestChapter(numbers);
}

interface MangaDexEntry {
  id: string;
  attributes: { links?: Record<string, string> | null };
}

async function getJson(url: URL, options: Required<LatestChapterOptions>): Promise<unknown> {
  const response = await options.fetchImpl(url, {
    signal: AbortSignal.timeout(options.timeoutMs),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${url.host} ${response.status} for ${url.pathname}`);
  return response.json();
}

function linksMatch(links: Record<string, string> | null | undefined, ids: ExternalIds): boolean {
  if (!links) return false;
  if (ids.anilist !== undefined && links.al === String(ids.anilist)) return true;
  return ids.mal !== undefined && links.mal === String(ids.mal);
}

async function findMangaDexEntry(
  work: LatestChapterWork,
  options: Required<LatestChapterOptions>,
): Promise<MangaDexEntry | null> {
  if (typeof work.externalIds.mangadex === 'string') {
    const body = (await getJson(
      new URL(`/manga/${encodeURIComponent(work.externalIds.mangadex)}`, MANGADEX_URL),
      options,
    )) as { data?: MangaDexEntry } | null;
    if (body?.data) return body.data;
  }
  if (work.externalIds.anilist === undefined && work.externalIds.mal === undefined) return null;
  const titles = [...new Set([work.title, ...work.synonyms.slice(0, SEARCH_SYNONYMS)])];
  for (const title of titles) {
    const url = new URL('/manga', MANGADEX_URL);
    url.searchParams.set('title', title);
    url.searchParams.set('limit', '20');
    for (const rating of CONTENT_RATINGS) url.searchParams.append('contentRating[]', rating);
    const body = (await getJson(url, options)) as { data?: MangaDexEntry[] } | null;
    const hit = body?.data?.find((entry) => linksMatch(entry.attributes.links, work.externalIds));
    if (hit) return hit;
  }
  return null;
}

export async function lookupLatestChapter(
  work: LatestChapterWork,
  { fetchImpl = fetch, timeoutMs = 15_000 }: LatestChapterOptions = {},
): Promise<LatestChapterResult> {
  const options = { fetchImpl, timeoutMs };
  const readings: (number | null)[] = [];
  const externalIds: LatestChapterResult['externalIds'] = {};

  let mangaUpdatesId =
    typeof work.externalIds.mangaupdates === 'number' ? work.externalIds.mangaupdates : null;

  const entry = await findMangaDexEntry(work, options);
  if (entry) {
    externalIds.mangadex = entry.id;
    mangaUpdatesId ??= mangaUpdatesIdFromLink(entry.attributes.links?.mu);
    const aggregate = await getJson(
      new URL(`/manga/${encodeURIComponent(entry.id)}/aggregate`, MANGADEX_URL),
      options,
    );
    readings.push(maxAggregateChapter(aggregate));
  }

  if (mangaUpdatesId !== null) {
    externalIds.mangaupdates = mangaUpdatesId;
    const series = (await getJson(
      new URL(`${MANGAUPDATES_URL}/series/${mangaUpdatesId}`),
      options,
    )) as { latest_chapter?: number | null; status?: string | null } | null;
    readings.push(series?.latest_chapter ?? null, chaptersFromStatus(series?.status));
  }

  return { latestChapter: pickLatestChapter(readings), externalIds };
}
