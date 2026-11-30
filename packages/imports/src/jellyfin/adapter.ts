import { JellyfinExportSchema, type JellyfinEpisode } from '@trackt/shared';
import { ImportError } from '../errors.js';
import { entryKey } from '../resolve.js';
import {
  warning,
  type FetchedEntries,
  type FetchEntriesOptions,
  type ImportEntry,
  type ImportWarning,
} from '../types.js';
import { mapJellyfinMovie, mapJellyfinSeason } from './map.js';

const NO_ROW = { externalId: null, title: null };

/** Jellyfin → entries, from the history the browser read off a backup or the server. */
export async function fetchJellyfinEntries(options: FetchEntriesOptions): Promise<FetchedEntries> {
  const parsed = JellyfinExportSchema.safeParse(options.upload);
  if (!parsed.success) {
    throw new ImportError(
      'no Jellyfin history is attached to this import — choose a backup or connect to your server',
      'malformed',
    );
  }
  const upload = parsed.data;
  const mapOptions = options.now ? { now: options.now } : {};

  const entries: ImportEntry[] = [];
  const entryWarnings = new Map<string, ImportWarning[]>();
  const warnings: ImportWarning[] = [];
  const push = (mapped: { entry: ImportEntry | null; warnings: ImportWarning[] }) => {
    if (!mapped.entry) {
      warnings.push(...mapped.warnings);
      return;
    }
    entryWarnings.set(entryKey(mapped.entry), mapped.warnings);
    entries.push(mapped.entry);
  };

  for (const movie of upload.movies) push(mapJellyfinMovie(movie, mapOptions));

  const seasons = new Map<string, Map<number, JellyfinEpisode[]>>();
  let specials = 0;
  let unplaced = 0;
  let orphaned = 0;
  const seriesById = new Map(upload.series.map((series) => [series.id, series]));
  for (const episode of upload.episodes) {
    if (!seriesById.has(episode.seriesId)) {
      orphaned++;
      continue;
    }
    if (episode.season === null) {
      unplaced++;
      continue;
    }
    // The catalog has no row for a show's specials.
    if (episode.season === 0) {
      specials++;
      continue;
    }
    const bySeason = seasons.get(episode.seriesId) ?? new Map<number, JellyfinEpisode[]>();
    const bucket = bySeason.get(episode.season) ?? [];
    bucket.push(episode);
    bySeason.set(episode.season, bucket);
    seasons.set(episode.seriesId, bySeason);
  }

  for (const [seriesId, bySeason] of seasons) {
    const series = seriesById.get(seriesId)!;
    const numbers = [...bySeason.keys()].sort((left, right) => left - right);
    let pinned = false;
    for (const number of numbers) {
      const mapped = mapJellyfinSeason(series, number, bySeason.get(number)!, {
        ...mapOptions,
        // A favourite show is one pin, on its first season imported, not one per season.
        favourite: series.favourite && !pinned,
      });
      if (mapped.entry?.favourite) pinned = true;
      push(mapped);
    }
  }

  for (const series of upload.series) {
    if (series.favourite && !seasons.has(series.id)) {
      warnings.push(
        warning(
          'favourite-not-listed',
          { externalId: series.id, title: series.title },
          `"${series.title}" is a Jellyfin favourite with no episode played — not imported`,
        ),
      );
    }
  }
  if (specials > 0) {
    warnings.push(
      warning(
        'partial-source',
        NO_ROW,
        `${specials} played specials (season 0) have no catalog row — not imported`,
      ),
    );
  }
  if (unplaced + orphaned > 0) {
    warnings.push(
      warning(
        'malformed-row',
        NO_ROW,
        `${unplaced + orphaned} played episodes name no season or no show — skipped`,
      ),
    );
  }

  return { entries, entryWarnings, warnings };
}
