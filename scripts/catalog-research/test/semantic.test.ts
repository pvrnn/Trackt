import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { buildSemanticBatches } from '../semantic/build-batches.mjs';
import { mergeSemantic } from '../semantic/merge.mjs';
import { aggregateQa } from '../semantic/qa.mjs';
import { sampleSemanticResults } from '../semantic/sample.mjs';
import { validateSemanticResults } from '../semantic/validate.mjs';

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

async function writeSeed(seedDir, name, rows) {
  await writeFile(
    resolve(seedDir, name),
    `${JSON.stringify({ catalog_media: rows, catalog_media_relation: [] }, null, 2)}\n`,
  );
}

async function readSeed(seedDir, name) {
  return JSON.parse(await readFile(resolve(seedDir, name), 'utf8'));
}

describe('semantic enrichment workflow', () => {
  it('validates, reviews, merges only five fields and replays idempotently', async () => {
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
      const anime = row('anime-1', 'anime', { tags: ['Grief'], moods: ['Dark'] });
      const sharedBefore = row('shared-1', 'manga', { tags: ['Grief'] });
      const sharedAfter = row('shared-1', 'manga', { tags: ['Grief'] }, { seasonNumber: 2 });
      const webtoon = row('webtoon-1', 'webtoon', { tags: ['Grief'] });
      const game = row('game-1', 'game', { tags: ['Grief'] });
      await writeSeed(seedDir, 'top-movies-tmdb.json', [movie]);
      await writeSeed(seedDir, 'top-series-tmdb.json', [series]);
      await writeSeed(seedDir, 'top-anime-anilist.json', [anime, sharedBefore]);
      await writeSeed(seedDir, 'top-manga-anilist.json', [anime, sharedAfter, webtoon]);
      await writeSeed(seedDir, 'top-games-igdb.json', [game]);

      const { manifest } = await buildSemanticBatches({
        seedDir,
        workDir,
        vocabularyPath,
        batchSize: 300,
      });
      assert.equal(manifest.uniqueWorks, 6);
      assert.equal(manifest.duplicateCopies, 2);
      assert.equal(manifest.copyConflicts.identity, 1);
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
              ? { moods: ['Dark'], pacing: 'Slow Burn' }
              : work.id === 'shared-1'
                ? { tags: ['Time Loop'] }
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
      assert.equal(validation.processedWorks, 6);
      assert.equal(validation.reviewCount, 1);

      const samples = await sampleSemanticResults({ workDir, perBatch: 3, seed: 42 });
      assert.equal(samples.sampleCount, 6);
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
      assert.equal(dryRun.fieldWrites, 2);
      assert.equal(dryRun.mediaUuidsWithChanges, 1);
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
      assert.deepEqual(applied.writtenSeeds, ['top-movies-tmdb.json']);
      const movieAfter = (await readSeed(seedDir, 'top-movies-tmdb.json')).catalog_media[0];
      assert.deepEqual(movieAfter.metadata.moods, ['Dark']);
      assert.equal(movieAfter.metadata.pacing, 'Slow Burn');
      assert.deepEqual(movieAfter.metadata.tags, ['Grief']);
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
