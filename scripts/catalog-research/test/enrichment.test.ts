import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { runApplyPatch } from '../enrichment/apply-patch.mjs';
import { canonicalMediaId, canonicalSeriesSeasonId } from '../enrichment/canonical.mjs';
import { SEED_FILES } from '../enrichment/config.mjs';
import {
  applyTerms,
  createEntry,
  addSource,
  finalizeEntry,
  setMetadata,
} from '../enrichment/entry.mjs';
import { readJsonl, writeJsonl } from '../enrichment/jsonl.mjs';
import { loadResults, makeErrorEntry, nextAttempt, pendingWorks } from '../enrichment/results.mjs';
import { blockingErrors, runMerge, writePatch } from '../enrichment/merge.mjs';
import { readVerifiedPatch } from '../enrichment/report.mjs';
import { validate } from '../enrichment/validate.mjs';
import {
  applyMetadataEntries,
  applyRelations,
  emptyMergeReport,
  mergeListValues,
} from '../enrichment/merge-core.mjs';
import { validateEntry } from '../enrichment/schema.mjs';
import { findVocabularyProblems, loadVocabulary } from '../enrichment/vocabulary.mjs';

const vocabulary = loadVocabulary();
const source = 'https://example.com/source';

function movieWork(metadata = {}) {
  return {
    id: canonicalMediaId('movie', 157336),
    kind: 'movie',
    title: 'Interstellar',
    year: 2014,
    seasonNumber: null,
    externalIds: { tmdb: 157336 },
    metadata,
  };
}

async function writePatchManifest(patchPath, blockingErrors = []) {
  const bytes = await readFile(patchPath);
  const manifestPath = patchPath.replace(/\.jsonl$/, '-manifest.json');
  await writeFile(
    manifestPath,
    JSON.stringify({
      version: 1,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      blockingErrors,
    }),
  );
  return manifestPath;
}

describe('canonical identity', () => {
  it('matches the catalog UUID vectors', () => {
    assert.equal(canonicalMediaId('movie', 157336), '8d02380f-2f2e-5bc6-ae65-0227f014b891');
    assert.equal(canonicalSeriesSeasonId(1399, 1), '2207118a-3f61-5ee6-8200-c14d7515d476');
    assert.equal(canonicalMediaId('anime', 19), 'ebd89bbc-f7f5-5d03-8f25-5d0fab2fc2a4');
    assert.equal(canonicalMediaId('manga', 30001), '216faa9e-1526-50fd-8afa-7bb26e343c05');
    assert.equal(canonicalMediaId('webtoon', 30001), canonicalMediaId('manga', 30001));
  });
});

describe('controlled vocabulary', () => {
  it('canonicalizes aliases without conflating distinct concepts', () => {
    assert.equal(vocabulary.canonical('tags', 'Dystopian'), 'Dystopia');
    assert.equal(vocabulary.canonical('tags', 'Time Travelling'), 'Time Travel');
    assert.equal(vocabulary.canonical('tags', 'Virtual World'), 'Virtual World');
    assert.equal(vocabulary.canonical('tags', 'VR'), 'Virtual Reality');
    assert.equal(vocabulary.canonical('tags', 'Villainess'), 'Villainess');
    assert.equal(vocabulary.canonical('tags', 'dark comedy'), 'Black Comedy');
    assert.equal(vocabulary.canonical('gameModes', 'Text'), 'Text-Based');
    assert.equal(vocabulary.canonical('cameraPerspectives', 'Text'), 'Text');
    assert.equal(vocabulary.canonical('productionTechniques', 'ray tracing'), 'Ray Tracing');
    assert.equal(vocabulary.canonical('tags', 'warfare'), 'War');
    assert.equal(vocabulary.canonical('tags', 'murder'), 'Murder');
    assert.equal(vocabulary.canonical('tags', 'train'), 'Trains');
    assert.equal(vocabulary.canonical('tags', 'slapstick comedy'), 'Slapstick');
    assert.equal(vocabulary.canonical('tags', 'gun'), 'Guns');
    assert.equal(vocabulary.canonical('tags', 'gang'), 'Gangs');
    assert.equal(vocabulary.canonical('tags', 'musical'), 'Musical Theater');
    assert.equal(vocabulary.canonical('tags', 'biography'), 'Biographical');
    assert.equal(vocabulary.canonical('gameplayMechanics', 'boss fight'), 'Boss Fight');
    assert.equal(vocabulary.canonical('gameplayMechanics', 'TBS'), 'Turn-Based');
    assert.equal(vocabulary.canonical('productionTechniques', 'polygonal 3d'), 'CGI');
    assert.equal(vocabulary.canonical('settings', '19th century'), '19th Century');
    assert.equal(vocabulary.canonical('publicationFormats', 'mini-series'), 'Miniseries');
    assert.equal(vocabulary.isExcluded('audacious'), true);
    assert.equal(vocabulary.isExcluded('dramatic'), true);
    assert.ok(
      vocabulary
        .resolve('multiple protagonists', 'game')
        .some((match) => match.field === 'characterProfile' && match.value === 'Ensemble Cast'),
    );
  });

  it('routes generic tags away from recommendation tags and rejects spoilers', () => {
    assert.equal(
      vocabulary.resolve('Male Protagonist', 'anime').some((match) => match.field === 'tags'),
      false,
    );
    assert.equal(vocabulary.resolve('Shounen', 'anime')[0].field, 'demographics');
    assert.equal(vocabulary.isSpoiler('ending explained'), true);
  });

  it('rejects alias collisions and unknown tag effects', () => {
    assert.deepEqual(findVocabularyProblems(vocabulary.data), []);
    const data = structuredClone(vocabulary.data);
    data.fields.tags.CollisionA = { aliases: ['shared term'] };
    data.fields.tags.CollisionB = { aliases: ['shared term'] };
    data.tagEffects.CollisionA = { moods: ['Not A Mood'] };
    const problems = findVocabularyProblems(data);
    assert.ok(problems.some((problem) => problem.includes('Alias collision')));
    assert.ok(problems.some((problem) => problem.includes('Unknown tag effect')));
    const routed = structuredClone(vocabulary.data);
    routed.tagEffects.Dystopia = { tags: ['Explosion'] };
    assert.ok(
      findVocabularyProblems(routed).some((problem) => problem.includes('Routed tag effect')),
    );
  });
});

describe('result entries', () => {
  it('records base values, relevance and inferred fields', () => {
    const work = movieWork({ tags: ['Dystopian'] });
    const entry = createEntry(work);
    entry.identity.matched = true;
    applyTerms(entry, work, [{ name: 'Dystopian', rank: 91 }], vocabulary);
    addSource(entry, source, ['tags']);
    finalizeEntry(entry, work);
    assert.equal(entry.status, 'enriched');
    assert.deepEqual(entry.baseMetadata.tags, ['Dystopian']);
    assert.deepEqual(entry.metadata.tags, ['Dystopia']);
    assert.equal(entry.tagScores.Dystopia, 91);
    assert.ok(entry.inferredFields.includes('settings'));
    assert.deepEqual(validateEntry(entry, work, vocabulary), []);
  });

  it('keeps dedicated game fields out of keyword mapping when excluded', () => {
    const work = { ...movieWork(), kind: 'game', externalIds: { igdb: 119171 } };
    const entry = createEntry(work);
    applyTerms(entry, work, [{ name: 'Text' }], vocabulary, {
      excludeFields: new Set(['gameModes', 'cameraPerspectives']),
    });
    assert.deepEqual(entry.metadata.gameplayMechanics, ['Text-Based']);
    assert.equal(entry.metadata.gameModes, undefined);
    assert.equal(entry.metadata.cameraPerspectives, undefined);
    assert.deepEqual(entry.unmappedTerms, []);
  });

  it('limits community keywords to explicitly allowed game fields', () => {
    const work = { ...movieWork(), kind: 'game', externalIds: { igdb: 119171 } };
    const entry = createEntry(work);
    applyTerms(entry, work, [{ name: 'bow and arrow' }, { name: 'western' }], vocabulary, {
      includeFields: new Set(['gameplayMechanics']),
    });
    assert.deepEqual(entry.metadata.gameplayMechanics, ['Archery']);
    assert.equal(entry.metadata.tags, undefined);
    assert.deepEqual(entry.unmappedTerms, []);
  });

  it('accepts an unchanged complete entry and rejects invalid tag order', () => {
    const work = movieWork({ directors: ['Christopher Nolan'] });
    const entry = createEntry(work);
    entry.identity.matched = true;
    setMetadata(entry, work, 'directors', ['Christopher Nolan']);
    addSource(entry, source, ['directors']);
    finalizeEntry(entry, work);
    assert.equal(entry.status, 'already_complete');
    assert.deepEqual(validateEntry(entry, work, vocabulary), []);

    const bad = createEntry(work);
    bad.identity.matched = true;
    bad.metadata.tags = ['Time Loop', 'Dystopia'];
    bad.baseMetadata.tags = null;
    bad.tagScores = { 'Time Loop': 20, Dystopia: 90 };
    bad.sources = [{ url: source, fields: ['tags'] }];
    bad.status = 'enriched';
    bad.confidence = 'high';
    assert.ok(validateEntry(bad, work, vocabulary).some((error) => error.includes('sorted')));
  });
});

describe('JSONL recovery', () => {
  it('ignores only a torn final line', async () => {
    const directory = await mkdtemp(resolve(tmpdir(), 'trackt-jsonl-'));
    const path = resolve(directory, 'result.jsonl');
    try {
      await writeFile(path, '{"id":1}\n{"id":');
      const result = await readJsonl(path, { allowTornTail: true });
      assert.deepEqual(result.entries, [{ id: 1 }]);
      assert.equal(result.warnings.length, 1);
      await assert.rejects(readJsonl(path, { allowTornTail: false }));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('lets reprocessing read values retired by a newer vocabulary', async () => {
    const directory = await mkdtemp(resolve(tmpdir(), 'trackt-reprocess-'));
    const path = resolve(directory, 'result.jsonl');
    try {
      const work = movieWork();
      const entry = createEntry(work);
      entry.identity.matched = true;
      setMetadata(entry, work, 'moods', ['Audacious']);
      addSource(entry, source, ['moods']);
      finalizeEntry(entry, work);
      assert.ok(validateEntry(entry, work, vocabulary).length > 0);
      await writeJsonl(path, [entry]);
      const batch = { works: [work] };
      assert.equal((await loadResults(batch, path, vocabulary)).invalid.length, 1);
      const replay = await loadResults(batch, path, vocabulary, { validate: false });
      assert.equal(replay.invalid.length, 0);
      assert.equal(replay.entries.get(work.id).metadata.moods[0], 'Audacious');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe('collection resume', () => {
  it('reprocesses successful and validation entries without retrying terminal provider failures', () => {
    const batch = {
      works: ['ok', 'error', 'retry', 'validation', 'unverified', 'missing'].map((id) => ({ id })),
    };
    const entries = new Map([
      ['ok', { status: 'enriched', attempts: 1 }],
      ['error', { status: 'error', attempts: 2 }],
      ['retry', { status: 'error', attempts: 1 }],
      ['validation', { status: 'error', attempts: 99, errors: ['Invalid TMDB entry x: routed'] }],
      ['unverified', { status: 'unverified', attempts: 1 }],
    ]);
    const ids = (options) => pendingWorks(batch, entries, options).map((work) => work.id);
    assert.deepEqual(ids({ reprocessAll: true, maxAttempts: 2 }), [
      'ok',
      'retry',
      'validation',
      'missing',
    ]);
    assert.deepEqual(ids({ reprocessAll: true, maxAttempts: 2, retryUnverified: true }), [
      'ok',
      'retry',
      'validation',
      'unverified',
      'missing',
    ]);
    assert.deepEqual(ids({ maxAttempts: 2 }), ['retry', 'missing']);
  });

  it('counts provider attempts separately from cache normalization', () => {
    const previous = { attempts: 4 };
    assert.equal(nextAttempt(previous, 'enriched', { reprocessAll: true }), 4);
    assert.equal(nextAttempt(previous, 'validation-error', { reprocessAll: true }), 4);
    assert.equal(nextAttempt(previous, 'error', { reprocessAll: true }), 5);
    assert.equal(nextAttempt(previous, 'enriched', {}), 5);
    const work = movieWork();
    const validation = makeErrorEntry(work, new Error('Invalid TMDB entry x: routed'), previous, {
      reprocessAll: true,
    });
    assert.equal(validation.attempts, 4);
    const provider = makeErrorEntry(work, new Error('tmdb 404'), previous, { reprocessAll: true });
    assert.equal(provider.attempts, 5);
  });
});

describe('provider failure validation', () => {
  it('counts provider errors and requires an explicit allowance', async () => {
    const seedDir = await mkdtemp(resolve(tmpdir(), 'trackt-validation-'));
    const workDir = resolve(seedDir, 'enrichment');
    try {
      await mkdir(resolve(workDir, 'batches'), { recursive: true });
      await mkdir(resolve(workDir, 'results'), { recursive: true });
      const work = {
        id: canonicalMediaId('anime', 19),
        kind: 'anime',
        title: 'MONSTER',
        year: 2004,
        seasonNumber: null,
        externalIds: { anilist: 19 },
        metadata: {},
      };
      const summary = {
        name: 'anime-0001',
        kind: 'anime',
        path: 'batches/anime-0001.json',
        result: 'results/anime-0001.jsonl',
      };
      await writeFile(
        resolve(workDir, 'manifest.json'),
        JSON.stringify({ batches: [summary], pilots: [] }),
      );
      await writeFile(resolve(workDir, 'catalog-index.json'), JSON.stringify({ kinds: {} }));
      await writeFile(
        resolve(workDir, summary.path),
        JSON.stringify({ ...summary, works: [work] }),
      );
      await writeJsonl(resolve(workDir, summary.result), [
        makeErrorEntry(work, new Error('missing')),
      ]);

      const failed = await validate({ seedDir });
      assert.equal(failed.report.failedCount, 1);
      assert.equal(failed.report.ok, false);
      const allowed = await validate({ seedDir, allowErrors: true });
      assert.equal(allowed.report.failedCount, 1);
      assert.equal(allowed.report.ok, true);
    } finally {
      await rm(seedDir, { recursive: true, force: true });
    }
  });
});

describe('merge behavior', () => {
  it('preserves distinct names in non-Latin scripts after publication', () => {
    const a = { name: 'Анна', role: 'Cast' };
    const b = { name: 'Елена', role: 'Cast' };
    assert.deepEqual(mergeListValues('credits', [a], [b]), [a, b]);
    assert.deepEqual(mergeListValues('writers', ['Анна'], ['Елена']), ['Анна', 'Елена']);
  });

  it('merges an old credit with its provider-identified version', () => {
    const merged = mergeListValues(
      'credits',
      [{ role: 'Director', name: 'Naoki Urasawa', provider: 'anilist', providerId: 42 }],
      [{ role: 'Director', name: 'Naoki Urasawa' }],
      { kind: 'anime', vocabulary },
    );
    assert.equal(merged.length, 1);
    assert.equal(merged[0].providerId, 42);
  });

  it('keeps distinct credit jobs and replays them without conflicts', () => {
    const story = {
      role: 'Writer',
      name: 'Joss Whedon',
      provider: 'tmdb',
      providerId: 12891,
      job: 'Story',
      department: 'Writing',
    };
    const screenplay = { ...story, job: 'Screenplay' };
    const conflicts = [];
    const handlers = {
      kind: 'movie',
      vocabulary,
      onConflict: (conflict) => conflicts.push(conflict),
    };
    assert.deepEqual(mergeListValues('credits', [story], [screenplay], handlers), [
      story,
      screenplay,
    ]);
    assert.deepEqual(
      mergeListValues('credits', [story, screenplay], [story, screenplay], handlers),
      [story, screenplay],
    );
    assert.deepEqual(
      mergeListValues(
        'credits',
        [story, screenplay],
        [{ role: 'Writer', name: 'Joss Whedon' }],
        handlers,
      ),
      [story, screenplay],
    );
    assert.equal(conflicts.length, 0);
  });

  it('normalizes typographic name variants and keeps distinct names', () => {
    const normalized = [];
    const conflicts = [];
    const handlers = {
      kind: 'series',
      vocabulary,
      onNormalized: (change) => normalized.push(change),
      onConflict: (conflict) => conflicts.push(conflict),
    };
    assert.deepEqual(mergeListValues('writers', ['D.B. Weiss'], ['D. B. Weiss'], handlers), [
      'D. B. Weiss',
    ]);
    assert.equal(normalized.length, 1);
    assert.equal(conflicts.length, 0);
    assert.deepEqual(mergeListValues('writers', ['David Benioff'], ['D. B. Weiss'], handlers), [
      'David Benioff',
      'D. B. Weiss',
    ]);
    assert.equal(conflicts.length, 0);
  });

  it('adds a relation once and recognizes it on replay', () => {
    const fromId = canonicalMediaId('manga', 30001);
    const toId = canonicalMediaId('anime', 19);
    const seed = {
      name: 'top-anime-anilist.json',
      data: { catalog_media: [], catalog_media_relation: [] },
      dirty: false,
    };
    const seedSet = {
      homes: new Map([
        [fromId, [{ seed: seed.name, row: {} }]],
        [toId, [{ seed: seed.name, row: {} }]],
      ]),
      seeds: new Map([[seed.name, seed]]),
    };
    const report = emptyMergeReport();
    const relation = { fromId, toId, type: 'adaptation', confidence: 'high', source };
    applyRelations(seedSet, [relation, relation], report);
    applyRelations(seedSet, [relation], report);
    assert.equal(report.relations.appliedCount, 1);
    assert.equal(report.relations.alreadyCount, 2);
    assert.equal(seed.data.catalog_media_relation.length, 1);
    assert.deepEqual(seed.data.catalog_media_relation[0], { fromId, toId, type: 'adaptation' });
  });

  it('replaces a generic relation with a verified strong relation', () => {
    const fromId = canonicalMediaId('manga', 30001);
    const toId = canonicalMediaId('anime', 19);
    const generic = { fromId, toId, type: 'related' };
    const seed = {
      name: 'top-anime-anilist.json',
      data: { catalog_media: [], catalog_media_relation: [generic] },
      dirty: false,
    };
    const seedSet = {
      homes: new Map([
        [fromId, [{ seed: seed.name, row: {} }]],
        [toId, [{ seed: seed.name, row: {} }]],
      ]),
      seeds: new Map([[seed.name, seed]]),
    };
    const report = emptyMergeReport();
    applyRelations(
      seedSet,
      [{ fromId, toId, type: 'adaptation', confidence: 'high', source }],
      report,
    );
    assert.equal(report.relations.replacedCount, 1);
    assert.equal(report.relations.appliedCount, 1);
    assert.deepEqual(seed.data.catalog_media_relation, [{ fromId, toId, type: 'adaptation' }]);
  });

  it('blocks provider failures unless they are explicitly allowed', () => {
    const report = {
      ...emptyMergeReport(),
      validation: { invalid: [], missingCount: 0, conflicts: [], failedCount: 1 },
    };
    assert.ok(
      blockingErrors(report, false, false).some((error) => error.includes('provider failure')),
    );
    assert.deepEqual(blockingErrors(report, false, true), []);
  });

  it('converges every copy, filters routed tags and is idempotent', () => {
    const id = canonicalMediaId('anime', 19);
    const reference = { id, kind: 'anime', metadata: { tags: ['Dystopian'] } };
    const twin = { id, kind: 'anime', metadata: { tags: ['Dystopian', 'Male Protagonist'] } };
    const seedSet = {
      homes: new Map([
        [
          id,
          [
            { seed: 'top-anime-anilist.json', row: reference },
            { seed: 'top-manga-anilist.json', row: twin },
          ],
        ],
      ]),
      seeds: new Map([
        ['top-anime-anilist.json', { dirty: false }],
        ['top-manga-anilist.json', { dirty: false }],
      ]),
    };
    const entry = {
      id,
      kind: 'anime',
      sourceSeed: 'top-anime-anilist.json',
      baseMetadata: { tags: ['Dystopian'] },
      metadata: { tags: ['Dystopia'] },
    };
    const report = emptyMergeReport();
    applyMetadataEntries(seedSet, [entry], { vocabulary, report });
    assert.deepEqual(reference.metadata.tags, ['Dystopia']);
    assert.deepEqual(twin.metadata.tags, ['Dystopia']);
    const applied = report.metadata.appliedCount;
    assert.ok(applied > 0);
    applyMetadataEntries(seedSet, [entry], { vocabulary, report });
    assert.equal(report.metadata.appliedCount, applied);
  });

  it('keeps a newer reference scalar and reports the conflict', () => {
    const work = movieWork({ runtime: 200 });
    const row = { ...work, metadata: { runtime: 200 } };
    const seedSet = {
      homes: new Map([[work.id, [{ seed: 'top-movies-tmdb.json', row }]]]),
      seeds: new Map([['top-movies-tmdb.json', { dirty: false }]]),
    };
    const report = emptyMergeReport();
    applyMetadataEntries(
      seedSet,
      [
        {
          id: work.id,
          kind: 'movie',
          sourceSeed: 'top-movies-tmdb.json',
          baseMetadata: { runtime: 169 },
          metadata: { runtime: 170 },
        },
      ],
      { vocabulary, report },
    );
    assert.equal(row.metadata.runtime, 200);
    assert.equal(report.metadata.conflicts.length, 1);
  });
  it('preserves a divergent twin scalar and reports a copy conflict', () => {
    const work = movieWork();
    const reference = { id: work.id, kind: 'movie', metadata: {} };
    const twin = { id: work.id, kind: 'movie', metadata: { originalLanguage: 'ja' } };
    const seedSet = {
      homes: new Map([
        [
          work.id,
          [
            { seed: 'top-movies-tmdb.json', row: reference },
            { seed: 'copy-movies-tmdb.json', row: twin },
          ],
        ],
      ]),
      seeds: new Map([
        ['top-movies-tmdb.json', { dirty: false }],
        ['copy-movies-tmdb.json', { dirty: false }],
      ]),
    };
    const report = emptyMergeReport();
    const finalValues = applyMetadataEntries(
      seedSet,
      [
        {
          id: work.id,
          kind: 'movie',
          sourceSeed: 'top-movies-tmdb.json',
          baseMetadata: { originalLanguage: null },
          metadata: { originalLanguage: 'en' },
        },
      ],
      { vocabulary, report },
    );
    assert.equal(reference.metadata.originalLanguage, 'en');
    assert.equal(twin.metadata.originalLanguage, 'ja');
    assert.equal(report.metadata.copyConflicts.length, 1);
    assert.equal(finalValues.has(`${work.id}\0originalLanguage`), false);
  });

  it('rejects an invalid current value instead of propagating it', () => {
    const work = movieWork();
    const row = { id: work.id, kind: 'movie', metadata: { recommendations: [work.id] } };
    const seedSet = {
      homes: new Map([[work.id, [{ seed: 'top-movies-tmdb.json', row }]]]),
      seeds: new Map([['top-movies-tmdb.json', { dirty: false }]]),
    };
    const report = emptyMergeReport();
    const finalValues = applyMetadataEntries(
      seedSet,
      [
        {
          id: work.id,
          kind: 'movie',
          sourceSeed: 'top-movies-tmdb.json',
          baseMetadata: { recommendations: [] },
          metadata: { recommendations: [] },
        },
      ],
      { vocabulary, report },
    );
    assert.deepEqual(row.metadata.recommendations, [work.id]);
    assert.ok(
      report.metadata.conflicts.some(
        (conflict) => conflict.reason === 'Merged value failed validation',
      ),
    );
    assert.equal(finalValues.has(`${work.id}\0recommendations`), false);
  });
});

describe('patch safety', () => {
  it('omits fields whose final value equals their base', async () => {
    const directory = await mkdtemp(resolve(tmpdir(), 'trackt-patch-noop-'));
    const patch = resolve(directory, 'patch.jsonl');
    const id = canonicalMediaId('anime', 19);
    try {
      const entry = {
        id,
        sourceSeed: 'top-anime-anilist.json',
        status: 'enriched',
        inferredFields: [],
        baseMetadata: { tags: ['Dystopian'] },
        metadata: { tags: ['Dystopia'] },
        tagScores: {},
        showTagScores: {},
      };
      const finalValues = new Map([[`${id}\0tags`, ['Dystopian']]]);
      await writePatch(patch, [entry], [], finalValues);
      assert.deepEqual((await readJsonl(patch)).entries, []);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('does not overwrite a patch after a dry-run with blocking errors', async () => {
    const directory = await mkdtemp(resolve(tmpdir(), 'trackt-merge-blocked-'));
    const workDir = resolve(directory, 'enrichment');
    const patch = resolve(directory, 'patch.jsonl');
    const manifestPath = patch.replace(/\.jsonl$/, '-manifest.json');
    try {
      await mkdir(resolve(workDir, 'batches'), { recursive: true });
      await mkdir(resolve(workDir, 'results'), { recursive: true });
      for (const { name } of SEED_FILES) {
        await writeFile(
          resolve(directory, name),
          JSON.stringify({ catalog_media: [], catalog_media_relation: [] }),
        );
      }
      const work = movieWork();
      const summary = {
        name: 'movie-0001',
        kind: 'movie',
        path: 'batches/movie-0001.json',
        result: 'results/movie-0001.jsonl',
      };
      await writeFile(
        resolve(workDir, summary.path),
        JSON.stringify({ ...summary, works: [work] }),
      );
      await writeFile(
        resolve(workDir, 'manifest.json'),
        JSON.stringify({
          generatedAt: new Date().toISOString(),
          seedHashes: {},
          batches: [summary],
          pilots: [],
        }),
      );
      await writeFile(patch, 'sentinel\n');
      await writeFile(manifestPath, 'manifest-sentinel\n');
      const { report } = await runMerge({
        seedDir: directory,
        patchPath: patch,
        reportPath: resolve(directory, 'report.json'),
      });
      assert.ok(report.blockingErrors.some((error) => error.includes('missing work result')));
      assert.equal(report.patch.skipped, true);
      assert.equal(await readFile(patch, 'utf8'), 'sentinel\n');
      assert.equal(await readFile(manifestPath, 'utf8'), 'manifest-sentinel\n');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('refuses a replay whose patch row is absent from the seeds', async () => {
    const directory = await mkdtemp(resolve(tmpdir(), 'trackt-patch-missing-row-'));
    const patch = resolve(directory, 'patch.jsonl');
    try {
      await writeFile(
        resolve(directory, 'top-anime-anilist.json'),
        JSON.stringify({ catalog_media: [], catalog_media_relation: [] }),
      );
      await writeJsonl(patch, [
        {
          type: 'media',
          id: canonicalMediaId('anime', 19),
          sourceSeed: 'top-anime-anilist.json',
        },
      ]);
      await writePatchManifest(patch);
      await assert.rejects(
        runApplyPatch({
          seedDir: directory,
          patchPath: patch,
          reportPath: resolve(directory, 'report.json'),
        }),
        /missing seed row/,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('refuses missing and modified patch manifests', async () => {
    const directory = await mkdtemp(resolve(tmpdir(), 'trackt-patch-manifest-'));
    const patch = resolve(directory, 'patch.jsonl');
    try {
      await writeJsonl(patch, []);
      await assert.rejects(
        runApplyPatch({ seedDir: directory, patchPath: patch }),
        /Patch manifest unavailable/,
      );
      const manifestPath = await writePatchManifest(patch);
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      manifest.sha256 = 'modified';
      await writeFile(manifestPath, JSON.stringify(manifest));
      await assert.rejects(
        runApplyPatch({ seedDir: directory, patchPath: patch }),
        /Patch SHA-256 mismatch/,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('verifies report patch integrity and inventory freshness', async () => {
    const directory = await mkdtemp(resolve(tmpdir(), 'trackt-report-patch-'));
    const patch = resolve(directory, 'patch.jsonl');
    const manifestPath = patch.replace(/\.jsonl$/, '-manifest.json');
    const inventory = { generatedAt: 'inventory-1', seedHashes: { 'seed.json': 'abc123' } };
    try {
      await writeJsonl(patch, []);
      const manifest = {
        sha256: createHash('sha256')
          .update(await readFile(patch))
          .digest('hex'),
        blockingErrors: [],
        sourceInventory: inventory.generatedAt,
        sourceSeedHashes: inventory.seedHashes,
      };
      await writeFile(manifestPath, JSON.stringify(manifest));
      const verified = await readVerifiedPatch(patch, inventory);
      assert.equal(verified.sha256, manifest.sha256);
      assert.equal(verified.media.size, 0);
      await writeFile(manifestPath, JSON.stringify({ ...manifest, sourceInventory: 'stale' }));
      await assert.rejects(readVerifiedPatch(patch, inventory), /different inventory/);
      await writeFile(manifestPath, JSON.stringify({ ...manifest, sha256: 'modified' }));
      await assert.rejects(readVerifiedPatch(patch, inventory), /SHA-256 mismatch/);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe('durable patch replay', () => {
  it('dry-runs, applies and replays without a second write', async () => {
    const directory = await mkdtemp(resolve(tmpdir(), 'trackt-patch-'));
    const patch = resolve(directory, 'patch.jsonl');
    const id = canonicalMediaId('anime', 19);
    const row = {
      id,
      kind: 'anime',
      title: 'Monster',
      synonyms: [],
      year: 2004,
      status: 'ended',
      genres: ['drama'],
      partCount: 74,
      seasonNumber: 1,
      externalIds: { anilist: 19 },
      metadata: { tags: ['Dystopian'] },
      description: null,
      coverUrl: null,
      bannerUrl: null,
    };
    const entry = {
      type: 'media',
      id,
      kind: 'anime',
      sourceSeed: 'top-anime-anilist.json',
      status: 'enriched',
      confidence: 'high',
      identity: { provider: 'anilist', externalId: 19, matched: true },
      sources: [{ url: source, fields: ['tags'] }],
      warnings: [],
      errors: [],
      inferredFields: [],
      baseMetadata: { tags: ['Dystopian'] },
      metadata: { tags: ['Dystopia'] },
      tagScores: { Dystopia: 90 },
      showTagScores: {},
    };
    try {
      await writeFile(
        resolve(directory, 'top-anime-anilist.json'),
        JSON.stringify({ catalog_media: [row], catalog_media_relation: [] }),
      );
      await writeJsonl(patch, [entry]);
      await writePatchManifest(patch);
      const before = await runApplyPatch({
        seedDir: directory,
        patchPath: patch,
        reportPath: resolve(directory, 'dry.json'),
      });
      assert.equal(before.report.apply, false);
      assert.equal(
        JSON.parse(await readFile(resolve(directory, 'top-anime-anilist.json'), 'utf8'))
          .catalog_media[0].metadata.tags[0],
        'Dystopian',
      );
      const applied = await runApplyPatch({
        seedDir: directory,
        patchPath: patch,
        reportPath: resolve(directory, 'apply.json'),
        apply: true,
      });
      assert.deepEqual(applied.report.writtenSeeds, ['top-anime-anilist.json']);
      assert.equal(
        JSON.parse(await readFile(resolve(directory, 'top-anime-anilist.json'), 'utf8'))
          .catalog_media[0].metadata.tags[0],
        'Dystopia',
      );
      const replayed = await runApplyPatch({
        seedDir: directory,
        patchPath: patch,
        reportPath: resolve(directory, 'replay.json'),
        apply: true,
      });
      assert.deepEqual(replayed.report.writtenSeeds, []);
      assert.equal(replayed.report.metadata.appliedCount, 0);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
