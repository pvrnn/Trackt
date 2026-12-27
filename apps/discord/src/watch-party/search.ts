import { WATCHABLE_KINDS, SearchResultSchema, type SearchResult } from '@trackt/shared';
import type { BotContext } from '../context.js';
import { getJson } from '../lib/api.js';

// Leave time for Discord's callback even if the instance search stalls.
const AUTOCOMPLETE_TIMEOUT_MS = 2000;
const pendingSearches = new Map<string, Promise<SearchResult[]>>();
const SEARCH_CACHE_MS = 60_000;
const searchCache = new Map<string, { at: number; results: SearchResult[] }>();

export async function searchWatchable(ctx: BotContext, query: string): Promise<SearchResult[]> {
  const key = query.toLowerCase();
  const cached = searchCache.get(key);
  if (cached && Date.now() - cached.at < SEARCH_CACHE_MS) return cached.results;
  const pending = pendingSearches.get(key);
  if (pending) return pending;
  const search = getJson(
    ctx.env,
    `search?q=${encodeURIComponent(query)}&watchable=true&limit=20`,
    SearchResultSchema.array(),
    AUTOCOMPLETE_TIMEOUT_MS,
  ).then((results) => (results ?? []).filter((result) => WATCHABLE_KINDS.includes(result.kind)));
  pendingSearches.set(key, search);
  try {
    const watchable = await search;
    if (watchable.length) {
      if (searchCache.size >= 500) searchCache.clear();
      searchCache.set(key, { at: Date.now(), results: watchable });
    }
    return watchable;
  } finally {
    pendingSearches.delete(key);
  }
}

export function choiceLabel(result: SearchResult): string {
  const year = result.year ? ` (${result.year})` : '';
  const detail =
    result.seasonNumber !== null
      ? `Season ${result.seasonNumber}`
      : result.kind === 'movie'
        ? 'Movie'
        : 'Anime';
  return `${result.title}${year} · ${detail}`.slice(0, 100);
}
