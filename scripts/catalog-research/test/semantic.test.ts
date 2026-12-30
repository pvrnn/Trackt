import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { buildSemanticBatches } from '../semantic/build-batches.mjs';
import { semanticPatch, slimRow } from '../semantic/common.mjs';
import { namedUniverses } from '../semantic/universes.mjs';
import { reconcileAniListCopies, reconcileCopies } from '../semantic/reconcile-copies.mjs';
import { mergeSemantic } from '../semantic/merge.mjs';
import { aggregateQa } from '../semantic/qa.mjs';
import { sampleSemanticResults } from '../semantic/sample.mjs';
import { checkEntry, validateSemanticResults } from '../semantic/validate.mjs';

const vocabulary = {
  version: 1,
  fields: {
    tags: { Grief: {}, 'Time Loop': {} },
    moods: { Dark: {}, Hopeful: {} },
    settings: { Urban: {} },
    universeTypes: { Dystopia: {} },
    pacing: { 'Slow Burn': {}, 'Fast-Paced': {} },
  },
  spoilerPatterns: [],
};

const row = (id, kind, metadata = {}, extra = {}) => ({
  id,
  kind,
  title: id,
  year: 2020,
  status: 'released',
  genres: ['drama'],
  partCount: null,
  seasonNumber: null,
  externalIds: {},
  metadata,
  description: `${id} synopsis`,
  ...extra,
});

async function writeSeed(seedDir, name, rows, edges = []) {
  await writeFile(
    resolve(seedDir, name),
    `${JSON.stringify({ catalog_media: rows, catalog_media_relation: edges }, null, 2)}\n`,
  );
}

async function readSeed(seedDir, name) {
  return JSON.parse(await readFile(resolve(seedDir, name), 'utf8'));
}

describe('semantic enrichment workflow', () => {
  it('keeps named universes separate from generic types, remakes and broad franchises', () => {
    const film = row('doctor', 'movie', {
      collection: { provider: 'tmdb', id: 618529 },
      universeTypes: ['Shared Universe'],
    });
    const work = slimRow(film, 'movies');
    assert.deepEqual(work.context.suggestedUniverses, ['Marvel Cinematic Universe']);
    assert.deepEqual(namedUniverses({ ...film, kind: 'game' }), []);
    assert.deepEqual(
      namedUniverses(row('game', 'game', { franchise: { provider: 'igdb', id: 5 } })),
      [],
    );
    assert.deepEqual(
      namedUniverses(row('game', 'game', { franchise: { provider: 'igdb', id: 1048 } })),
      ['Mass Effect'],
    );
    assert.deepEqual(namedUniverses(row('show', 'series', {}, { externalIds: { tmdb: 3097 } })), [
      'Iron Man',
    ]);
    const check = (universes) =>
      checkEntry(
        { id: work.id, status: 'ok', sources: [], metadata: { universes } },
        work,
        vocabulary,
        [],
      ).errors;
    assert.deepEqual(check(['Marvel Cinematic Universe']), []);
    assert.ok(check(['Shared Universe']).length);
    assert.ok(check(['Runeterra', 'Runeterra']).length);
  });

  it('keeps crossover assignments scoped to the games in the results', () => {
    const franchise = { provider: 'igdb', id: 756 };
    const game = row('super-metroid', 'game', { franchise }, { externalIds: { igdb: 1103 } });
    assert.deepEqual(namedUniverses(game), ['Metroid']);
    assert.deepEqual(namedUniverses({ ...game, metadata: {}, externalIds: { igdb: 1627 } }), [
      'Super Smash Bros.',
    ]);
  });

  it('does not extend a partial series assignment to every season', () => {
    const show = row('rookie', 'series', {}, { externalIds: { tmdb: 79744 } });
    assert.deepEqual(namedUniverses({ ...show, seasonNumber: 1 }), ['The Rookie']);
    assert.deepEqual(namedUniverses({ ...show, seasonNumber: 9 }), []);
  });

  it('uses the combined sequel graph, independent of which file carries the adaptation', () => {
    const anime = (id, seasonNumber, anilist, metadata = {}) =>
      row(id, 'anime', metadata, { seasonNumber, externalIds: { anilist } });
    const first = anime('first', 1, 100);
    const second = anime('second', 2, 101);
    const third = anime('third', 3, 102);
    const stub = anime('third', 1, 102, { tags: ['Grief'] });
    const manga = row('source', 'manga', {}, { externalIds: { anilist: 103 } });
    const file = (catalog_media, catalog_media_relation) => ({
      catalog_media,
      catalog_media_relation,
    });
    const files = [
      file([stub, manga], [{ fromId: 'source', toId: 'third', type: 'adaptation' }]),
      file(
        [first, second, third],
        [
          { fromId: 'first', toId: 'second', type: 'sequel' },
          { fromId: 'second', toId: 'third', type: 'sequel' },
        ],
      ),
    ];
    const reversed = structuredClone(files).reverse();
    const changes = reconcileAniListCopies(files);
    assert.deepEqual(Object.keys(changes), ['third']);
    assert.equal(stub.seasonNumber, 3);
    assert.deepEqual(third.metadata.tags, ['Grief']);
    assert.deepEqual(stub.metadata.tags, ['Grief']);
    assert.equal(manga.seasonNumber, null);
    assert.deepEqual(manga.metadata, {});
    reconcileAniListCopies(reversed);
    assert.deepEqual(reversed.reverse(), files);
    assert.deepEqual(reconcileAniListCopies(files), {});
  });

  it('keeps unresolved copies untouched when identity, tags or season are ambiguous', () => {
    const anime = (id, seasonNumber, anilist, tags) =>
      row(id, 'anime', { tags }, { seasonNumber, externalIds: { anilist } });
    const files = [
      {
        catalog_media: [
          anime('a', 1, 10, ['Grief']),
          anime('b', 2, 20, []),
          anime('c', 1, 30, ['Grief']),
        ],
      },
      {
        catalog_media: [
          anime('a', 2, 11, []),
          anime('b', 3, 20, []),
          anime('c', 1, 30, ['Time Loop']),
        ],
      },
    ];
    const before = structuredClone(files);
    assert.deepEqual(reconcileAniListCopies(files), {});
    assert.deepEqual(files, before);
  });

  it('only appends new values and fills missing pacing', () => {
    const work = {
      metadata: {
        tags: ['Crime', 'Superhero'],
        moods: ['Dark'],
        universeTypes: ['Superhero', 'Shared Universe'],
      },
    };
    const entry = {
      metadata: {
        tags: ['Superhero', 'Crime'],
        moods: [],
        settings: ['Urban'],
        universeTypes: ['Supernatural', 'Superhero'],
        pacing: 'Slow Burn',
      },
    };
    assert.deepEqual(semanticPatch(work, entry), {
      settings: ['Urban'],
      universeTypes: ['Superhero', 'Shared Universe', 'Supernatural'],
      pacing: 'Slow Burn',
    });
    assert.deepEqual(semanticPatch({ ...work, copyConflictReasons: ['values'] }, entry), {});
  });

  it('validates, reviews, merges semantic fields and replays idempotently', async () => {
    const temporary = await mkdtemp(resolve(tmpdir(), 'trackt-semantic-'));
    try {
      const seedDir = resolve(temporary, 'seeds');
      const workDir = resolve(temporary, 'work');
      const vocabularyPath = resolve(temporary, 'vocabulary.json');
      await mkdir(seedDir, { recursive: true });
      await writeFile(vocabularyPath, JSON.stringify(vocabulary));
      const movie = row('movie-1', 'movie', {
        tags: ['Grief'],
        moods: ['Hopeful'],
        settings: ['Urban'],
        universeTypes: ['Dystopia'],
        pacing: 'Fast-Paced',
        keep: 'preserved',
      });
      const series = row('series-1', 'series', { tags: ['Grief'] }, { seasonNumber: 1 });
      const anime = row(
        'anime-1',
        'anime',
        { tags: ['Grief'], moods: ['Dark'] },
        { externalIds: { anilist: 112153 }, seasonNumber: 2 },
      );
      const sharedBefore = row('shared-1', 'manga', { tags: ['Grief'] });
      const sharedAfter = row('shared-1', 'manga', { tags: ['Grief'] }, { seasonNumber: 2 });
      const webtoon = row('webtoon-1', 'webtoon', { tags: ['Grief'] });
      const game = row('game-1', 'game', { tags: ['Grief'] });
      await writeSeed(seedDir, 'top-movies-tmdb.json', [movie]);
      await writeSeed(seedDir, 'top-series-tmdb.json', [series]);
      const prequel = row('prequel', 'anime', {}, { seasonNumber: 1, externalIds: { anilist: 1 } });
      await writeSeed(
        seedDir,
        'top-anime-anilist.json',
        [anime, sharedBefore, prequel],
        [{ fromId: prequel.id, toId: anime.id, type: 'sequel' }],
      );
      await writeSeed(seedDir, 'top-manga-anilist.json', [
        { ...anime, seasonNumber: 1, metadata: { moods: ['Dark'] } },
        sharedAfter,
        webtoon,
      ]);
      await writeSeed(seedDir, 'top-games-igdb.json', [game]);

      const { manifest } = await buildSemanticBatches({
        seedDir,
        workDir,
        vocabularyPath,
        batchSize: 300,
      });
      assert.equal(manifest.uniqueWorks, 7);
      assert.equal(manifest.duplicateCopies, 2);
      assert.equal(manifest.copyConflicts.identity, 2);
      const plan = await reconcileCopies({ workDir });
      assert.deepEqual(plan, { apply: false, resolved: 1, seasons: 1, tags: 1 });
      const resolved = await reconcileCopies({ workDir, apply: true });
      const mangaSeed = 'top-manga-anilist.json';
      assert.equal(
        (await readSeed(resolved.backupDir, mangaSeed)).catalog_media[0].seasonNumber,
        1,
      );
      assert.deepEqual((await readSeed(seedDir, mangaSeed)).catalog_media[0], anime);
      assert.equal((await reconcileCopies({ workDir, apply: true })).alreadyApplied, true);
      assert.equal(manifest.batches.length, 6);

      for (const batch of manifest.batches) {
        const works = (await readFile(resolve(workDir, batch.worksPath), 'utf8'))
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line));
        const entries = works.map((work) => ({
          id: work.id,
          status: 'ok',
          metadata:
            work.id === 'movie-1'
              ? {
                  tags: ['Time Loop'],
                  moods: ['Dark'],
                  settings: [],
                  universes: ['Runeterra'],
                  pacing: 'Slow Burn',
                }
              : work.id === 'shared-1' || work.id === 'anime-1'
                ? { tags: ['Time Loop'] }
                : work.id === 'series-1'
                  ? { tags: [] }
                  : {},
          sources: [`https://example.com/${work.id}`],
        }));
        await writeFile(
          resolve(workDir, batch.resultPath),
          entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n',
        );
      }

      const validation = await validateSemanticResults({ workDir });
      assert.equal(validation.ok, true);
      assert.equal(validation.complete, true);
      assert.equal(validation.processedWorks, 7);
      assert.equal(validation.reviewCount, 1);
      assert.equal(validation.modifiedFields.movie.pacing, 0);
      assert.equal(validation.coverageAfter.movie.fields.settings, 1);
      assert.equal(validation.coverageAfter.series.fields.tags, 1);

      const samples = await sampleSemanticResults({ workDir, perBatch: 3, seed: 42 });
      assert.equal(samples.sampleCount, 7);
      await mkdir(resolve(workDir, 'qa'), { recursive: true });
      const sampleLines = (await readFile(samples.outputPath, 'utf8')).trim().split('\n');
      await writeFile(
        resolve(workDir, 'qa/independent.jsonl'),
        sampleLines
          .map((line) => {
            const sample = JSON.parse(line);
            return JSON.stringify({
              batch: sample.batch,
              id: sample.entry.id,
              status: 'approved',
              note: 'independent fixture review',
            });
          })
          .join('\n') + '\n',
      );
      const qaPath = resolve(workDir, 'reports/qa-final.json');
      const qa = await aggregateQa({ workDir, reportPath: qaPath });
      assert.equal(qa.ok, true);
      assert.equal(qa.complete, true);
      assert.equal(qa.reviewedBatches.length, 6);

      const patchPath = resolve(temporary, 'semantic-patch.jsonl');
      const patchManifestPath = resolve(temporary, 'semantic-patch-manifest.json');
      const reviewPath = resolve(temporary, 'semantic-review.jsonl');
      const dryRun = await mergeSemantic({
        workDir,
        patchPath,
        patchManifestPath,
        reviewPath,
        reportPath: resolve(workDir, 'reports/dry-run.json'),
      });
      assert.equal(dryRun.ok, true);
      assert.equal(dryRun.fieldWrites, 5);
      assert.equal(dryRun.mediaUuidsWithChanges, 2);
      assert.equal(dryRun.skippedReview, 1);
      assert.equal(dryRun.writtenSeeds.length, 0);
      assert.equal(
        (await readSeed(seedDir, 'top-movies-tmdb.json')).catalog_media[0].metadata.moods[0],
        'Hopeful',
      );

      const applied = await mergeSemantic({
        workDir,
        apply: true,
        qaPath,
        patchPath,
        patchManifestPath,
        reviewPath,
        reportPath: resolve(workDir, 'reports/apply.json'),
      });
      assert.equal(applied.ok, true);
      assert.deepEqual(applied.writtenSeeds, [
        'top-movies-tmdb.json',
        'top-anime-anilist.json',
        mangaSeed,
      ]);
      for (const name of ['top-anime-anilist.json', mangaSeed]) {
        const copy = (await readSeed(seedDir, name)).catalog_media[0];
        assert.equal(copy.seasonNumber, 2);
        assert.deepEqual(copy.metadata.tags, ['Grief', 'Time Loop']);
      }
      const [patch, animePatch] = (await readFile(patchPath, 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      assert.equal(animePatch.seasonNumber, 2);
      assert.deepEqual(patch.metadata, {
        tags: ['Grief', 'Time Loop'],
        moods: ['Hopeful', 'Dark'],
        universes: ['Runeterra'],
      });
      const movieAfter = (await readSeed(seedDir, 'top-movies-tmdb.json')).catalog_media[0];
      assert.deepEqual(movieAfter.metadata.moods, ['Hopeful', 'Dark']);
      assert.equal(movieAfter.metadata.pacing, 'Fast-Paced');
      assert.deepEqual(movieAfter.metadata.tags, ['Grief', 'Time Loop']);
      assert.deepEqual(movieAfter.metadata.settings, ['Urban']);
      assert.deepEqual(movieAfter.metadata.universes, ['Runeterra']);
      assert.equal(movieAfter.metadata.keep, 'preserved');
      assert.deepEqual(movieAfter.genres, ['drama']);
      assert.deepEqual(
        (await readSeed(seedDir, 'top-anime-anilist.json')).catalog_media[1].metadata.tags,
        ['Grief'],
      );
      assert.deepEqual(
        (await readSeed(seedDir, 'top-manga-anilist.json')).catalog_media[1].metadata.tags,
        ['Grief'],
      );

      const hashesBeforeReplay = await Promise.all(
        manifest.batches.length
          ? [
              'top-movies-tmdb.json',
              'top-series-tmdb.json',
              'top-anime-anilist.json',
              'top-manga-anilist.json',
              'top-games-igdb.json',
            ].map(async (name) => [name, await readFile(resolve(seedDir, name), 'utf8')])
          : [],
      );
      const replayed = await mergeSemantic({
        workDir,
        apply: true,
        qaPath,
        patchPath,
        patchManifestPath,
        reviewPath,
        reportPath: resolve(workDir, 'reports/replay.json'),
      });
      assert.equal(replayed.ok, true);
      assert.equal(replayed.fieldWrites, 0);
      assert.equal(replayed.writtenSeeds.length, 0);
      for (const [name, before] of hashesBeforeReplay) {
        assert.equal(await readFile(resolve(seedDir, name), 'utf8'), before);
      }
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  });
});
