import { z } from 'zod';

/**
 * A Jellyfin viewer's history, reduced in their browser to what an import needs.
 * Jellyfin usually runs on a home network trackt.party cannot reach, so the
 * browser reads it (a backup zip, or the server itself) and uploads only this:
 * never the backup, which holds every user's password hash and API keys.
 */

export const JELLYFIN_EXPORT_FILE = 'jellyfin.json';

const DaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Jellyfin's own provider keys and values, as stated: `Tmdb`, `Imdb`, `Tvdb`, `AniList`… */
const ProviderIdsSchema = z.record(z.string(), z.string());

const PlaysSchema = z.object({
  played: z.boolean(),
  playCount: z.number().int().nonnegative(),
  /** Jellyfin keeps the last play only: a rewatch overwrites the first. */
  lastPlayedAt: DaySchema.nullable(),
  /** Stopped part-way (a playback position is saved). */
  inProgress: z.boolean(),
});

export const JellyfinMovieSchema = PlaysSchema.extend({
  id: z.string().min(1),
  title: z.string().min(1),
  year: z.number().int().nullable(),
  providerIds: ProviderIdsSchema,
  favourite: z.boolean(),
});
export type JellyfinMovie = z.infer<typeof JellyfinMovieSchema>;

export const JellyfinSeriesSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  year: z.number().int().nullable(),
  providerIds: ProviderIdsSchema,
  favourite: z.boolean(),
});
export type JellyfinSeries = z.infer<typeof JellyfinSeriesSchema>;

export const JellyfinEpisodeSchema = PlaysSchema.extend({
  seriesId: z.string().min(1),
  /** 0 is Jellyfin's specials season; null when the file was never placed. */
  season: z.number().int().nonnegative().nullable(),
  episode: z.number().int().nonnegative().nullable(),
});
export type JellyfinEpisode = z.infer<typeof JellyfinEpisodeSchema>;

export const JellyfinExportSchema = z.object({
  format: z.literal('trackt-jellyfin'),
  version: z.literal(1),
  /** The Jellyfin user the history belongs to, for the run's label. */
  user: z.string().min(1),
  server: z.string().nullable(),
  via: z.enum(['backup', 'server']),
  movies: z.array(JellyfinMovieSchema),
  series: z.array(JellyfinSeriesSchema),
  episodes: z.array(JellyfinEpisodeSchema),
});
export type JellyfinExport = z.infer<typeof JellyfinExportSchema>;
