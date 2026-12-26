import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildAniListEntry } from '../enrichment/providers/anilist.mjs';
import { buildIgdbEntry } from '../enrichment/providers/igdb.mjs';
import { buildTmdbMovieEntry, buildTmdbSeasonEntry } from '../enrichment/providers/tmdb.mjs';
import { canonicalMediaId, canonicalSeriesSeasonId } from '../enrichment/canonical.mjs';
import { validateEntry } from '../enrichment/schema.mjs';
import { loadVocabulary } from '../enrichment/vocabulary.mjs';

const vocabulary = loadVocabulary();
const url = 'https://example.com/api';

describe('TMDB provider fixtures', () => {
  it('maps a movie without confusing keywords, credits and recommendations', () => {
    const id = canonicalMediaId('movie', 157336);
    const other = canonicalMediaId('movie', 603);
    const work = {
      id,
      kind: 'movie',
      title: 'Interstellar',
      year: 2014,
      seasonNumber: null,
      externalIds: { tmdb: 157336 },
      metadata: {},
    };
    const raw = {
      id: 157336,
      title: 'Interstellar',
      release_date: '2014-11-05',
      runtime: 169,
      original_language: 'en',
      origin_country: ['US'],
      production_companies: [{ id: 1, name: 'Syncopy' }],
      spoken_languages: [{ english_name: 'English' }],
      credits: {
        cast: [{ id: 10, name: 'Matthew McConaughey', character: 'Cooper', order: 0 }],
        crew: [
          { id: 20, name: 'Christopher Nolan', job: 'Director', department: 'Directing' },
          { id: 21, name: 'Jonathan Nolan', job: 'Screenplay', department: 'Writing' },
          { id: 22, name: 'Hans Zimmer', job: 'Original Music Composer', department: 'Sound' },
        ],
      },
      keywords: {
        keywords: [
          { id: 1, name: 'time travel' },
          { id: 2, name: 'dystopia' },
          { id: 3, name: 'based on play or musical' },
        ],
      },
      recommendations: { results: [{ id: 603, media_type: 'movie' }] },
      release_dates: {
        results: [{ iso_3166_1: 'US', release_dates: [{ certification: 'PG-13' }] }],
      },
      belongs_to_collection: null,
    };
    const entry = buildTmdbMovieEntry(work, raw, url, {
      index: { tmdb: { movie: { 157336: id, 603: other }, series: {} } },
      vocabulary,
    });
    assert.deepEqual(validateEntry(entry, work, vocabulary), []);
    assert.deepEqual(entry.metadata.tags, ['Time Travel', 'Dystopia']);
    assert.deepEqual(entry.metadata.directors, ['Christopher Nolan']);
    assert.deepEqual(entry.metadata.writers, ['Jonathan Nolan']);
    assert.deepEqual(entry.metadata.composers, ['Hans Zimmer']);
    assert.deepEqual(entry.metadata.recommendations, [other]);
    assert.deepEqual(entry.metadata.audiences, ['Teens']);
    assert.equal(entry.metadata.source, 'play');
    assert.equal(entry.metadata.credits[0].order, 0);
  });

  it('publishes show keywords and recommendations on the season using standard fields', () => {
    const id = canonicalSeriesSeasonId(1399, 2);
    const other = canonicalSeriesSeasonId(1400, 1);
    const work = {
      id,
      kind: 'series',
      title: 'Game of Thrones',
      year: 2012,
      seasonNumber: 2,
      externalIds: { tmdb: 1399 },
      metadata: {},
    };
    const show = {
      id: 1399,
      name: 'Game of Thrones',
      first_air_date: '2011-04-17',
      keywords: {
        results: [
          { id: 1, name: 'political intrigue' },
          { id: 2, name: 'dark' },
          { id: 3, name: 'based on novel or book' },
          { id: 4, name: 'miniseries' },
        ],
      },
      recommendations: { results: [{ id: 1400, media_type: 'tv' }] },
      created_by: [{ id: 1, name: 'David Benioff' }],
      production_companies: [{ id: 2, name: 'HBO' }],
      origin_country: ['US'],
      episode_run_time: [60],
    };
    const season = {
      season_number: 2,
      air_date: '2012-04-01',
      aggregate_credits: {
        cast: [
          { id: 10, name: 'Actor', order: 0, roles: [{ character: 'King', episode_count: 2 }] },
        ],
        crew: [{ id: 20, name: 'Season Director', jobs: [{ job: 'Director', episode_count: 2 }] }],
      },
    };
    const entry = buildTmdbSeasonEntry(work, show, url, season, `${url}/season/2`, {
      index: {
        tmdb: {
          movie: {},
          series: { 1399: { 1: canonicalSeriesSeasonId(1399, 1), 2: id }, 1400: { 1: other } },
        },
      },
      vocabulary,
    });
    assert.deepEqual(validateEntry(entry, work, vocabulary), []);
    assert.deepEqual(entry.metadata.tags, ['Political Intrigue']);
    assert.deepEqual(entry.metadata.moods, ['Dark']);
    assert.deepEqual(entry.metadata.publicationFormats, ['Miniseries']);
    assert.equal(entry.metadata.source, 'novel');
    assert.deepEqual(entry.metadata.recommendations, [other]);
    assert.equal(entry.metadata.showTags, undefined);
    assert.equal(entry.unmappedTerms.includes('dark'), false);
    assert.equal(entry.unmappedTerms.includes('based on novel or book'), false);
    assert.deepEqual(entry.metadata.directors, ['Season Director']);
    assert.equal(entry.metadata.credits[0].character, 'King');
  });
});

describe('AniList provider fixture', () => {
  it('filters routed and spoiler tags and directions the adaptation', () => {
    const id = canonicalMediaId('anime', 19);
    const manga = canonicalMediaId('manga', 30001);
    const work = {
      id,
      kind: 'anime',
      title: 'Monster',
      year: 2004,
      seasonNumber: 1,
      externalIds: { anilist: 19 },
      metadata: {
        tags: ['Seinen', 'Male Protagonist', 'Dystopian'],
        credits: [{ role: 'Director', name: 'Old Director' }],
      },
    };
    const media = {
      id: 19,
      type: 'ANIME',
      seasonYear: 2004,
      startDate: { year: 2004 },
      tags: [
        { name: 'Seinen', rank: 95, category: 'Demographic' },
        { name: 'Dystopian', rank: 90, category: 'Themes' },
        { name: 'Ending Explained', rank: 80, isGeneralSpoiler: true },
      ],
      studios: { nodes: [{ name: 'Madhouse' }] },
      staff: {
        edges: [{ role: 'Director', node: { id: 100, name: { full: 'Masayuki Kojima' } } }],
      },
      characters: {
        edges: [
          {
            role: 'MAIN',
            node: { id: 200, name: { full: 'Johan' } },
            voiceActors: [{ id: 300, name: { full: 'Voice Actor' } }],
          },
        ],
      },
      recommendations: {
        nodes: [{ rating: 10, mediaRecommendation: { id: 30001, type: 'MANGA', format: 'MANGA' } }],
      },
      relations: {
        edges: [
          { relationType: 'ADAPTATION', node: { id: 30001, type: 'MANGA', format: 'MANGA' } },
        ],
      },
      countryOfOrigin: 'JP',
      source: 'MANGA',
      format: 'TV',
    };
    const entry = buildAniListEntry(work, media, url, {
      index: { anilist: { 19: { id, kind: 'anime' }, 30001: { id: manga, kind: 'manga' } } },
      vocabulary,
    });
    assert.deepEqual(validateEntry(entry, work, vocabulary), []);
    assert.deepEqual(entry.metadata.tags, ['Dystopia']);
    assert.deepEqual(entry.metadata.demographics, ['Seinen']);
    assert.deepEqual(entry.metadata.recommendations, [manga]);
    assert.equal(entry.relations[0].fromId, manga);
    assert.equal(entry.relations[0].toId, id);
    assert.equal(entry.relations[0].type, 'adaptation');
    assert.ok(
      entry.metadata.credits.some(
        (credit) => credit.role === 'Voice Actor' && credit.characterId === 200,
      ),
    );
  });
});

describe('IGDB provider fixture', () => {
  it('maps mechanics, companies, recommendations and explicit age rating', () => {
    const id = canonicalMediaId('game', 119171);
    const other = canonicalMediaId('game', 119172);
    const work = {
      id,
      kind: 'game',
      title: "Baldur's Gate 3",
      year: 2023,
      seasonNumber: null,
      externalIds: { igdb: 119171 },
      metadata: {},
    };
    const game = {
      id: 119171,
      name: "Baldur's Gate 3",
      first_release_date: 1694476800,
      genres: [1],
      themes: [2],
      keywords: [3, 10, 13, 14, 15],
      game_modes: [4, 11],
      player_perspectives: [5, 12],
      involved_companies: [6],
      similar_games: [119172],
      franchise: 7,
      age_ratings: [8],
      url: 'https://www.igdb.com/games/baldurs-gate-3',
    };
    const map = (entries) => new Map(entries.map((entry) => [String(entry.id), entry]));
    const entities = {
      genre: map([{ id: 1, name: 'Role-playing (RPG)' }]),
      theme: map([{ id: 2, name: 'Dystopia' }]),
      keyword: map([
        { id: 3, name: 'Open World' },
        { id: 10, name: 'based on - comics' },
        { id: 13, name: 'western' },
        { id: 14, name: 'steam cloud' },
        { id: 15, name: 'boss fight' },
      ]),
      game_mode: map([
        { id: 4, name: 'Single player' },
        { id: 11, name: 'Text' },
      ]),
      player_perspective: map([
        { id: 5, name: 'Third person' },
        { id: 12, name: 'Text' },
      ]),
      involved_company: map([{ id: 6, company: 9, developer: true, publisher: true }]),
      company: map([{ id: 9, name: 'Larian Studios' }]),
      franchise: map([{ id: 7, name: "Baldur's Gate" }]),
      collection: new Map(),
      age_rating: map([{ id: 8, category: 'ESRB', rating: 'M' }]),
      age_rating_category: new Map(),
    };
    const entry = buildIgdbEntry(work, game, {
      index: { igdb: { 119171: id, 119172: other } },
      vocabulary,
      entities,
    });
    assert.deepEqual(validateEntry(entry, work, vocabulary), []);
    assert.deepEqual(entry.metadata.tags, ['Dystopia']);
    assert.ok(entry.metadata.gameplayMechanics.includes('Role-Playing'));
    assert.ok(entry.metadata.gameplayMechanics.includes('Open World'));
    assert.ok(entry.metadata.gameplayMechanics.includes('Boss Fight'));
    assert.equal(entry.unmappedTerms.includes('steam cloud'), false);
    assert.deepEqual(entry.metadata.gameModes, ['Single-Player', 'Text-Based']);
    assert.equal(entry.metadata.source, 'comic book');
    assert.equal(entry.unmappedTerms.includes('based on - comics'), false);
    assert.deepEqual(entry.metadata.cameraPerspectives, ['Third-Person', 'Text']);
    assert.deepEqual(entry.metadata.developers, ['Larian Studios']);
    assert.deepEqual(entry.metadata.publishers, ['Larian Studios']);
    assert.deepEqual(entry.metadata.recommendations, [other]);
    assert.deepEqual(entry.metadata.contentRatings, [{ country: 'US', rating: 'M' }]);
  });
});
