import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  CATALOG_RESEARCH_DIR,
  DEFAULT_PATCH_PATH,
  DEFAULT_REPORT_PATH,
  DEFAULT_SEED_DIR,
  KIND_ORDER,
  STRONG_RELATIONS,
  workPaths,
} from './config.mjs';
import { COVERAGE_FIELDS, present } from './inventory.mjs';
import { scanJsonl } from './jsonl.mjs';
import { normalizeMediaMetadata } from '../../../packages/shared/src/media-metadata.ts';
import { loadSeedSet } from './merge-core.mjs';
import { loadResults } from './results.mjs';
import { changedFields } from './schema.mjs';
import { loadVocabulary } from './vocabulary.mjs';

const percent = (value, total) => (total ? `${((value / total) * 100).toFixed(1)}%` : '—');
const length = (value) => (Array.isArray(value) ? value.length : 0);
const pairKey = (relation) => [relation.fromId, relation.toId].sort().join('|');
const relationKey = (relation) => {
  const [fromId, toId] =
    relation.type === 'related'
      ? [relation.fromId, relation.toId].sort()
      : [relation.fromId, relation.toId];
  return `${fromId}|${toId}|${relation.type}`;
};

function projectionIndexes(relations) {
  const strongPairs = new Set();
  const relatedPairs = new Map();
  for (const [key, relation] of relations) {
    const pair = pairKey(relation);
    if (STRONG_RELATIONS.has(relation.type)) strongPairs.add(pair);
    if (relation.type === 'related') {
      if (!relatedPairs.has(pair)) relatedPairs.set(pair, new Set());
      relatedPairs.get(pair).add(key);
    }
  }
  return { strongPairs, relatedPairs };
}

function projectRelation(relations, indexes, relation) {
  const key = relationKey(relation);
  if (relations.has(key)) return;
  const pair = pairKey(relation);
  if (indexes.strongPairs.has(pair)) return;
  for (const existingKey of indexes.relatedPairs.get(pair) ?? []) relations.delete(existingKey);
  indexes.relatedPairs.delete(pair);
  relations.set(key, relation);
  if (STRONG_RELATIONS.has(relation.type)) indexes.strongPairs.add(pair);
  if (relation.type === 'related') indexes.relatedPairs.set(pair, new Set([key]));
}

async function readPatch(path) {
  const media = new Map();
  const relations = [];
  await scanJsonl(
    path,
    (line) => {
      if (line.type === 'media') media.set(line.id, line);
      else if (line.type === 'relation') relations.push(line.relation);
    },
    { allowTornTail: false },
  );
  return { media, relations };
}

async function readVerifiedPatch(path, inventoryManifest) {
  const manifestPath = path.replace(/\.jsonl$/, '-manifest.json');
  let patchManifest;
  let patchBytes;
  try {
    [patchManifest, patchBytes] = await Promise.all([
      readFile(manifestPath, 'utf8').then(JSON.parse),
      readFile(path),
    ]);
  } catch (error) {
    throw new Error(`Verified patch unavailable at ${path}: ${error.message}`);
  }
  const sha256 = createHash('sha256').update(patchBytes).digest('hex');
  if (patchManifest.sha256 !== sha256) {
    throw new Error(`Patch SHA-256 mismatch; expected ${patchManifest.sha256}, got ${sha256}`);
  }
  if (!Array.isArray(patchManifest.blockingErrors) || patchManifest.blockingErrors.length) {
    throw new Error(
      `Patch has blocking errors: ${(patchManifest.blockingErrors ?? []).join('; ')}`,
    );
  }
  if (patchManifest.sourceInventory !== inventoryManifest.generatedAt) {
    throw new Error('Patch was built from a different inventory; regenerate it before reporting');
  }
  if (
    !isDeepStrictEqual(patchManifest.sourceSeedHashes ?? null, inventoryManifest.seedHashes ?? null)
  ) {
    throw new Error(
      'Patch source seed hashes do not match the inventory; regenerate it before reporting',
    );
  }
  const patch = await readPatch(path);
  return { ...patch, sha256, manifest: patchManifest, manifestPath };
}

async function runReport(options = {}) {
  const seedDir = resolve(options.seedDir ?? DEFAULT_SEED_DIR);
  const paths = workPaths(seedDir);
  const manifest = JSON.parse(await readFile(paths.manifestPath, 'utf8'));
  const index = JSON.parse(await readFile(paths.indexPath, 'utf8'));
  const vocabulary = options.vocabulary ?? loadVocabulary(options.vocabularyPath);
  const summaries = options.pilots ? manifest.pilots : manifest.batches;
  const scope = new Set();
  const kinds = new Map();
  const resultStats = Object.fromEntries(
    KIND_ORDER.map((kind) => [
      kind,
      {
        statuses: {},
        enrichedIds: new Set(),
        invalid: 0,
        missing: 0,
        sources: {},
        unmapped: {},
        unknownRecommendationTargets: 0,
        recommendationRelationOverlaps: 0,
        providerFailures: 0,
      },
    ]),
  );
  for (const summary of summaries) {
    const batch = JSON.parse(await readFile(resolve(paths.workDir, summary.path), 'utf8'));
    const loaded = await loadResults(batch, resolve(paths.workDir, summary.result), vocabulary);
    const stats = resultStats[batch.kind];
    stats.invalid += loaded.invalid.length;
    for (const work of batch.works) {
      scope.add(work.id);
      kinds.set(work.id, work.kind);
      if (!loaded.entries.has(work.id)) stats.missing++;
    }
    for (const entry of loaded.entries.values()) {
      stats.statuses[entry.status] = (stats.statuses[entry.status] ?? 0) + 1;
      if (entry.status === 'error' || entry.status === 'unverified') stats.providerFailures++;
      if (
        entry.status === 'enriched' ||
        (entry.status === 'partial' && changedFields(entry).length)
      ) {
        stats.enrichedIds.add(entry.id);
      }
      for (const source of entry.sources ?? []) {
        const host = new URL(source.url).hostname;
        stats.sources[host] = (stats.sources[host] ?? 0) + 1;
      }
      for (const term of entry.unmappedTerms ?? [])
        stats.unmapped[term] = (stats.unmapped[term] ?? 0) + 1;
      const recommendations = new Set([
        ...(entry.metadata.recommendations ?? []),
        ...(entry.metadata.showRecommendations ?? []),
      ]);
      for (const id of recommendations) if (!index.kinds[id]) stats.unknownRecommendationTargets++;
      const relations = new Set(
        (entry.relations ?? []).flatMap((relation) => [relation.fromId, relation.toId]),
      );
      for (const id of recommendations)
        if (relations.has(id)) stats.recommendationRelationOverlaps++;
    }
  }

  const patchPath = resolve(options.patchPath ?? DEFAULT_PATCH_PATH);
  const patch = await readVerifiedPatch(patchPath, manifest);
  const beforeRelations = new Map();
  await scanJsonl(
    paths.relationsBeforePath,
    (relation) => {
      beforeRelations.set(relationKey(relation), relation);
    },
    { allowTornTail: false },
  );
  const projectedRelations = new Map(beforeRelations);
  const projectionIndex = projectionIndexes(projectedRelations);
  for (const relation of patch.relations)
    projectRelation(projectedRelations, projectionIndex, relation);
  const addedRelations = [...projectedRelations.entries()].filter(
    ([key]) => !beforeRelations.has(key),
  );
  const scopedAddedRelations = addedRelations.filter(
    ([, relation]) => scope.has(relation.fromId) || scope.has(relation.toId),
  );
  const seedSet = options.actual ? await loadSeedSet(seedDir) : null;
  const actualRelations = new Map();
  if (seedSet) {
    for (const seed of seedSet.seeds.values()) {
      for (const relation of seed.data.catalog_media_relation ?? []) {
        actualRelations.set(relationKey(relation), relation);
      }
    }
  }
  const buckets = Object.fromEntries(
    KIND_ORDER.map((kind) => [
      kind,
      {
        total: 0,
        before: Object.fromEntries(COVERAGE_FIELDS.map((field) => [field, 0])),
        after: Object.fromEntries(COVERAGE_FIELDS.map((field) => [field, 0])),
        beforeTags: 0,
        afterTags: 0,
        beforeShowTags: 0,
        afterShowTags: 0,
        creditsAdded: 0,
        recommendationsAdded: 0,
        relationsAdded: 0,
        actualMismatches: [],
        actualRelationMismatches: [],
      },
    ]),
  );
  await scanJsonl(paths.inventoryPath, (work) => {
    if (!scope.has(work.id)) return;
    const bucket = buckets[work.kind];
    bucket.total++;
    const patchMedia = patch.media.get(work.id);
    const published = normalizeMediaMetadata(patchMedia?.metadata ?? {});
    let afterMetadata = { ...work.metadata, ...published };
    if (seedSet) {
      const copies = seedSet.homes.get(work.id) ?? [];
      const reference = copies.find((copy) => copy.seed === work.sourceSeed) ?? copies[0];
      afterMetadata = reference?.row.metadata ?? {};
      for (const copy of copies) {
        const actualMetadata = copy.row.metadata ?? {};
        for (const field of Object.keys(published)) {
          if (!isDeepStrictEqual(actualMetadata[field] ?? null, published[field] ?? null)) {
            if (bucket.actualMismatches.length < 20) {
              bucket.actualMismatches.push({
                id: work.id,
                field,
                seed: copy.seed,
                projected: published[field],
                actual: actualMetadata[field] ?? null,
              });
            }
          }
        }
      }
    }
    for (const field of COVERAGE_FIELDS) {
      if (present(work.metadata?.[field])) bucket.before[field]++;
      if (present(afterMetadata?.[field])) bucket.after[field]++;
    }
    bucket.beforeTags += length(work.metadata?.tags);
    bucket.afterTags += length(afterMetadata?.tags);
    bucket.beforeShowTags += length(work.metadata?.showTags);
    bucket.afterShowTags += length(afterMetadata?.showTags);
    bucket.creditsAdded += Math.max(
      0,
      length(afterMetadata?.credits) - length(work.metadata?.credits),
    );
    const beforeRecommendations =
      length(work.metadata?.recommendations) + length(work.metadata?.showRecommendations);
    const afterRecommendations =
      length(afterMetadata?.recommendations) + length(afterMetadata?.showRecommendations);
    bucket.recommendationsAdded += Math.max(0, afterRecommendations - beforeRecommendations);
  });

  for (const [, relation] of scopedAddedRelations) {
    for (const kind of new Set([kinds.get(relation.fromId), kinds.get(relation.toId)])) {
      if (kind) buckets[kind].relationsAdded++;
    }
  }
  if (seedSet) {
    for (const relation of patch.relations) {
      const key = relationKey(relation);
      if (!projectedRelations.has(key) || actualRelations.has(key)) continue;
      for (const kind of new Set([kinds.get(relation.fromId), kinds.get(relation.toId)])) {
        if (!kind) continue;
        const bucket = buckets[kind];
        if (bucket.actualRelationMismatches.length < 20) {
          bucket.actualRelationMismatches.push({ relation, projected: true, actual: false });
        }
      }
    }
  }

  let mergeReport = null;
  try {
    mergeReport = JSON.parse(
      await readFile(
        resolve(options.mergeReportPath ?? resolve(paths.reportsDir, 'merge-report.json')),
        'utf8',
      ),
    );
  } catch {}
  const mergeReportMatchesPatch = !mergeReport || mergeReport.patch?.sha256 === patch.sha256;
  const report = {
    generatedAt: new Date().toISOString(),
    mode: options.actual ? 'actual seeds' : 'projected patch',
    allowErrors: Boolean(mergeReport?.allowErrors),
    inventoryGeneratedAt: manifest.generatedAt,
    scope: options.pilots ? 'pilots' : 'full catalog',
    patch: patchPath,
    patchSha256: patch.sha256,
    patchGeneratedAt: patch.manifest.generatedAt,
    patchSourceInventory: patch.manifest.sourceInventory,
    mergeReportMatchesPatch,
    patchRelations: patch.relations.length,
    relationsAdded: scopedAddedRelations.length,
    relationWritesByMerge: mergeReport?.relations?.appliedCount ?? null,
    relationTypes: mergeReport?.relations?.byType ?? {},
    categories: {},
    mergeConflicts: mergeReport
      ? {
          blocking: mergeReport.blockingErrors ?? [],
          metadata: mergeReport.metadata?.conflicts?.length ?? 0,
          copy: mergeReport.metadata?.copyConflicts?.length ?? 0,
          list: mergeReport.metadata?.listConflicts?.length ?? 0,
          relations: mergeReport.relations?.conflicts?.length ?? 0,
          providerFailures: Object.values(resultStats).reduce(
            (sum, stats) => sum + stats.providerFailures,
            0,
          ),
          allowErrors: Boolean(mergeReport.allowErrors),
        }
      : null,
  };
  for (const kind of KIND_ORDER) {
    const bucket = buckets[kind];
    if (!bucket.total) continue;
    const stats = resultStats[kind];
    report.categories[kind] = {
      total: bucket.total,
      enriched: stats.enrichedIds.size,
      statuses: stats.statuses,
      invalidResults: stats.invalid,
      missingResults: stats.missing,
      providerFailures: stats.providerFailures,
      unknownRecommendationTargets: stats.unknownRecommendationTargets,
      recommendationRelationOverlaps: stats.recommendationRelationOverlaps,
      averageTagsBefore: bucket.beforeTags / bucket.total,
      averageTagsAfter: bucket.afterTags / bucket.total,
      averageShowTagsBefore: bucket.beforeShowTags / bucket.total,
      averageShowTagsAfter: bucket.afterShowTags / bucket.total,
      creditsAdded: bucket.creditsAdded,
      recommendationsAdded: bucket.recommendationsAdded,
      relationsAdded: bucket.relationsAdded,
      coverage: Object.fromEntries(
        COVERAGE_FIELDS.map((field) => [
          field,
          {
            before: bucket.before[field],
            after: bucket.after[field],
            beforePercent: Number(percent(bucket.before[field], bucket.total).replace('%', '')),
            afterPercent: Number(percent(bucket.after[field], bucket.total).replace('%', '')),
          },
        ]),
      ),
      sources: stats.sources,
      topUnmappedTerms: Object.entries(stats.unmapped)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 50),
      actualMismatches: bucket.actualMismatches,
      actualRelationMismatches: bucket.actualRelationMismatches,
    };
  }
  report.ok =
    Object.values(report.categories).every(
      (category) =>
        category.invalidResults === 0 &&
        category.missingResults === 0 &&
        (mergeReport?.allowErrors || category.providerFailures === 0) &&
        category.actualMismatches.length === 0 &&
        category.actualRelationMismatches.length === 0,
    ) &&
    !mergeReport?.blockingErrors?.length &&
    Number.isInteger(report.relationsAdded) &&
    mergeReportMatchesPatch;
  return { report, paths };
}

function markdown(report) {
  const lines = [
    '# Trackt catalog enrichment report',
    '',
    `Generated: ${report.generatedAt}`,
    `Scope: ${report.scope} (${report.mode})`,
    `Inventory: ${report.inventoryGeneratedAt}`,
    `Patch: \`${report.patch}\``,
    `Patch SHA-256: \`${report.patchSha256}\`; generated: ${report.patchGeneratedAt}; merge report matches: ${report.mergeReportMatchesPatch}`,
    `Relations in patch: ${report.patchRelations}; unique relations added: ${report.relationsAdded}; relation writes in last merge: ${report.relationWritesByMerge ?? 'unknown'}`,
    '',
    '## Summary',
    '',
    '| Kind | Works | Enriched | Statuses | Avg tags before → after | Avg show tags before → after | Credits added | Recommendations added | Relations added | Invalid / missing |',
    '|---|---:|---:|---|---:|---:|---:|---:|---:|---:|',
  ];
  for (const [kind, category] of Object.entries(report.categories)) {
    lines.push(
      `| ${kind} | ${category.total} | ${category.enriched} | ${JSON.stringify(category.statuses)} | ${category.averageTagsBefore.toFixed(2)} → ${category.averageTagsAfter.toFixed(2)} | ${category.averageShowTagsBefore.toFixed(2)} → ${category.averageShowTagsAfter.toFixed(2)} | ${category.creditsAdded} | ${category.recommendationsAdded} | ${category.relationsAdded} | ${category.invalidResults} / ${category.missingResults} |`,
    );
  }
  for (const [kind, category] of Object.entries(report.categories)) {
    lines.push(
      '',
      `## ${kind}`,
      '',
      `- Provider failures: ${category.providerFailures}${report.allowErrors ? ' (explicitly allowed and documented)' : ''}`,
      `- Unknown recommendation targets: ${category.unknownRecommendationTargets}`,
      `- Recommendation/relation overlaps: ${category.recommendationRelationOverlaps}`,
      '',
      '### Field coverage',
      '',
      '| Field | Before | After |',
      '|---|---:|---:|',
    );
    for (const [field, coverage] of Object.entries(category.coverage)) {
      if (!coverage.before && !coverage.after) continue;
      lines.push(
        `| \`${field}\` | ${coverage.before} (${coverage.beforePercent}%) | ${coverage.after} (${coverage.afterPercent}%) |`,
      );
    }
    lines.push('', '### Sources', '');
    for (const [source, count] of Object.entries(category.sources).sort((a, b) => b[1] - a[1])) {
      lines.push(`- ${source}: ${count}`);
    }
    if (category.topUnmappedTerms.length) {
      lines.push('', '### Top unmapped terms (local review queue)', '');
      for (const [term, count] of category.topUnmappedTerms.slice(0, 20))
        lines.push(`- ${term}: ${count}`);
    }
    if (category.actualMismatches.length) {
      lines.push(
        '',
        `### Actual persistence mismatches (${category.actualMismatches.length} shown)`,
        '',
        '```json',
        JSON.stringify(category.actualMismatches, null, 2),
        '```',
      );
    }
    if (category.actualRelationMismatches.length) {
      lines.push(
        '',
        `### Actual relation mismatches (${category.actualRelationMismatches.length} shown)`,
        '',
        '```json',
        JSON.stringify(category.actualRelationMismatches, null, 2),
        '```',
      );
    }
  }
  lines.push(
    '',
    '## Conflicts and failures',
    '',
    'See `scripts/catalog-research/enrichment-failures.md` for work-level provider failures and partial results.',
    '',
    '```json',
    JSON.stringify(report.mergeConflicts, null, 2),
    '```',
  );
  lines.push(
    '',
    '## Reproduce and resume',
    '',
    '```sh',
    'node scripts/catalog-research/enrichment/inventory.mjs',
    'node scripts/catalog-research/enrichment/collect.mjs --worker --kind movie --pilot',
    'node scripts/catalog-research/enrichment/collect.mjs --worker --kind series --pilot',
    'node scripts/catalog-research/enrichment/collect.mjs --worker --kind anime --pilot',
    'node scripts/catalog-research/enrichment/collect.mjs --worker --kind manga --pilot',
    'node scripts/catalog-research/enrichment/collect.mjs --worker --kind webtoon --pilot',
    'node scripts/catalog-research/enrichment/collect.mjs --worker --kind game --pilot',
    'node scripts/catalog-research/enrichment/validate.mjs --pilots',
    'node scripts/catalog-research/enrichment/qa.mjs --pilots --sample 20',
    '# Full workers (one per kind; provider rate limits are shared)',
    'node scripts/catalog-research/enrichment/collect.mjs --worker --kind movie',
    'node scripts/catalog-research/enrichment/collect.mjs --worker --kind series',
    'node scripts/catalog-research/enrichment/collect.mjs --worker --kind anime',
    'node scripts/catalog-research/enrichment/collect.mjs --worker --kind manga',
    'node scripts/catalog-research/enrichment/collect.mjs --worker --kind webtoon',
    'node scripts/catalog-research/enrichment/collect.mjs --worker --kind game',
    'node scripts/catalog-research/enrichment/status.mjs',
    'node scripts/catalog-research/enrichment/vocabulary-candidates.mjs',
    'node scripts/catalog-research/enrichment/build-vocabulary.mjs',
    '# Reprocess every kind with --reprocess after reviewing the vocabulary.',
    'node scripts/catalog-research/enrichment/collect.mjs --worker --kind movie --reprocess --concurrency 16',
    'node scripts/catalog-research/enrichment/collect.mjs --worker --kind series --reprocess --concurrency 16',
    'node scripts/catalog-research/enrichment/collect.mjs --worker --kind anime --reprocess',
    'node scripts/catalog-research/enrichment/collect.mjs --worker --kind manga --reprocess',
    'node scripts/catalog-research/enrichment/collect.mjs --worker --kind webtoon --reprocess',
    'node scripts/catalog-research/enrichment/collect.mjs --worker --kind game --reprocess',
    'node scripts/catalog-research/enrichment/validate.mjs',
    'node scripts/catalog-research/enrichment/qa.mjs --sample 10 --seed 42',
    'node scripts/catalog-research/enrichment/failures.mjs',
    'node scripts/catalog-research/enrichment/merge.mjs',
    '# Without provider failures:',
    'node scripts/catalog-research/enrichment/merge.mjs --apply',
    'node scripts/catalog-research/enrichment/merge.mjs',
    '# After reviewing enrichment-failures.md, use --allow-errors on validate and every merge instead.',
    'node scripts/catalog-research/enrichment/apply-patch.mjs --seeds /path/to/rebuilt-seeds',
    'node scripts/catalog-research/enrichment/apply-patch.mjs --seeds /path/to/rebuilt-seeds --apply',
    'node scripts/catalog-research/enrichment/apply-patch.mjs --seeds /path/to/rebuilt-seeds',
    'node scripts/catalog-research/enrichment/report.mjs --actual',
    '```',
    '',
    'Replay is fail-closed: a missing row or conflict requires restoring the inventory rows or recollecting and regenerating the patch, never bypassing the manifest or conflict guards. `report.mjs` verifies the patch SHA-256, manifest, inventory freshness and merge-report patch hash.',
    '',
    'After central publication with `pnpm --filter @trackt/catalog db:seed:all`, existing local materializations refresh through `syncFromCatalog` on media views (six-hour per-process TTL; a restart clears it). No remote instance is contacted by these scripts.',
    '',
  );
  return lines.join('\n');
}

async function main() {
  const argv = process.argv.slice(2);
  const value = (flag, fallback) => {
    const at = argv.indexOf(flag);
    return at >= 0 ? argv[at + 1] : fallback;
  };
  const pilots = argv.includes('--pilots');
  const { report, paths } = await runReport({
    seedDir: value('--seeds', DEFAULT_SEED_DIR),
    patchPath: value('--patch', DEFAULT_PATCH_PATH),
    mergeReportPath: value('--merge-report'),
    vocabularyPath: value('--vocabulary'),
    pilots,
    actual: argv.includes('--actual'),
  });
  const output = resolve(
    value(
      '--out',
      pilots ? resolve(CATALOG_RESEARCH_DIR, 'enrichment-pilot-report.md') : DEFAULT_REPORT_PATH,
    ),
  );
  await writeFile(output, markdown(report));
  const jsonPath = resolve(paths.reportsDir, pilots ? 'pilot-report.json' : 'final-report.json');
  await writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    JSON.stringify(
      {
        ok: report.ok,
        mode: report.mode,
        categories: Object.fromEntries(
          Object.entries(report.categories).map(([kind, category]) => [
            kind,
            {
              total: category.total,
              enriched: category.enriched,
              averageTagsAfter: category.averageTagsAfter,
              averageShowTagsAfter: category.averageShowTagsAfter,
              creditsAdded: category.creditsAdded,
              recommendationsAdded: category.recommendationsAdded,
              relationsAdded: category.relationsAdded,
            },
          ]),
        ),
        output,
        jsonPath,
      },
      null,
      2,
    ),
  );
  if (!report.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}

export { runReport, markdown, readVerifiedPatch };
