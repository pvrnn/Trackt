import type {
  JellyfinEpisode,
  JellyfinExport,
  JellyfinMovie,
  JellyfinSeries,
} from '@trackt/shared';
import { describe, expect, it } from 'vitest';
import { ImportError } from '../src/errors.js';
import { fetchJellyfinEntries } from '../src/jellyfin/adapter.js';
import { jellyfinExternalIds, mapJellyfinMovie, mapJellyfinSeason } from '../src/jellyfin/map.js';
import { jellyfinUploadLabel, readJellyfinUpload } from '../src/jellyfin/upload.js';
import { buildImportPlan } from '../src/plan.js';
import { entryKey, type ImportTarget } from '../src/resolve.js';
import { readImportUpload } from '../src/upload.js';

const now = new Date('2026-11-30T12:00:00Z');

const MOVIE: JellyfinMovie = {
  id: 'm1',
  title: 'Arrival',
  year: 2016,
  providerIds: { Tmdb: '329865', Imdb: 'tt2543164' },
  favourite: false,
  played: true,
  playCount: 3,
  lastPlayedAt: '2025-03-04',
  inProgress: false,
};

const SERIES: JellyfinSeries = {
  id: 's1',
  title: 'Severance',
  year: 2022,
  providerIds: { Tvdb: '371980', Tmdb: '95396', AniList: '' },
  favourite: true,
};

const episode = (
  season: number | null,
  number: number | null,
  day: string | null,
  played = true,
): JellyfinEpisode => ({
  seriesId: 's1',
  season,
  episode: number,
  played,
  playCount: played ? 1 : 0,
  lastPlayedAt: day,
  inProgress: !played,
});

describe('jellyfinExternalIds', () => {
  it('keeps the providers the catalog joins on, as it types them', () => {
    expect(
      jellyfinExternalIds({
        Tmdb: '329865',
        imdb: 'tt2543164',
        Tvdb: '81189',
        AniList: '21',
        TvRage: '9',
        Zap2It: '',
      }),
    ).toEqual({ tmdb: 329865, imdb: 'tt2543164', tvdb: 81189, anilist: 21 });
    expect(jellyfinExternalIds({ Tmdb: 'not-a-number' })).toEqual({});
  });
});

describe('mapJellyfinMovie', () => {
  it('completes a played film on its last play, with rewatches counted', () => {
    const { entry, warnings } = mapJellyfinMovie(MOVIE, { now });
    expect(warnings).toEqual([]);
    expect(entry).toMatchObject({
      source: 'jellyfin',
      kind: 'movie',
      externalId: 'm1',
      year: 2016,
      status: 'completed',
      score: null,
      repeats: 2,
      startedAt: '2025-03-04',
      finishedAt: '2025-03-04',
      externalIds: { tmdb: 329865, imdb: 'tt2543164' },
      fallbackKind: 'anime',
    });
  });

  it('logs a film stopped part-way as in progress', () => {
    const { entry } = mapJellyfinMovie(
      { ...MOVIE, played: false, playCount: 0, inProgress: true },
      { now },
    );
    expect(entry).toMatchObject({
      status: 'in_progress',
      startedAt: '2025-03-04',
      finishedAt: null,
    });
  });

  it('skips a favourite never played, and says why', () => {
    const { entry, warnings } = mapJellyfinMovie(
      { ...MOVIE, played: false, playCount: 0, favourite: true, lastPlayedAt: null },
      { now },
    );
    expect(entry).toBeNull();
    expect(warnings.map((warning) => warning.code)).toEqual(['favourite-not-listed']);
  });
});

describe('mapJellyfinSeason', () => {
  it('positions a season at its highest played episode, over the days it was watched', () => {
    const { entry } = mapJellyfinSeason(
      SERIES,
      1,
      [
        episode(1, 1, '2024-01-02'),
        episode(1, 5, '2024-01-09'),
        episode(1, 6, '2024-01-10', false),
      ],
      { now, favourite: true },
    );
    expect(entry).toMatchObject({
      kind: 'series',
      externalId: 's1',
      seasonNumber: 1,
      year: 2022,
      status: 'in_progress',
      progress: 5,
      startedAt: '2024-01-02',
      finishedAt: null,
      favourite: true,
      completesAtPartCount: { finishedAt: '2024-01-10' },
      externalIds: { tvdb: 371980, tmdb: 95396 },
      fallbackKind: 'anime',
    });
    const later = mapJellyfinSeason(SERIES, 2, [episode(2, 1, '2025-01-01')], { now }).entry;
    expect(later).toMatchObject({ year: null, favourite: false });
    expect(later?.fallbackKind).toBeUndefined();
  });

  it('keeps a season only started, and drops one with nothing played', () => {
    expect(
      mapJellyfinSeason(SERIES, 1, [episode(1, 1, '2024-01-02', false)], { now }).entry,
    ).toMatchObject({
      status: 'in_progress',
      progress: 0,
    });
    expect(
      mapJellyfinSeason(SERIES, 1, [{ ...episode(1, 1, null, false), inProgress: false }], { now })
        .entry,
    ).toBeNull();
  });
});

describe('a Jellyfin season in the plan', () => {
  const target = (partCount: number | null): ImportTarget => ({
    id: '00000000-0000-0000-0000-0000000000c1',
    kind: 'series',
    title: 'Severance',
    partCount,
    seasonNumber: 1,
    matchedBy: 'external-id',
    matchScore: 1,
  });
  const planFor = (partCount: number | null) => {
    const { entry } = mapJellyfinSeason(
      SERIES,
      1,
      Array.from({ length: 9 }, (_, index) =>
        episode(1, index + 1, `2024-01-${String(index + 2).padStart(2, '0')}`),
      ),
      { now },
    );
    return buildImportPlan({
      source: 'jellyfin',
      profile: 'paul',
      entries: [entry!],
      targets: new Map([[entryKey(entry!), target(partCount)]]),
      loggedMediaIds: new Set(),
    }).rows[0]!;
  };

  it('is completed on its last day once every aired episode is played', () => {
    expect(planFor(9).entry).toMatchObject({ status: 'completed', finishedAt: '2024-01-10' });
  });

  it('stays in progress while the catalog lists more episodes than were played', () => {
    expect(planFor(10).entry).toMatchObject({ status: 'in_progress', finishedAt: null });
  });
});

describe('a Jellyfin film in the plan', () => {
  const planFor = (movie: JellyfinMovie) => {
    const { entry } = mapJellyfinMovie(movie, { now });
    const target: ImportTarget = {
      id: '00000000-0000-0000-0000-0000000000c2',
      kind: 'movie',
      title: movie.title,
      partCount: null,
      seasonNumber: null,
      matchedBy: 'external-id',
      matchScore: 1,
    };
    return buildImportPlan({
      source: 'jellyfin',
      profile: 'paul',
      entries: [entry!],
      targets: new Map([[entryKey(entry!), target]]),
      loggedMediaIds: new Set(),
    }).rows[0]!.entry;
  };

  it('is finished on the day it was played, but a film stopped part-way is not finished', () => {
    expect(planFor(MOVIE)).toMatchObject({ startedAt: '2025-03-04', finishedAt: '2025-03-04' });
    expect(
      planFor({
        ...MOVIE,
        played: false,
        playCount: 0,
        inProgress: true,
        lastPlayedAt: '2025-06-01',
      }),
    ).toMatchObject({ status: 'in_progress', startedAt: '2025-06-01', finishedAt: null });
  });
});

const UPLOAD: JellyfinExport = {
  format: 'trackt-jellyfin',
  version: 1,
  user: 'paul',
  server: 'nas',
  via: 'server',
  movies: [
    MOVIE,
    {
      ...MOVIE,
      id: 'm2',
      title: 'Wishlist',
      played: false,
      playCount: 0,
      favourite: true,
      lastPlayedAt: null,
    },
  ],
  series: [SERIES, { ...SERIES, id: 's2', title: 'Favourite, unwatched', favourite: true }],
  episodes: [
    episode(2, 3, '2025-01-03'),
    episode(1, 9, '2024-01-10'),
    episode(0, 1, '2024-02-01'),
    episode(null, null, '2024-02-02'),
    { ...episode(1, 1, '2024-02-03'), seriesId: 'gone' },
  ],
};

describe('fetchJellyfinEntries', () => {
  it('maps films and one entry per season, and says what it left out', async () => {
    const fetched = await fetchJellyfinEntries({
      profile: 'paul',
      credentials: {},
      upload: UPLOAD,
      now,
    });
    expect(
      fetched.entries.map((entry) => [entry.title, entry.seasonNumber, entry.favourite]),
    ).toEqual([
      ['Arrival', null, false],
      // A favourite show is pinned once, on its first season.
      ['Severance', 1, true],
      ['Severance', 2, false],
    ]);
    expect(fetched.warnings.map((warning) => [warning.code, warning.message])).toEqual([
      [
        'favourite-not-listed',
        '"Wishlist" is a Jellyfin favourite that was never played — not imported',
      ],
      [
        'favourite-not-listed',
        '"Favourite, unwatched" is a Jellyfin favourite with no episode played — not imported',
      ],
      ['partial-source', '1 played specials (season 0) have no catalog row — not imported'],
      ['malformed-row', '2 played episodes name no season or no show — skipped'],
    ]);
  });

  it('fails as malformed when nothing is attached', async () => {
    await expect(fetchJellyfinEntries({ profile: 'paul', credentials: {} })).rejects.toThrow(
      ImportError,
    );
  });
});

describe('readJellyfinUpload', () => {
  const file = (content: unknown) => ({ name: 'jellyfin.json', content: JSON.stringify(content) });

  it('is the reader the API calls for the jellyfin source, named after the user and server', () => {
    const result = readImportUpload('jellyfin', [file(UPLOAD)]);
    expect(result.profile).toBe('paul on nas');
    expect(result.upload).toEqual(UPLOAD);
    expect(jellyfinUploadLabel({ ...UPLOAD, server: null })).toBe('paul');
  });

  it('refuses anything the wizard did not build, the raw backup above all', () => {
    expect(() => readJellyfinUpload([file({ users: [] })])).toThrow(/not a Jellyfin history/);
    expect(() =>
      readJellyfinUpload([{ name: 'jellyfin-backup-20261130.zip', content: 'PK\u0003\u0004…' }]),
    ).toThrow(ImportError);
    expect(() => readJellyfinUpload([])).toThrow(ImportError);
  });
});
