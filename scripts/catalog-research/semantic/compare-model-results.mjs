import fs from 'node:fs';

const [lot, startArg, endArg, dir] = process.argv.slice(2);
if (!lot || !startArg || !endArg || !dir) {
  throw new Error(
    'Usage: node compare-model-results.mjs <lot> <startLine> <endLine> <comparisonDir>',
  );
}
const start = Number(startArg);
const end = Number(endArg);
const root = '/home/paulv/src/Trackt/apps/catalog/seed/enrichment/semantic';
const readJsonl = (path) =>
  fs
    .readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
const works = readJsonl(`${dir}/input.works.jsonl`);
const allResults = readJsonl(`${root}/results/${lot}.jsonl`);
const baseline = allResults.slice(start - 1, end);
const nanoFiles = fs
  .readdirSync(dir)
  .filter((name) => /^nano-\d+\.json$/.test(name))
  .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
const nano = nanoFiles.map((name) => JSON.parse(fs.readFileSync(`${dir}/${name}`, 'utf8')));

if (baseline.length !== works.length)
  throw new Error(`Baseline count ${baseline.length} != input count ${works.length}`);
if (nano.length !== works.length)
  throw new Error(
    `Nano count ${nano.length} != input count ${works.length}; files: ${nanoFiles.join(', ')}`,
  );
works.forEach((work, index) => {
  if (baseline[index].id !== work.id)
    throw new Error(`Baseline UUID mismatch at ${index + 1}: ${baseline[index].id} != ${work.id}`);
  if (nano[index].id !== work.id || nano[index].title !== work.title) {
    throw new Error(
      `Nano UUID/title mismatch at ${index + 1}: ${nano[index].id} / ${nano[index].title} != ${work.id} / ${work.title}`,
    );
  }
});

fs.writeFileSync(
  `${dir}/flash-baseline.jsonl`,
  baseline.map((result) => JSON.stringify(result)).join('\n') + '\n',
);
fs.writeFileSync(
  `${dir}/nano-high.jsonl`,
  nano.map((result) => JSON.stringify(result)).join('\n') + '\n',
);

const vocabulary = JSON.parse(fs.readFileSync(`${root}/vocabulary.json`, 'utf8')).fields;
const arrayFields = ['tags', 'moods', 'settings', 'universeTypes'];
const allowed = Object.fromEntries(
  [...arrayFields, 'pacing'].map((field) => [field, new Set(vocabulary[field] || [])]),
);
const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object || {}, key);
const unique = (values) => [...new Set(Array.isArray(values) ? values : [])];

function finalFor(work, result) {
  const final = {};
  for (const field of arrayFields) {
    const seed = Array.isArray(work.metadata?.[field]) ? work.metadata[field] : [];
    const value = hasOwn(result.metadata, field) ? result.metadata[field] : seed;
    final[field] = unique(value);
  }
  final.pacing = hasOwn(result.metadata, 'pacing')
    ? result.metadata.pacing
    : (work.metadata?.pacing ?? null);
  return final;
}

function compareValues(baselineValues, nanoValues) {
  const a = unique(baselineValues);
  const b = unique(nanoValues);
  const setA = new Set(a);
  const setB = new Set(b);
  const added = b.filter((value) => !setA.has(value));
  const removed = a.filter((value) => !setB.has(value));
  const intersection = a.filter((value) => setB.has(value)).length;
  const union = new Set([...a, ...b]).size;
  return {
    baseline: a,
    nano: b,
    baselineCount: a.length,
    nanoCount: b.length,
    delta: b.length - a.length,
    added,
    removed,
    jaccard: union === 0 ? 1 : intersection / union,
    exactOrdered: JSON.stringify(a) === JSON.stringify(b),
    exactSet: added.length === 0 && removed.length === 0,
  };
}

const aggregate = Object.fromEntries(
  [...arrayFields, 'pacing'].map((field) => [
    field,
    {
      exactOrdered: 0,
      exactSet: 0,
      baselineTotal: 0,
      nanoTotal: 0,
      worksNanoFewer: 0,
      worksNanoMore: 0,
      addedTotal: 0,
      removedTotal: 0,
      jaccardSum: 0,
      pairs: 0,
    },
  ]),
);
const invalid = { baseline: [], nano: [] };
const statuses = { baseline: {}, nano: {} };
const sourceCounts = { baseline: 0, nano: 0 };
const emptyMetadata = { baseline: 0, nano: 0 };
const differences = [];
let allExactOrdered = 0;
let allExactSet = 0;
let pacingExact = 0;

works.forEach((work, index) => {
  const baselineFinal = finalFor(work, baseline[index]);
  const nanoFinal = finalFor(work, nano[index]);
  const difference = {
    id: work.id,
    title: work.title,
    year: work.year,
    fields: {},
    pacing: null,
    removedTotal: 0,
    addedTotal: 0,
  };
  let workExactOrdered = true;
  let workExactSet = true;

  for (const field of arrayFields) {
    const comparison = compareValues(baselineFinal[field], nanoFinal[field]);
    difference.fields[field] = comparison;
    const agg = aggregate[field];
    agg.pairs += 1;
    agg.jaccardSum += comparison.jaccard;
    agg.baselineTotal += comparison.baselineCount;
    agg.nanoTotal += comparison.nanoCount;
    if (comparison.exactOrdered) agg.exactOrdered += 1;
    else workExactOrdered = false;
    if (comparison.exactSet) agg.exactSet += 1;
    else workExactSet = false;
    if (comparison.delta < 0) agg.worksNanoFewer += 1;
    if (comparison.delta > 0) agg.worksNanoMore += 1;
    agg.addedTotal += comparison.added.length;
    agg.removedTotal += comparison.removed.length;
    difference.removedTotal += comparison.removed.length;
    difference.addedTotal += comparison.added.length;

    for (const [label, values] of [
      ['baseline', baselineFinal[field]],
      ['nano', nanoFinal[field]],
    ]) {
      for (const value of values) {
        if (!allowed[field].has(value))
          invalid[label].push({ id: work.id, title: work.title, field, value });
      }
    }
  }

  const pacingSame = baselineFinal.pacing === nanoFinal.pacing;
  difference.pacing = { baseline: baselineFinal.pacing, nano: nanoFinal.pacing, equal: pacingSame };
  aggregate.pacing.pairs += 1;
  aggregate.pacing.jaccardSum += pacingSame ? 1 : 0;
  if (pacingSame) {
    aggregate.pacing.exactOrdered += 1;
    aggregate.pacing.exactSet += 1;
    pacingExact += 1;
  } else {
    workExactOrdered = false;
    workExactSet = false;
  }
  for (const [label, value] of [
    ['baseline', baselineFinal.pacing],
    ['nano', nanoFinal.pacing],
  ]) {
    if (value != null && !allowed.pacing.has(value))
      invalid[label].push({ id: work.id, title: work.title, field: 'pacing', value });
  }

  if (workExactOrdered) allExactOrdered += 1;
  if (workExactSet) allExactSet += 1;
  difference.hasDifference = !workExactSet || !pacingSame;
  if (difference.hasDifference) differences.push(difference);

  for (const [label, result] of [
    ['baseline', baseline[index]],
    ['nano', nano[index]],
  ]) {
    statuses[label][result.status] = (statuses[label][result.status] || 0) + 1;
    if (Array.isArray(result.sources) && result.sources.length > 0) sourceCounts[label] += 1;
    if (!result.metadata || Object.keys(result.metadata).length === 0) emptyMetadata[label] += 1;
  }
});

for (const field of [...arrayFields, 'pacing']) {
  const agg = aggregate[field];
  agg.exactOrderedPct = agg.exactOrdered / works.length;
  agg.exactSetPct = agg.exactSet / works.length;
  agg.meanJaccard = agg.jaccardSum / agg.pairs;
  agg.deltaTotal = agg.nanoTotal - agg.baselineTotal;
}

const slim = (difference) => ({
  id: difference.id,
  title: difference.title,
  removedTotal: difference.removedTotal,
  addedTotal: difference.addedTotal,
  pacing: difference.pacing,
  fields: Object.fromEntries(
    arrayFields.map((field) => [
      field,
      {
        baselineCount: difference.fields[field].baselineCount,
        nanoCount: difference.fields[field].nanoCount,
        added: difference.fields[field].added,
        removed: difference.fields[field].removed,
      },
    ]),
  ),
});
const topDetailLoss = differences
  .filter((difference) => difference.removedTotal > 0)
  .sort((a, b) => b.removedTotal - a.removedTotal || a.addedTotal - b.addedTotal)
  .slice(0, 12)
  .map(slim);
const topNanoExtra = differences
  .filter((difference) => difference.addedTotal > 0)
  .sort((a, b) => b.addedTotal - a.addedTotal || b.removedTotal - a.removedTotal)
  .slice(0, 12)
  .map(slim);

const report = {
  lot,
  baseline: {
    model: 'Existing session (Flash, per user)',
    resultLines: `${start}-${end}`,
    count: baseline.length,
  },
  nano: {
    model: 'mistral-5-0-nano',
    reasoningEffort: 'high',
    count: nano.length,
    independent: true,
  },
  overall: {
    works: works.length,
    allFieldsExactOrdered: allExactOrdered,
    allFieldsExactSet: allExactSet,
    pacingExact,
    worksWithAnyDifference: differences.length,
    statuses,
    sourceCounts,
    emptyMetadata,
    invalidCounts: { baseline: invalid.baseline.length, nano: invalid.nano.length },
  },
  aggregate,
  invalid,
  topDetailLoss,
  topNanoExtra,
};
fs.writeFileSync(
  `${dir}/differences.jsonl`,
  differences.map((difference) => JSON.stringify(difference)).join('\n') +
    (differences.length ? '\n' : ''),
);
fs.writeFileSync(`${dir}/comparison-report.json`, JSON.stringify(report, null, 2) + '\n');

const pct = (value) => `${(100 * value).toFixed(1)}%`;
const lines = [
  `# Model comparison — ${lot}`,
  '',
  `- Baseline: existing Flash session (per user), result lines ${start}-${end} (${baseline.length} works).`,
  `- Nano: mistral-5-0-nano, reasoning_effort=high, independent run (${nano.length} works).`,
  `- All-field exact set matches: ${allExactSet}/${works.length}; exact ordered matches: ${allExactOrdered}/${works.length}.`,
  `- Pacing exact matches: ${pacingExact}/${works.length}.`,
  `- Works with any difference: ${differences.length}/${works.length}.`,
  '',
  '## Per-field volume and similarity',
  '',
  '| Field | Exact set | Exact ordered | Baseline values | Nano values | Δ | Nano fewer | Added | Removed | Mean Jaccard |',
  '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
];
for (const field of arrayFields) {
  const agg = aggregate[field];
  lines.push(
    `| ${field} | ${pct(agg.exactSetPct)} | ${pct(agg.exactOrderedPct)} | ${agg.baselineTotal} | ${agg.nanoTotal} | ${agg.deltaTotal} | ${agg.worksNanoFewer} | ${agg.addedTotal} | ${agg.removedTotal} | ${agg.meanJaccard.toFixed(3)} |`,
  );
}
lines.push(
  '',
  `## Status / validity`,
  '',
  `- Statuses baseline: ${JSON.stringify(statuses.baseline)}; nano: ${JSON.stringify(statuses.nano)}.`,
  `- Empty metadata: baseline ${emptyMetadata.baseline}; nano ${emptyMetadata.nano}.`,
  `- Results with sources: baseline ${sourceCounts.baseline}; nano ${sourceCounts.nano}.`,
  `- Invalid vocab values: baseline ${invalid.baseline.length}; nano ${invalid.nano.length}.`,
  '',
);

const renderSlim = (title, entries) => {
  lines.push(`## ${title}`, '');
  if (!entries.length) {
    lines.push('None.', '');
    return;
  }
  for (const entry of entries) {
    const details = arrayFields
      .map((field) => {
        const value = entry.fields[field];
        const parts = [];
        if (value.removed.length) parts.push(`-${value.removed.join(', -')}`);
        if (value.added.length) parts.push(`+${value.added.join(', +')}`);
        return parts.length
          ? `${field} (${value.baselineCount}→${value.nanoCount}): ${parts.join('; ')}`
          : null;
      })
      .filter(Boolean);
    lines.push(
      `- **${entry.title}** (${entry.id}) — removed ${entry.removedTotal}, added ${entry.addedTotal}${details.length ? `; ${details.join(' | ')}` : ''}`,
    );
  }
  lines.push('');
};
renderSlim('Largest detail loss (baseline values absent from Nano)', topDetailLoss);
renderSlim('Largest Nano additions (review for hallucination or useful new detail)', topNanoExtra);

if (invalid.nano.length) {
  lines.push('## Nano invalid values', '');
  for (const item of invalid.nano.slice(0, 30))
    lines.push(`- ${item.title} — ${item.field}: ${item.value}`);
  lines.push('');
}
lines.push(
  '## Interpretation caveat',
  '',
  'These metrics measure detail volume and overlap, not semantic correctness. Review the largest differences manually for hallucinations, identity errors and spoiler violations. Token usage is not captured by this script.',
  '',
);
fs.writeFileSync(`${dir}/comparison-report.md`, lines.join('\n'));
console.log(
  JSON.stringify(
    {
      report: `${dir}/comparison-report.md`,
      json: `${dir}/comparison-report.json`,
      differences: `${dir}/differences.jsonl`,
      overall: report.overall,
      aggregate,
    },
    null,
    2,
  ),
);
