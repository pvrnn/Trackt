import type { ExternalIds, JellyfinEpisode, JellyfinMovie, JellyfinSeries } from '@trackt/shared';
import { applyDateRules } from '../dates.js';
import { warning, type ImportEntry, type ImportWarning } from '../types.js';

/**
 * Jellyfin's user data to our vocabulary. It knows what was played and when it
 * was last played, nothing else: no "planned", no start date, and a `Rating`
 * that only mirrors the thumbs-up button, so no score is read. A season is in
 * progress until the catalog's episode count says it is done, because the
 * library holds what is on disk rather than what has aired.
 */

export interface JellyfinMapOptions {
  now?: Date;
}

interface Mapped {
  entry: ImportEntry | null;
  warnings: ImportWarning[];
}

/** Jellyfin's provider keys, as its metadata plugins write them, to the catalog's. */
const PROVIDER_KEYS: Record<string, { key: string; numeric: boolean }> = {
  tmdb: { key: 'tmdb', numeric: true },
  imdb: { key: 'imdb', numeric: false },
  tvdb: { key: 'tvdb', numeric: true },
  anilist: { key: 'anilist', numeric: true },
};

export function jellyfinExternalIds(providerIds: Readonly<Record<string, string>>): ExternalIds {
  const ids: ExternalIds = {};
  for (const [provider, raw] of Object.entries(providerIds)) {
    const known = PROVIDER_KEYS[provider.toLowerCase()];
    const value = raw.trim();
    if (!known || !value) continue;
    if (!known.numeric) ids[known.key] = value;
    else if (/^\d+$/.test(value)) ids[known.key] = Number(value);
  }
  return ids;
}

const seen = (plays: { played: boolean; playCount: number }) => plays.played || plays.playCount > 0;

export function mapJellyfinMovie(movie: JellyfinMovie, options: JellyfinMapOptions = {}): Mapped {
  const row = { externalId: movie.id, title: movie.title };
  const warnings: ImportWarning[] = [];
  const watched = seen(movie);
  if (!watched && !movie.inProgress) {
    return {
      entry: null,
      warnings: movie.favourite
        ? [
            warning(
              'favourite-not-listed',
              row,
              `"${movie.title}" is a Jellyfin favourite that was never played — not imported`,
            ),
          ]
        : [],
    };
  }

  const dates = applyDateRules(
    movie.lastPlayedAt,
    watched ? movie.lastPlayedAt : null,
    row,
    options.now ?? new Date(),
    warnings,
  );
  return {
    entry: {
      source: 'jellyfin',
      kind: 'movie',
      externalId: movie.id,
      title: movie.title,
      year: movie.year,
      seasonNumber: null,
      status: watched ? 'completed' : 'in_progress',
      score: null,
      progress: 0,
      repeats: Math.max(0, movie.playCount - 1),
      startedAt: dates.startedAt,
      finishedAt: dates.finishedAt,
      notes: null,
      favourite: movie.favourite,
      externalIds: jellyfinExternalIds(movie.providerIds),
      fallbackKind: 'anime',
    },
    warnings,
  };
}

/**
 * One season's played episodes → one entry (ADR-0003). Progress is the highest
 * episode played, the app's position semantics; a season only half-started has
 * a position of 0 and is still being watched.
 */
export function mapJellyfinSeason(
  series: JellyfinSeries,
  season: number,
  episodes: readonly JellyfinEpisode[],
  options: JellyfinMapOptions & { favourite?: boolean } = {},
): Mapped {
  const row = { externalId: series.id, title: series.title };
  const warnings: ImportWarning[] = [];
  const played = episodes.filter(seen);
  if (played.length === 0 && !episodes.some((episode) => episode.inProgress)) {
    return { entry: null, warnings };
  }

  const position = Math.max(0, ...played.map((episode) => episode.episode ?? 0));
  const days = episodes
    .map((episode) => episode.lastPlayedAt)
    .filter((day): day is string => day !== null)
    .sort();
  const dates = applyDateRules(
    days[0] ?? null,
    days.at(-1) ?? null,
    row,
    options.now ?? new Date(),
    warnings,
  );

  return {
    entry: {
      source: 'jellyfin',
      kind: 'series',
      externalId: series.id,
      title: series.title,
      // Only season 1 shares the show's premiere year.
      year: season === 1 ? series.year : null,
      seasonNumber: season,
      status: 'in_progress',
      score: null,
      progress: position,
      repeats: 0,
      startedAt: dates.startedAt,
      finishedAt: null,
      notes: null,
      favourite: options.favourite ?? false,
      externalIds: jellyfinExternalIds(series.providerIds),
      completesAtPartCount: { finishedAt: dates.finishedAt },
      ...(season === 1 ? { fallbackKind: 'anime' as const } : {}),
    },
    warnings,
  };
}
