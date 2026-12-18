import type { MediaKind } from '@trackt/shared';
import type { ImportSource } from './types.js';

/**
 * A source's *shape*, declared once: what it can yield, how its rows are matched
 * back to catalog rows, and what an operator must supply to run it.
 */
export interface ImportSourceDefinition {
  id: ImportSource;
  /** Shown by the API's source list and the CLI. */
  label: string;
  /** What the source can yield — the catalog's kinds, not the source's lists. */
  kinds: readonly MediaKind[];
  /** `external_ids` keys, in the order the resolver tries them. */
  joinKeys: readonly string[];
  credential: { env: string; hint: string } | null;
  /** `file`: the viewer uploads an export; there is no profile to read. */
  access: 'api' | 'scrape' | 'file';
  /**
   * The source may need a real browser (Cloudflare); see http/fetch.ts.
   * `required` means plain HTTP is known to be refused, so the API reports the
   * source unavailable until a browser is configured; `optional` means the pages
   * answer HTTP but the browser is there for the day they stop.
   */
  browser?: 'required' | 'optional';
  /** Last resort: strict normalised title + exact year, unique match only. */
  titleFallback: boolean;
  deprecated?: true;
}

export const IMPORT_SOURCES: Record<ImportSource, ImportSourceDefinition> = {
  mal: {
    id: 'mal',
    label: 'MyAnimeList',
    deprecated: true,
    kinds: ['anime', 'manga'],
    joinKeys: ['mal'],
    credential: null,
    access: 'scrape',
    browser: 'optional',
    // The seeds carry a MAL id for most rows, but the lists are public pages: a
    // work materialized from TMDB or an older seed has no MAL id to join on.
    titleFallback: true,
  },
  // Same pages as `mal`, always read by headless Chromium — the variant to run
  // when plain HTTP gets a challenge. The adapter forces `mode: 'browser'`, so
  // the IMPORT_FETCH_MODE availability gate does not apply; what it needs is
  // playwright installed, and a missing one fails the run with a `browser` error.
  'mal-browser': {
    id: 'mal-browser',
    label: 'MyAnimeList',
    kinds: ['anime', 'manga'],
    joinKeys: ['mal'],
    credential: null,
    access: 'scrape',
    browser: 'optional',
    titleFallback: true,
  },
  anilist: {
    id: 'anilist',
    label: 'AniList',
    kinds: ['anime', 'manga'],
    joinKeys: ['anilist'],
    credential: null,
    access: 'api',
    titleFallback: false,
  },
  letterboxd: {
    id: 'letterboxd',
    label: 'Letterboxd',
    kinds: ['movie'],
    joinKeys: ['tmdb', 'imdb'],
    credential: null,
    access: 'scrape',
    browser: 'required',
    titleFallback: true,
  },
  trakt: {
    id: 'trakt',
    label: 'Trakt',
    // A series row is one season (ADR-0003), so one show yields several entries.
    kinds: ['movie', 'series'],
    joinKeys: ['tmdb', 'imdb'],
    credential: {
      env: 'TRAKT_CLIENT_ID',
      hint:
        'create an API app at https://trakt.tv/oauth/applications and use its Client ID ' +
        '(public profiles need nothing else)',
    },
    access: 'api',
    titleFallback: false,
  },
  steam: {
    id: 'steam',
    label: 'Steam',
    // Games are whole works (no parts, `play` verb), so one owned app is one row.
    kinds: ['game'],
    joinKeys: ['steam'],
    credential: {
      env: 'STEAM_API_KEY',
      hint:
        'create a Web API key at https://steamcommunity.com/dev/apikey — it reads any profile ' +
        'whose game details are public, so one key serves the whole instance',
    },
    access: 'api',
    // Most game seeds carry the appid IGDB states (60% of the current one), but
    // a Steam-exclusive or a re-release may not, and GetOwnedGames states no
    // year to separate two rows of the same name.
    titleFallback: true,
  },
  tvtime: {
    id: 'tvtime',
    label: 'TV Time',
    // Anime arrive as TVDB shows; season 1 falls back to the catalog's anime rows.
    kinds: ['movie', 'series', 'anime'],
    // Movies carry an IMDb id; shows only a TVDB one, which the TMDB series rows state.
    joinKeys: ['tvdb', 'imdb'],
    credential: null,
    access: 'file',
    titleFallback: true,
  },
  netflix: {
    id: 'netflix',
    label: 'Netflix',
    // Anime arrive as shows and films like any other; season 1 and films fall back to anime.
    kinds: ['movie', 'series', 'anime'],
    // The history names titles only, in the profile's language: the catalog's
    // French and Spanish synonyms are what an exact title meets.
    joinKeys: [],
    credential: null,
    access: 'file',
    titleFallback: true,
  },
  jellyfin: {
    id: 'jellyfin',
    label: 'Jellyfin',
    // The browser reads the server or a backup (most servers sit on a home
    // network) and uploads what it found, so it is a file source to the API.
    kinds: ['movie', 'series', 'anime'],
    joinKeys: ['tmdb', 'tvdb', 'imdb', 'anilist'],
    credential: null,
    access: 'file',
    // An item Jellyfin never identified states no provider id at all.
    titleFallback: true,
  },
};
