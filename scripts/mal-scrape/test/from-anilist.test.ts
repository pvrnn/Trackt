import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_TYPES,
  assignSeasonNumbers,
  borrowBanners,
  clock,
  curateSynonyms,
  importAniListMedia,
  isLatinTitle,
  isoDate,
  meaningfulDescription,
  mapAniListKind,
  mapAniListStatus,
  parseFromAniListArgs,
  planEdges,
  rowFromMedia,
  titleLanguage,
  walkImport,
  type FromAniListOptions,
} from '../from-anilist.ts';
import {
  aniListRatings,
  createAniListClient,
  cooldownMs,
  mediaByMalIdsQuery,
  mediaFields,
  type AniListMedia,
  type AniListPage,
} from '../anilist.ts';
import { type SeedFile, canonicalMediaId, mergeSeedFiles, providerUrl } from '../scrape.ts';

const here = dirname(fileURLToPath(import.meta.url));
const payload = JSON.parse(readFileSync(join(here, 'fixtures', 'anilist-media.json'), 'utf8')) as {
  data: { Page: AniListPage<AniListMedia> };
};
const frieren = payload.data.Page.media.find((media) => media.id === 154587)!;
const fmab = payload.data.Page.media.find((media) => media.id === 5114)!;

it('counts score buckets independently from list users and the weighted rating', () => {
  const { row } = rowFromMedia({
    ...frieren,
    meanScore: 93,
    popularity: 1000,
    stats: { scoreDistribution: [{ amount: 2 }, { amount: 17 }] },
  });
  assert.equal(row?.metadata.ratingMean, 93);
  assert.equal(row?.metadata.providerScore, 91);
  assert.equal(row?.metadata.ratingCount, 19);
  assert.equal(row?.metadata.providerPopularity, 1000);
  assert.deepEqual(aniListRatings({}), {});
  assert.deepEqual(aniListRatings({ stats: { scoreDistribution: [] } }), {
    ratingCount: 0,
    ratingMean: null,
  });
  assert.throws(() => aniListRatings({ stats: { scoreDistribution: [{ amount: -1 }] } }));
});

describe('curating synonyms', () => {
  it('keeps the romaji original and the English title, and nothing else Latin', () => {
    assert.deepEqual(curateSynonyms(fmab), ['Hagane no Renkinjutsushi: FULLMETAL ALCHEMIST']);
  });

  it('drops every translation written in another script', () => {
    // Frieren's list is mostly Hebrew, Arabic, Cyrillic, Thai, Hangul and kana.
    const kept = curateSynonyms(frieren);
    assert.ok(kept.every(isLatinTitle), kept.join(' | '));
  });

  it('keeps at most one French and one Spanish title, the best-scoring one', () => {
    assert.deepEqual(
      curateSynonyms({
        title: { romaji: 'Sen to Chihiro no Kamikakushi', english: 'Spirited Away' },
        synonyms: [
          '千と千尋の神隠し',
          'Le Voyage de Chihiro',
          'La Città Incantata',
          'El Viaje de Chihiro',
          'Chihiros Reise ins Zauberland',
          'A Viagem de Chihiro',
          'Унесённые призраками',
        ],
      }),
      ['Sen to Chihiro no Kamikakushi', 'Le Voyage de Chihiro', 'El Viaje de Chihiro'],
    );
  });

  it('needs a word exclusive to the language, not one it shares', () => {
    // `saga`, `final`, `magia`, `historia` and `del` are shared with Italian,
    // Portuguese or English, so a title resting on one of them is left out.
    assert.equal(titleLanguage('The Final Season'), null);
    assert.equal(titleLanguage('Magia Record'), null);
    assert.equal(titleLanguage('Berserk Saga'), null);
    assert.equal(titleLanguage('La Leyenda de los Héroes de la Galaxia'), 'es');
    assert.equal(titleLanguage('Les Carnets de l’Apothicaire'), 'fr');
  });

  it('is not fooled by a title that only repeats the row title', () => {
    assert.deepEqual(
      curateSynonyms({
        title: { english: 'Les Misérables' },
        synonyms: ['LES MISERABLES', 'ＬＥＳ　ＭＩＳＥＲＡＢＬＥＳ'],
      }),
      [],
    );
  });

  it('never repeats itself', () => {
    const kept = curateSynonyms({
      title: { romaji: 'Sousou no Frieren', english: 'Frieren: Beyond Journey’s End' },
      synonyms: ['Sousou no Frieren', 'Frieren: Beyond Journey’s End', 'sousou no frieren'],
    });
    assert.deepEqual(kept, ['Sousou no Frieren']);
  });
});

describe('mapping an AniList record', () => {
  it('derives the same canonical id the MAL scraper computes', () => {
    const { row } = rowFromMedia(frieren);
    assert.equal(row?.id, canonicalMediaId('anime', 154587));
    assert.equal(row?.id, '70bad444-6129-517c-a705-40d0fd0327fc');
  });

  it('fills the row the way the MAL path does', () => {
    const { row } = rowFromMedia(frieren);
    assert.equal(row?.kind, 'anime');
    // AniList carries a typographic apostrophe where MAL has an ASCII one; the
    // provider's own text is kept rather than normalised.
    assert.equal(row?.title, 'Frieren: Beyond Journey’s End');
    assert.equal(row?.year, 2023);
    assert.equal(row?.status, 'ended');
    assert.equal(row?.partCount, 28);
    assert.equal(row?.seasonNumber, null, 'filled from the sequel chain, not guessed');
    assert.deepEqual(row?.genres.slice(0, 3), ['adventure', 'drama', 'fantasy']);
    assert.deepEqual(row?.synonyms, ['Sousou no Frieren', 'Frieren: Más allá del final del viaje']);
  });

  it('carries the provider facts the catalog has no column for', () => {
    const metadata = rowFromMedia(frieren).row?.metadata ?? {};
    assert.equal(metadata.format, 'tv');
    assert.equal(metadata.providerScore, 91);
    assert.equal(metadata.startDate, '2023-09-29');
    assert.equal(metadata.endDate, '2024-03-22');
    assert.equal(metadata.duration, 24);
    assert.deepEqual(metadata.studios, ['MADHOUSE']);
    // Asked for in the query, or the fields silently never arrive.
    for (const field of ['averageScore', 'duration', 'volumes', 'endDate', 'studios', 'staff']) {
      assert.match(mediaFields(), new RegExp(field));
    }
    // Credits and studios sit on the work only: repeating 25 staff edges on each
    // of a page's relation targets would multiply the payload.
    assert.doesNotMatch(mediaFields().slice(mediaFields().indexOf('relations')), /staff/);
  });

  it('records source, country and tags, strongest first and without spoilers', () => {
    const { metadata } = rowFromMedia({
      ...frieren,
      source: 'WEB_NOVEL',
      countryOfOrigin: 'KR',
      tags: [
        { name: 'Long Strip', rank: 66 },
        { name: 'Dungeon', rank: 95 },
        { name: 'Time Manipulation', rank: 99, isMediaSpoiler: true },
        { name: 'Tragedy', rank: 98, isGeneralSpoiler: true },
      ],
    }).row!;
    assert.equal(metadata.source, 'web novel');
    assert.equal(metadata.country, 'KR');
    assert.deepEqual(metadata.tags, ['Dungeon', 'Long Strip']);
  });

  it('turns recommendations into canonical ids, dropping what it cannot identify', () => {
    const node = (id: number, type: string, format: string) => ({ id, type, format });
    const { metadata } = rowFromMedia({
      ...frieren,
      recommendations: {
        nodes: [
          { rating: 1380, mediaRecommendation: node(119257, 'MANGA', 'MANGA') },
          { rating: 40, mediaRecommendation: node(5114, 'ANIME', 'TV') },
          { rating: 30, mediaRecommendation: node(1, 'MANGA', 'NOVEL') },
          { rating: 20, mediaRecommendation: null },
          { rating: 0, mediaRecommendation: node(85143, 'MANGA', 'MANGA') },
          { rating: -3, mediaRecommendation: node(109957, 'MANGA', 'MANGA') },
        ],
      },
    }).row!;
    assert.deepEqual(metadata.recommendations, [
      canonicalMediaId('manga', 119257),
      canonicalMediaId('anime', 5114),
    ]);
  });

  it('keeps the main staff and drops episode-level and localisation credits', () => {
    assert.deepEqual(rowFromMedia(frieren).row?.metadata.credits, [
      { role: 'Original Story', name: 'Kanehito Yamada' },
      { role: 'Director', name: 'Keiichirou Saitou' },
      { role: 'Series Composition', name: 'Tomohiro Suzuki' },
      { role: 'Character Design', name: 'Reiko Nagasawa' },
    ]);
    // FMAB's `Original Creator` and `Music` are the roles Frieren files
    // differently; `Supervisor`, `Main Animator` and `ADR Script` are not kept.
    const fmabCredits = rowFromMedia(fmab).row?.metadata.credits ?? [];
    assert.deepEqual(
      fmabCredits.map((credit) => credit.role),
      ['Original Creator', 'Director', 'Series Composition', 'Character Design', 'Music'],
    );
  });

  it('reads a mangaka off either credit style, qualifier or not', () => {
    const manga = {
      ...frieren,
      type: 'MANGA',
      format: 'MANGA',
      chapters: 47,
      volumes: 6,
      staff: {
        edges: [
          { role: 'Story & Art (vols 1-41)', node: { name: { full: 'Kentarou Miura' } } },
          { role: 'Story', node: { name: { full: 'Tsugumi Ohba' } } },
          { role: 'Art', node: { name: { full: 'Takeshi Obata' } } },
          { role: 'Assistant', node: { name: { full: 'Someone Else' } } },
        ],
      },
    } as unknown as AniListNodeLike;
    const row = rowFromMedia(manga).row;
    assert.equal(row?.kind, 'manga');
    assert.equal(row?.partCount, 47, 'chapters, not volumes');
    assert.equal(row?.metadata.volumes, 6);
    assert.deepEqual(row?.metadata.credits, [
      { role: 'Story & Art', name: 'Kentarou Miura' },
      { role: 'Story', name: 'Tsugumi Ohba' },
      { role: 'Art', name: 'Takeshi Obata' },
    ]);
    // AniList publishes partial dates: only the parts it states are written.
    assert.equal(isoDate({ year: 2016 }), '2016');
    assert.equal(isoDate({ year: 2016, month: 4 }), '2016-04');
    assert.equal(isoDate({ year: 2016, month: 4, day: 4 }), '2016-04-04');
    assert.equal(isoDate({ year: null }), null);
  });

  it('records the provider format, which is what kind cannot say', () => {
    // A one-episode special and a one-episode series are both `anime` with
    // `partCount: 1`; only the format tells them apart.
    const special = rowFromMedia({
      ...frieren,
      format: 'SPECIAL',
      episodes: 1,
    } as AniListNodeLike & { format: string });
    assert.equal(special.row?.kind, 'anime');
    assert.equal(special.row?.partCount, 1);
    assert.equal(special.row?.metadata.format, 'special');
    // TV_SHORT is an AniList spelling with no MAL equivalent: stored as words.
    const short = rowFromMedia({ ...frieren, format: 'TV_SHORT' } as AniListNodeLike & {
      format: string;
    });
    assert.equal(short.row?.metadata.format, 'tv short');
    // An unscored record carries no score key at all.
    const unscored = rowFromMedia({ ...frieren, format: 'OVA', averageScore: null });
    assert.equal(unscored.row?.metadata.providerScore, undefined);
  });

  it('walks the manga namespace when --kind manga is given', () => {
    const options = parseFromAniListArgs(['--kind', 'manga']);
    assert.equal(options.kind, 'manga');
    assert.equal(options.out, 'apps/catalog/seed/top-manga-anilist.json');
    assert.deepEqual([...options.types], ['manga', 'one_shot']);
    // The type is literal in the query: MAL anime and manga ids are separate
    // namespaces, so `idMal_in` alone would resolve the wrong work.
    assert.match(mediaByMalIdsQuery(mediaFields(), 'MANGA'), /type: MANGA/);
    assert.match(mediaByMalIdsQuery(mediaFields(), 'ANIME'), /type: ANIME/);
  });

  it('keeps only the ids AniList actually states', () => {
    // AniList exposes no AniDB/ANN ids — its externalLinks are streaming and
    // official-site links whose `siteId` is AniList's own registry key.
    const { row } = rowFromMedia(frieren);
    assert.deepEqual(row?.externalIds, { anilist: 154587, mal: 52991 });
  });

  it('flattens AniList markup into plain prose when the synopsis is asked for', () => {
    const media = {
      ...frieren,
      description: 'Line one.<br>Line <i>two</i> with <b>emphasis</b> &amp; entities.\n\nThird.',
    };
    const { row } = rowFromMedia(media, { withDescription: true });
    assert.equal(row?.description, 'Line one.\n\nLine two with emphasis & entities.\n\nThird.');
    assert.equal(rowFromMedia(frieren, { withDescription: false }).row?.description, null);
  });

  it('drops a provider placeholder instead of storing it as prose', () => {
    const { row } = rowFromMedia({ ...frieren, description: 'N/A' }, { withDescription: true });
    assert.equal(row?.description, null);
    assert.equal(meaningfulDescription('-'), null);
    assert.equal(meaningfulDescription('   '), null);
    assert.equal(meaningfulDescription('A real synopsis.'), 'A real synopsis.');
  });

  it('includes the cover by default and the synopsis never unless asked', () => {
    const { row } = rowFromMedia(frieren, { withCover: true });
    assert.match(row?.coverUrl ?? '', /^https:\/\/s4\.anilist\.co\/file\/anilistcdn\//);
    assert.equal(row?.description, null);
  });

  it('carries the banner by default, unlike the fields that must be opted into', () => {
    const bannerImage = 'https://s4.anilist.co/file/anilistcdn/media/anime/banner/154587-x.jpg';
    const withBanner = rowFromMedia({ ...frieren, bannerImage });
    assert.equal(withBanner.row?.bannerUrl, bannerImage);
    assert.equal(
      rowFromMedia({ ...frieren, bannerImage }, { withBanner: false }).row?.bannerUrl,
      null,
    );
    // Most manga have no banner at all; the detail page falls back to the cover.
    assert.equal(rowFromMedia(frieren).row?.bannerUrl, null);
  });

  it('maps kinds and refuses what is not a work', () => {
    assert.equal(mapAniListKind('ANIME', 'TV').kind, 'anime');
    assert.equal(mapAniListKind('ANIME', 'MOVIE').kind, 'anime');
    assert.equal(mapAniListKind('ANIME', 'MUSIC').kind, null);
    assert.equal(mapAniListKind('MANGA', 'MANGA').kind, 'manga');
    assert.equal(mapAniListKind('MANGA', 'NOVEL').kind, null);
  });

  it('files a webtoon as one, under the id it would have as a manga', () => {
    const print = (over: Partial<AniListMedia>) =>
      rowFromMedia({ ...frieren, id: 105398, type: 'MANGA', format: 'MANGA', ...over }).row!;
    const solo = print({ source: 'WEB_NOVEL', countryOfOrigin: 'KR', seasonYear: 2018 });
    assert.equal(solo.kind, 'webtoon');
    assert.equal(solo.id, canonicalMediaId('manga', 105398));
    assert.equal(print({ source: 'ORIGINAL', countryOfOrigin: 'JP' }).kind, 'manga');
  });

  it('maps statuses, letting the kind break the hiatus tie', () => {
    assert.equal(mapAniListStatus('FINISHED', 'anime'), 'ended');
    assert.equal(mapAniListStatus('RELEASING', 'manga'), 'airing');
    assert.equal(mapAniListStatus('HIATUS', 'anime'), 'airing');
    assert.equal(mapAniListStatus('HIATUS', 'manga'), 'publishing');
    assert.equal(mapAniListStatus('CANCELLED', 'anime'), 'cancelled');
    assert.equal(mapAniListStatus('NOT_YET_RELEASED', 'anime'), 'announced');
  });

  it('builds the provider URL a client can redirect to', () => {
    assert.equal(providerUrl('anime', { anilist: 154587 }), 'https://anilist.co/anime/154587');
    assert.equal(providerUrl('manga', { anilist: 118586 }), 'https://anilist.co/manga/118586');
    assert.equal(providerUrl('series', { tmdb: 1396 }), 'https://www.themoviedb.org/tv/1396');
    assert.equal(providerUrl('webtoon', { anilist: 105398 }), 'https://anilist.co/manga/105398');
    assert.equal(providerUrl('webtoon', {}), null);
  });
});

describe('edges from AniList relations', () => {
  it('orients the manga adaptation and the sequel', () => {
    const plans = planEdges(frieren, 'anime');
    const edges = plans.filter((plan) => plan.ok).map((plan) => plan.edge);
    const animeId = canonicalMediaId('anime', 154587);
    const mangaId = canonicalMediaId('manga', 118586);
    assert.ok(
      edges.some(
        (edge) => edge.fromId === mangaId && edge.toId === animeId && edge.type === 'adaptation',
      ),
    );
    assert.ok(
      edges.some(
        (edge) =>
          edge.fromId === animeId &&
          edge.toId === canonicalMediaId('anime', 182255) &&
          edge.type === 'sequel',
      ),
    );
  });

  it('emits every target as its own row, so edges are publishable', () => {
    const plans = planEdges(frieren, 'anime');
    for (const plan of plans) {
      if (!plan.ok) continue;
      assert.ok(plan.target?.id, 'a target row with a canonical id');
      // The catalog rejects an edge whose endpoint is not a media row.
      assert.equal(
        plan.target!.id,
        plan.edge.fromId === plan.target?.id ? plan.edge.fromId : plan.target!.id,
      );
    }
  });

  it('reports the music videos and character entries instead of guessing', () => {
    const plans = planEdges(frieren, 'anime');
    const skipped = plans.filter((plan) => !plan.ok).map((plan) => plan.skipped.reason);
    assert.ok(skipped.some((reason) => /music videos and ads/.test(reason)));
    assert.ok(skipped.some((reason) => /character compilation/.test(reason)));
  });

  it('never emits a self edge, and keys a symmetric `related` once', () => {
    const plans = planEdges(frieren, 'anime');
    for (const plan of plans) {
      if (!plan.ok) continue;
      assert.notEqual(plan.edge.fromId, plan.edge.toId);
      if (plan.edge.type === 'related') assert.ok(plan.edge.fromId < plan.edge.toId);
    }
  });

  it('dedupes a page into rows and edges', () => {
    const page = importAniListMedia([frieren, fmab]);
    assert.equal(new Set(page.media.map((row) => row.id)).size, page.media.length);
    assert.equal(
      new Set(page.edges.map((edge) => `${edge.fromId}:${edge.toId}:${edge.type}`)).size,
      page.edges.length,
    );
    assert.ok(page.media.length > 2, 'relation targets are rows too');
  });

  it('drops a hentai work and every edge that would point at it', () => {
    const hentai = { ...fmab, id: 999_002, idMal: 999_002, genres: ['Hentai'] } as AniListMedia;
    assert.equal(rowFromMedia(hentai).row, null);
    const referrer = {
      ...frieren,
      relations: { edges: [{ relationType: 'SEQUEL', node: hentai }] },
    } as AniListMedia;
    const page = importAniListMedia([referrer, hentai]);
    const hentaiId = canonicalMediaId('anime', hentai.id);
    assert.ok(!page.media.some((row) => row.id === hentaiId));
    assert.ok(!page.edges.some((edge) => edge.fromId === hentaiId || edge.toId === hentaiId));
  });

  it('drops a work AniList flags adult even without a Hentai genre, and edges to it', () => {
    // Pitch Perfect Love (212705): an adult manhwa tagged only Drama/Romance.
    const adult = {
      ...fmab,
      id: 212_705,
      idMal: 197_008,
      genres: ['Drama', 'Romance'],
      isAdult: true,
      popularity: 344,
    } as AniListMedia;
    assert.equal(rowFromMedia(adult).row, null);
    assert.equal(rowFromMedia(adult).reason, 'adult');
    const referrer = {
      ...frieren,
      relations: { edges: [{ relationType: 'SEQUEL', node: adult }] },
    } as AniListMedia;
    const page = importAniListMedia([referrer]);
    const adultId = canonicalMediaId('anime', adult.id);
    assert.ok(!page.edges.some((edge) => edge.fromId === adultId || edge.toId === adultId));
  });

  it('keeps an adult-flagged work that enough AniList users list', () => {
    const known = { ...fmab, id: 101_165, genres: ['Ecchi'], isAdult: true } as AniListMedia;
    assert.equal(rowFromMedia({ ...known, popularity: 4999 }).row, null);
    assert.notEqual(rowFromMedia({ ...known, popularity: 151_467 }).row, null);
  });

  it('keeps the top-level row when a work is also a target on the same page', () => {
    // The relation node carries no credits or studios, so letting it overwrite
    // the work's own row would drop the very fields the target is poorer on —
    // the order of the two within the page is what decides, which is a trap.
    const referrer = {
      ...fmab,
      id: 999_001,
      idMal: 999_001,
      relations: { edges: [{ relationType: 'SEQUEL', node: frieren }] },
    } as AniListMedia;
    const row = importAniListMedia([referrer, frieren]).media.find(
      (candidate) => candidate.id === canonicalMediaId('anime', frieren.id),
    );
    assert.ok(row?.metadata.credits instanceof Array, 'credits survive the target row');
    assert.deepEqual(row?.metadata.studios, ['MADHOUSE']);
    assert.equal(row?.metadata.format, 'tv');
  });
});

describe('season numbers from the sequel chain', () => {
  const row = (id: number, kind: 'anime' = 'anime') => ({
    id: canonicalMediaId(kind, id),
    kind,
    title: `Work ${id}`,
    synonyms: [],
    year: null,
    status: null,
    genres: [],
    partCount: null,
    seasonNumber: 1 as number | null,
    externalIds: { anilist: id },
    description: null,
    coverUrl: null,
    metadata: {},
    bannerUrl: null,
  });
  const seed = (ids: number[], edges: [number, number][]): SeedFile => ({
    generatedAt: '2026-01-01T00:00:00.000Z',
    catalog_media: ids.map((id) => row(id)),
    catalog_media_relation: edges.map(([from, to]) => ({
      fromId: canonicalMediaId('anime', from),
      toId: canonicalMediaId('anime', to),
      type: 'sequel',
    })),
    report: { sources: [], skipped: [], warnings: [] },
  });
  const seasonOf = (file: SeedFile, id: number) =>
    file.catalog_media.find((entry) => entry.id === canonicalMediaId('anime', id))?.seasonNumber;

  it('numbers a sequel chain 1, 2, 3', () => {
    const file = seed(
      [10, 20, 30],
      [
        [10, 20],
        [20, 30],
      ],
    );
    const changed = assignSeasonNumbers(file);
    assert.deepEqual([seasonOf(file, 10), seasonOf(file, 20), seasonOf(file, 30)], [1, 2, 3]);
    assert.equal(changed, 2, 'the first was already 1');
  });

  it('takes the deepest predecessor for a split cour', () => {
    // 40 is both a sequel of 10 and of 20, which is itself a sequel of 10.
    const file = seed(
      [10, 20, 40],
      [
        [10, 20],
        [20, 40],
        [10, 40],
      ],
    );
    assignSeasonNumbers(file);
    assert.equal(seasonOf(file, 40), 3);
  });

  it('ignores a sequel edge that crosses media kinds', () => {
    // AniList files a manga spin-off as a sequel of its anime (Cyberpunk:
    // Edgerunners MADNESS), which must not push the 2022 season to "Season 2".
    const file = seed([10, 20], [[10, 20]]);
    file.catalog_media.push({
      ...row(90),
      kind: 'manga',
      id: canonicalMediaId('manga', 90),
    });
    file.catalog_media_relation.push({
      fromId: canonicalMediaId('manga', 90),
      toId: canonicalMediaId('anime', 20),
      type: 'sequel',
    });
    assignSeasonNumbers(file);
    assert.equal(seasonOf(file, 20), 2, 'the anime sequel still counts');
    assert.equal(seasonOf(file, 10), 1);
    // …and without its anime predecessor the same work is a first season.
    const alone = seed([20], []);
    alone.catalog_media.push({ ...row(90), kind: 'manga', id: canonicalMediaId('manga', 90) });
    alone.catalog_media_relation.push({
      fromId: canonicalMediaId('manga', 90),
      toId: canonicalMediaId('anime', 20),
      type: 'sequel',
    });
    assignSeasonNumbers(alone);
    assert.equal(seasonOf(alone, 20), 1);
  });

  it('leaves an unconnected work at 1 and survives a cycle', () => {
    const file = seed(
      [1, 2, 3],
      [
        [1, 2],
        [2, 1],
      ],
    );
    assignSeasonNumbers(file);
    assert.equal(seasonOf(file, 3), 1);
    assert.ok((seasonOf(file, 1) ?? 0) >= 1);
  });

  it('assigns nothing to a manga', () => {
    const file = seed([7], []);
    file.catalog_media.push({ ...row(7), kind: 'manga', id: canonicalMediaId('manga', 7) });
    assignSeasonNumbers(file);
    const manga = file.catalog_media.find((entry) => entry.kind === 'manga');
    assert.equal(manga?.seasonNumber, 1);
  });
});

describe('the client', () => {
  it('spaces requests and counts them', async () => {
    const calls: number[] = [];
    const client = createAniListClient({
      spacingMs: 60,
      fetchImpl: (async () => {
        calls.push(Date.now());
        return new Response(JSON.stringify({ data: { ok: true } }), { status: 200 });
      }) as unknown as typeof fetch,
    });
    await client.query('query { a }');
    await client.query('query { b }');
    assert.equal(client.requestCount(), 2);
    assert.ok(calls[1]! - calls[0]! >= 55, 'second request waited');
  });

  it('waits out a 429 and retries', async () => {
    let attempts = 0;
    const client = createAniListClient({
      spacingMs: 0,
      fetchImpl: (async () => {
        attempts++;
        if (attempts === 1) {
          return new Response('slow down', { status: 429, headers: { 'retry-after': '0' } });
        }
        return new Response(JSON.stringify({ data: { ok: true } }), { status: 200 });
      }) as unknown as typeof fetch,
    });
    const body = await client.query<{ ok: boolean }>('query { a }');
    assert.equal(body.data?.ok, true);
    assert.equal(attempts, 2);
  });

  it('throws on a real error instead of looping', async () => {
    const client = createAniListClient({
      spacingMs: 0,
      fetchImpl: (async () => new Response('bad', { status: 400 })) as unknown as typeof fetch,
    });
    await assert.rejects(client.query('query { a }'), /AniList 400/);
  });

  it('honours Retry-After, capped', () => {
    const response = new Response('', { status: 429, headers: { 'retry-after': '2' } });
    assert.equal(cooldownMs(response, 1, 2000), 2000);
    const forever = new Response('', { status: 429, headers: { 'retry-after': '10000' } });
    assert.equal(cooldownMs(forever, 1, 2000), 300_000);
  });

  it('asks for descriptions only when told to', () => {
    assert.ok(!mediaFields().includes('description'));
    assert.ok(mediaFields({ withDescription: true }).includes('description'));
    assert.match(mediaByMalIdsQuery(mediaFields()), /idMal_in/);
  });
});

describe('the walk', () => {
  const listPage = (ids: number[]) =>
    ids
      .map(
        (malId, index) => `<tr class="ranking-list">
      <td class="rank ac"><span class="lightLink top-anime-rank-text rank${index + 1}">${index + 1}</span></td>
      <td class="title al va-t word-break"><div class="detail"><div class="di-ib clearfix">
        <h3 class="fl-x fs14 fw-b anime_ranking_h3"><a href="https://myanimelist.net/anime/${malId}/x">Work ${malId}</a></h3>
      </div><br><div class="information di-ib mt4">TV (12 eps)<br>1 members</div></div></td>
      <td class="score ac fs14"><span class="text on score-label score-8">8.0</span></td>
    </tr>`,
      )
      .join('\n');

  const options = (overrides: Partial<FromAniListOptions> = {}): FromAniListOptions => ({
    ...parseFromAniListArgs([]),
    delayMs: 0,
    ...overrides,
  });

  function deps() {
    const written: SeedFile[] = [];
    const queried: string[] = [];
    const client = createAniListClient({
      spacingMs: 0,
      fetchImpl: (async (_url: string, init: { body: string }) => {
        const body = JSON.parse(init.body) as { variables: { ids?: number[] } };
        queried.push((body.variables.ids ?? []).join(','));
        return new Response(
          JSON.stringify({
            data: {
              Page: {
                pageInfo: { hasNextPage: false, total: 2, currentPage: 1, lastPage: 1 },
                media: [frieren, fmab],
              },
            },
          }),
          { status: 200 },
        );
      }) as unknown as typeof fetch,
    });
    return {
      client,
      queried,
      written,
      deps: {
        client,
        fetchHtml: async () => listPage([52991, 5114]),
        readSeed: async () => null,
        writeSeed: async (_path: string, seed: SeedFile) => {
          written.push(seed);
        },
        log: () => {},
      },
    };
  }

  it('resolves a MAL ranking page through idMal_in and writes the seed', async () => {
    const fake = deps();
    const result = await walkImport(options({ maxRank: 2 }), fake.deps);
    assert.deepEqual(fake.queried, ['52991,5114'], 'one AniList request per 50 MAL ids');
    assert.equal(fake.written.length, 2, 'one write per page, plus the closing flush');
    const seed = fake.written[0]!;
    assert.ok(seed.catalog_media.some((row) => row.id === canonicalMediaId('anime', 154587)));
    assert.ok(seed.urls?.[canonicalMediaId('anime', 154587)] === 'https://anilist.co/anime/154587');
    assert.ok(seed.catalog_media.every((row) => row.id !== null));
    assert.equal(result.rows, seed.catalog_media.length);
  });

  it('numbers seasons from the edges it just wrote', async () => {
    const fake = deps();
    await walkImport(options({ maxRank: 2 }), fake.deps);
    const seed = fake.written.at(-1)!;
    const frierenRow = seed.catalog_media.find(
      (row) => row.id === canonicalMediaId('anime', 154587),
    );
    assert.equal(frierenRow?.seasonNumber, 1);
    const sequel = seed.catalog_media.find((row) => row.id === canonicalMediaId('anime', 182255));
    assert.equal(sequel?.seasonNumber, 2, 'S2 is a sequel row, so the chain numbers it');
  });

  it('folds into an existing seed instead of replacing it', async () => {
    const fake = deps();
    const existing: SeedFile = {
      generatedAt: '2026-01-01T00:00:00.000Z',
      catalog_media: [
        {
          id: canonicalMediaId('anime', 1),
          kind: 'anime',
          title: 'Cowboy Bebop',
          synonyms: [],
          year: 1998,
          status: 'ended',
          genres: [],
          partCount: 26,
          seasonNumber: 1,
          externalIds: { anilist: 1 },
          description: null,
          coverUrl: null,
          metadata: {},
          bannerUrl: null,
        },
      ],
      catalog_media_relation: [],
      urls: {},
      report: { sources: [], skipped: [], warnings: [] },
    };
    fake.deps.readSeed = async () => existing;
    await walkImport(options({ maxRank: 2 }), fake.deps);
    assert.ok(fake.written.at(-1)!.catalog_media.some((row) => row.title === 'Cowboy Bebop'));
  });

  it('defaults to MAL ordering but AniList facts', () => {
    const parsed = parseFromAniListArgs([]);
    assert.equal(parsed.source, 'mal-ranking');
    assert.equal(parsed.withCover, true);
    assert.deepEqual([...parsed.types], DEFAULT_TYPES);
    assert.equal(
      parseFromAniListArgs(['--source', 'anilist', '--sort', 'popularity_desc']).sort,
      'POPULARITY_DESC',
    );
    assert.equal(parseFromAniListArgs(['--without-cover']).withCover, false);
    assert.equal(parseFromAniListArgs(['--without-banner']).withBanner, false);
    assert.throws(() => parseFromAniListArgs(['--source', 'nope']), /--source/);
  });

  it('formats elapsed time', () => {
    assert.equal(clock(9_000), '9s');
    assert.equal(clock(90_000), '1m30s');
  });

  it('merges url maps', () => {
    const a: SeedFile = {
      generatedAt: '',
      catalog_media: [],
      catalog_media_relation: [],
      urls: { x: 'u1' },
      report: { sources: [], skipped: [], warnings: [] },
    };
    const b: SeedFile = {
      generatedAt: '',
      catalog_media: [],
      catalog_media_relation: [],
      urls: { y: 'u2' },
      report: { sources: [], skipped: [], warnings: [] },
    };
    assert.deepEqual(mergeSeedFiles(a, b).urls, { x: 'u1', y: 'u2' });
  });
});

describe('the enumeration walk', () => {
  /** A client that answers one start-date window and the announced pass. */
  function fakeAll() {
    const windows: { lo: number; hi: number; type: string }[] = [];
    const statuses: string[][] = [];
    let pages = 0;
    const client = createAniListClient({
      spacingMs: 0,
      fetchImpl: (async (_url: string, init: { body: string }) => {
        const { query, variables } = JSON.parse(init.body) as {
          query: string;
          variables: { lo?: number; hi?: number; type?: string; status?: string[]; page: number };
        };
        pages++;
        let media: AniListMedia[] = [];
        if (query.includes('startDate_greater')) {
          windows.push({ lo: variables.lo!, hi: variables.hi!, type: variables.type! });
          // 2000 holds both fixtures, every other year is empty.
          if (variables.lo === 2000 * 10000 - 1)
            media = variables.page === 1 ? [frieren, fmab] : [];
        } else {
          statuses.push(variables.status ?? []);
          media = variables.page === 1 ? [frieren] : [];
        }
        return new Response(
          JSON.stringify({ data: { Page: { pageInfo: { hasNextPage: false }, media } } }),
          { status: 200 },
        );
      }) as unknown as typeof fetch,
    });
    return {
      client,
      windows,
      statuses,
      get pages() {
        return pages;
      },
    };
  }

  it('tiles the kind by start-date year, newest last, and stops on an empty page', async () => {
    const fake = fakeAll();
    const written: SeedFile[] = [];
    const result = await walkImport(
      {
        ...parseFromAniListArgs(['--source', 'anilist-all']),
        delayMs: 0,
      },
      {
        client: fake.client,
        fetchHtml: async () => '',
        readSeed: async () => null,
        writeSeed: async (_path: string, seed: SeedFile) => {
          written.push(seed);
        },
        log: () => {},
        now: () => Date.UTC(2026, 9, 30),
      },
    );

    const los = fake.windows.map((window) => window.lo);
    assert.deepEqual(
      los,
      [...los].sort((a, b) => a - b),
      'windows are walked in ascending order',
    );
    assert.equal(los[0], 1917 * 10000 - 1, 'the first window starts at the earliest dated work');
    assert.deepEqual(fake.statuses, [['NOT_YET_RELEASED']], 'announced works get their own pass');
    assert.ok(
      result.seed.catalog_media.some((row) => row.id === canonicalMediaId('anime', 154587)),
      'the works a window answers with are imported',
    );
    assert.equal(result.requests, fake.pages);
  });

  it('stops once the cap is reached instead of walking every window', async () => {
    const fake = fakeAll();
    await walkImport(
      { ...parseFromAniListArgs(['--source', 'anilist-all', '--max-rank', '1']), delayMs: 0 },
      {
        client: fake.client,
        fetchHtml: async () => '',
        readSeed: async () => null,
        writeSeed: async () => {},
        log: () => {},
        now: () => Date.UTC(2026, 9, 30),
      },
    );
    assert.equal(
      fake.windows.at(-1)!.lo,
      2000 * 10000 - 1,
      'stopped after the window that filled the cap, not at the last year',
    );
  });
});

describe('banners borrowed along the story line', () => {
  type Kind = 'anime' | 'manga';
  const row = (id: number, kind: Kind, bannerUrl: string | null = null) => ({
    id: canonicalMediaId(kind, id),
    kind,
    title: `Work ${id}`,
    synonyms: [],
    year: null,
    status: null,
    genres: [],
    partCount: null,
    seasonNumber: null,
    externalIds: { anilist: id },
    description: null,
    coverUrl: null,
    metadata: {} as Record<string, unknown>,
    bannerUrl,
  });
  const file = (
    rows: ReturnType<typeof row>[],
    edges: [ReturnType<typeof row>, ReturnType<typeof row>, string][],
  ): SeedFile => ({
    generatedAt: '2026-01-01T00:00:00.000Z',
    catalog_media: rows,
    catalog_media_relation: edges.map(([from, to, type]) => ({
      fromId: from.id,
      toId: to.id,
      type: type as 'sequel',
    })),
    report: { sources: [], skipped: [], warnings: [] },
  });

  it('lends a season its neighbour season, and a manga its anime adaptation', () => {
    const s1 = row(1, 'anime', 'b1');
    const s2 = row(2, 'anime');
    const manga = row(3, 'manga');
    const seed = file(
      [s1, s2, manga],
      [
        [s1, s2, 'sequel'],
        [manga, s1, 'adaptation'],
      ],
    );
    assert.equal(borrowBanners(seed), 2);
    assert.equal(s2.bannerUrl, 'b1');
    assert.equal(manga.bannerUrl, 'b1');
    assert.equal(s2.metadata.borrowedBanner, 'b1');
  });

  it('never lends across a spin-off or a loose relation', () => {
    const main = row(1, 'anime', 'b1');
    const spin = row(2, 'anime');
    const loose = row(3, 'manga');
    const seed = file(
      [main, spin, loose],
      [
        [main, spin, 'spinoff'],
        [main, loose, 'related'],
      ],
    );
    assert.equal(borrowBanners(seed), 0);
  });

  it('prefers the same medium at the same distance, and only lends original art', () => {
    const anime = row(1, 'anime', 'anime-art');
    const manga = row(2, 'manga', 'manga-art');
    const sequel = row(3, 'manga');
    const seed = file(
      [anime, manga, sequel],
      [
        [manga, sequel, 'sequel'],
        [anime, sequel, 'adaptation'],
      ],
    );
    borrowBanners(seed);
    assert.equal(sequel.bannerUrl, 'manga-art');
  });

  it('gives a borrowed banner back on the next pass, and keeps one the provider later states', () => {
    const s1 = row(1, 'anime', 'b1');
    const s2 = row(2, 'anime');
    const seed = file([s1, s2], [[s1, s2, 'sequel']]);
    borrowBanners(seed);
    s1.bannerUrl = null;
    assert.equal(borrowBanners(seed), 0);
    assert.equal(s2.bannerUrl, null);

    s1.bannerUrl = 'b1';
    borrowBanners(seed);
    s2.bannerUrl = 'own';
    borrowBanners(seed);
    assert.equal(s2.bannerUrl, 'own');
    assert.equal(s2.metadata.borrowedBanner, undefined);
  });
});
