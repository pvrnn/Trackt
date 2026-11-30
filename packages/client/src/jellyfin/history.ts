import type {
  JellyfinEpisode,
  JellyfinExport,
  JellyfinMovie,
  JellyfinSeries,
} from '@trackt/shared';

/** One library item and the viewer's data on it, however it was read. */
export interface JellyfinItemRow {
  id: string;
  type: 'movie' | 'episode' | 'series';
  title: string | null;
  year: number | null;
  providerIds: Record<string, string>;
  seriesId: string | null;
  season: number | null;
  episode: number | null;
  plays: JellyfinPlays | null;
}

export interface JellyfinPlays {
  played: boolean;
  playCount: number;
  /** Jellyfin's timestamp as it states it; the export keeps its day. */
  lastPlayedAt: string | null;
  positionTicks: number;
  favourite: boolean;
}

/** `DateTime.MinValue` and other placeholders read as no date. */
export function jellyfinDay(value: string | null | undefined): string | null {
  const day = /^(\d{4})-\d{2}-\d{2}/.exec(value ?? '');
  return day && Number(day[1]) >= 1900 ? day[0] : null;
}

const touched = (plays: JellyfinPlays): boolean =>
  plays.played || plays.playCount > 0 || plays.positionTicks > 0;

function playsOf(plays: JellyfinPlays) {
  return {
    played: plays.played,
    playCount: Math.max(0, Math.floor(plays.playCount)),
    lastPlayedAt: jellyfinDay(plays.lastPlayedAt),
    inProgress: !plays.played && plays.positionTicks > 0,
  };
}

function cleanIds(ids: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(ids).filter(([, value]) => typeof value === 'string' && value.trim() !== ''),
  );
}

/**
 * Rows → the upload. Only what the viewer touched leaves the browser: played or
 * started films and episodes, the shows those episodes belong to, and
 * favourites (so the import can say why it skipped them).
 */
export function buildJellyfinExport(input: {
  user: string;
  server: string | null;
  via: JellyfinExport['via'];
  rows: Iterable<JellyfinItemRow>;
}): JellyfinExport {
  const movies = new Map<string, JellyfinMovie>();
  const episodes = new Map<string, JellyfinEpisode>();
  const series = new Map<string, JellyfinItemRow>();
  const wantedSeries = new Set<string>();

  for (const row of input.rows) {
    if (row.type === 'series') {
      series.set(row.id, row);
      if (row.plays?.favourite) wantedSeries.add(row.id);
      continue;
    }
    if (row.type === 'movie') {
      if (!row.title || !row.plays) continue;
      if (!touched(row.plays) && !row.plays.favourite) continue;
      movies.set(row.id, {
        id: row.id,
        title: row.title,
        year: row.year,
        providerIds: cleanIds(row.providerIds),
        favourite: row.plays.favourite,
        ...playsOf(row.plays),
      });
      continue;
    }
    if (!row.seriesId || !row.plays || !touched(row.plays)) continue;
    wantedSeries.add(row.seriesId);
    episodes.set(row.id, {
      seriesId: row.seriesId,
      season: row.season,
      episode: row.episode,
      ...playsOf(row.plays),
    });
  }

  const shows: JellyfinSeries[] = [];
  for (const id of wantedSeries) {
    const row = series.get(id);
    if (!row?.title) continue;
    shows.push({
      id,
      title: row.title,
      year: row.year,
      providerIds: cleanIds(row.providerIds),
      favourite: row.plays?.favourite ?? false,
    });
  }

  return {
    format: 'trackt-jellyfin',
    version: 1,
    user: input.user,
    server: input.server,
    via: input.via,
    movies: [...movies.values()],
    series: shows,
    episodes: [...episodes.values()],
  };
}
