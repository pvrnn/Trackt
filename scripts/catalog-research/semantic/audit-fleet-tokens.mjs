import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';

const ROOT_SESSION = 'ea655bd1-949c-4986-b07d-d447d12faf02';
const LOGS_DIR = '/mnt/c/Users/paulv/.vibe/logs/session/unified';
const WORK_DIR = '/home/paulv/src/Trackt/apps/catalog/seed/enrichment/semantic';
const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
const OUT_DIR = path.join(WORK_DIR, 'qa');
const FLEET_BASELINE_PROCESSED = 7966;
const ROOT_FLEET_BASELINE = {
  inputTokens: 93148880,
  outputTokens: 1087918,
  totalTokens: 94236798,
  cachedInputTokens: 90726400,
};
const scanJournals = process.argv.includes('--scan-journals');

// Baseline = unique works already present when each assignment started.
const ASSIGNMENTS = {
  'worker-movie-0001': [['movie-0001', 219]],
  'worker-movie-0003': [['movie-0003', 190]],
  'worker-movie-0004': [['movie-0004', 216]],
  'worker-movie-0005': [['movie-0005', 250]],
  'worker-movie-0007': [
    ['movie-0007', 240],
    ['movie-0042', 0],
  ],
  'worker-movie-0008': [['movie-0008', 240]],
  'worker-movie-0009': [['movie-0009', 225]],
  'worker-movie-0011': [['movie-0011', 205]],
  'worker-movie-0012': [['movie-0012', 238]],
  'worker-movie-0013': [
    ['movie-0013', 260],
    ['movie-0043', 0],
  ],
  'worker-movie-0015': [['movie-0015', 180]],
  'worker-movie-0016': [['movie-0016', 210]],
  'worker-movie-0017': [['movie-0017', 260]],
  'worker-movie-0018': [['movie-0018', 221]],
  'worker-movie-0020': [
    ['movie-0020', 264],
    ['movie-0041', 0],
  ],
  'worker-movie-0021': [
    ['movie-0021', 269],
    ['movie-0045', 0],
  ],
  'worker-movie-0023': [['movie-0023', 247]],
  'worker-movie-0024': [['movie-0024', 220]],
  'worker-movie-0025': [
    ['movie-0025', 256],
    ['movie-0044', 0],
  ],
  'worker-movie-0026': [
    ['movie-0026', 258],
    ['movie-0046', 0],
  ],
  'worker-movie-0027': [['movie-0027', 179]],
  'worker-movie-0029': [
    ['movie-0029', 281],
    ['movie-0040', 0],
  ],
  'worker-movie-0030': [['movie-0030', 231]],
  'worker-movie-0031': [
    ['movie-0031', 257],
    ['movie-0047', 0],
  ],
  'worker-movie-0032': [['movie-0032', 250]],
  'worker-movie-0033': [['movie-0033', 0]],
  'worker-movie-0034': [['movie-0034', 0]],
  'worker-movie-0035': [['movie-0035', 0]],
  'worker-movie-0036': [['movie-0036', 0]],
  'worker-movie-0037': [['movie-0037', 0]],
  'worker-movie-0038': [['movie-0038', 0]],
  'worker-movie-0039': [['movie-0039', 0]],
};

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const readJsonl = (file) => {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
};
const usageOf = (entry) => {
  const usage = entry?.session?.tokenUsage || {};
  const inputTokens = usage.inputTokens || 0;
  const outputTokens = usage.outputTokens || 0;
  const cachedInputTokens = usage.cachedInputTokens || 0;
  return {
    inputTokens,
    outputTokens,
    totalTokens: usage.totalTokens ?? inputTokens + outputTokens,
    cachedInputTokens,
    uncachedInputTokens: Math.max(0, inputTokens - cachedInputTokens),
  };
};
const sumUsage = (items) =>
  items.reduce(
    (sum, item) => {
      for (const key of [
        'inputTokens',
        'outputTokens',
        'totalTokens',
        'cachedInputTokens',
        'uncachedInputTokens',
      ]) {
        sum[key] += item[key] || 0;
      }
      return sum;
    },
    {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      cachedInputTokens: 0,
      uncachedInputTokens: 0,
    },
  );
const withDerived = (usage) => ({
  ...usage,
  cachedShare: usage.inputTokens ? usage.cachedInputTokens / usage.inputTokens : 0,
});

async function countCompletionCalls(childDir) {
  const journalDir = path.join(childDir, 'journal');
  if (!fs.existsSync(journalDir)) return { completionCalls: 0, journalFiles: 0 };
  const files = fs
    .readdirSync(journalDir)
    .filter((name) => name.endsWith('.jsonl'))
    .sort();
  let completionCalls = 0;
  for (const name of files) {
    const input = fs.createReadStream(path.join(journalDir, name), { encoding: 'utf8' });
    const lines = readline.createInterface({ input, crlfDelay: Infinity });
    for await (const line of lines) {
      if (line.includes('"type":"completion_succeeded"')) completionCalls += 1;
    }
  }
  return { completionCalls, journalFiles: files.length };
}

const rootSummary = readJson(path.join(LOGS_DIR, ROOT_SESSION, 'listing-summary.json')).entry;
const rootUsage = withDerived(usageOf(rootSummary));
const childDirs = fs
  .readdirSync(LOGS_DIR)
  .filter(
    (name) =>
      name.startsWith('child-') && fs.existsSync(path.join(LOGS_DIR, name, 'listing-summary.json')),
  );
const children = [];
for (const dir of childDirs) {
  const fullDir = path.join(LOGS_DIR, dir);
  const entry = readJson(path.join(fullDir, 'listing-summary.json')).entry;
  if (entry.session?.rootSessionId !== ROOT_SESSION) continue;
  const preview = entry.session?.preview || '';
  const lotMatch = preview.match(/Lot assigné : (movie-\d+)/);
  const worker = lotMatch ? `worker-${lotMatch[1]}` : `unknown-${dir}`;
  const journalCounts = scanJournals
    ? await countCompletionCalls(fullDir)
    : { completionCalls: null, journalFiles: null };
  children.push({
    worker,
    sessionId: dir,
    status: entry.session?.status?.type || 'unknown',
    activeTurnId: entry.session?.status?.activeTurnId || null,
    createdAt: entry.session?.createdAt || null,
    updatedAt: entry.session?.updatedAt || null,
    usage: withDerived(usageOf(entry)),
    contextUsage: entry.session?.contextUsage || null,
    ...journalCounts,
  });
}

const unknownWorkers = children
  .filter((child) => !ASSIGNMENTS[child.worker])
  .map((child) => child.worker);
const missingWorkers = Object.keys(ASSIGNMENTS).filter(
  (worker) => !children.some((child) => child.worker === worker),
);
const workers = Object.entries(ASSIGNMENTS).map(([worker, assignments]) => {
  const child = children.find((item) => item.worker === worker);
  const assignmentRows = assignments.map(([lot, baseline]) => {
    const results = readJsonl(path.join(WORK_DIR, 'results', `${lot}.jsonl`));
    const uniqueDone = new Set(results.map((result) => result.id)).size;
    return {
      lot,
      baseline,
      uniqueDone,
      resultLines: results.length,
      worksWritten: Math.max(0, uniqueDone - baseline),
    };
  });
  const worksWritten = assignmentRows.reduce((sum, row) => sum + row.worksWritten, 0);
  const usage =
    child?.usage ||
    withDerived({
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      cachedInputTokens: 0,
      uncachedInputTokens: 0,
    });
  return {
    worker,
    sessionId: child?.sessionId || null,
    status: child?.status || 'missing-log',
    assignments: assignmentRows,
    worksWritten,
    usage,
    completionCalls: child?.completionCalls ?? null,
    callsPerWork:
      child?.completionCalls && worksWritten ? child.completionCalls / worksWritten : null,
    inputTokensPerCall: child?.completionCalls ? usage.inputTokens / child.completionCalls : null,
    outputTokensPerCall: child?.completionCalls ? usage.outputTokens / child.completionCalls : null,
    tokensPerWork: worksWritten
      ? {
          input: usage.inputTokens / worksWritten,
          uncachedInput: usage.uncachedInputTokens / worksWritten,
          output: usage.outputTokens / worksWritten,
          total: usage.totalTokens / worksWritten,
        }
      : null,
  };
});

const childrenUsage = withDerived(sumUsage(children.map((child) => child.usage)));
const combinedUsage = withDerived(sumUsage([rootUsage, childrenUsage]));
const rootFleetDelta = withDerived({
  inputTokens: rootUsage.inputTokens - ROOT_FLEET_BASELINE.inputTokens,
  outputTokens: rootUsage.outputTokens - ROOT_FLEET_BASELINE.outputTokens,
  totalTokens: rootUsage.totalTokens - ROOT_FLEET_BASELINE.totalTokens,
  cachedInputTokens: rootUsage.cachedInputTokens - ROOT_FLEET_BASELINE.cachedInputTokens,
  uncachedInputTokens:
    rootUsage.inputTokens -
    ROOT_FLEET_BASELINE.inputTokens -
    (rootUsage.cachedInputTokens - ROOT_FLEET_BASELINE.cachedInputTokens),
});
const fleetCombinedUsage = withDerived(sumUsage([rootFleetDelta, childrenUsage]));
const childCompletionCalls = scanJournals
  ? children.reduce((sum, child) => sum + (child.completionCalls || 0), 0)
  : null;
const fleetWorks = workers.reduce((sum, worker) => sum + worker.worksWritten, 0);
const status = JSON.parse(
  execFileSync(process.execPath, [path.join(SCRIPT_DIR, 'status.mjs')], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  }),
);
const assignOutput = execFileSync(
  process.execPath,
  [path.join(SCRIPT_DIR, 'assign.mjs'), '--limit', '400'],
  { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
);
const manifest = readJson(path.join(WORK_DIR, 'manifest.json'));
const incompleteNames = new Set(
  assignOutput
    .split('\n')
    .filter((line) => /^[a-z]+-\d+\t/.test(line))
    .map((line) => line.split('\t')[0]),
);
const completeBatches = manifest.batches
  .filter((batch) => !incompleteNames.has(batch.name))
  .map((batch) => batch.name);
const statusDelta = status.processedWorks - FLEET_BASELINE_PROCESSED;

const report = {
  generatedAt: new Date().toISOString(),
  rootSession: ROOT_SESSION,
  model: rootSummary.metadata?.active_model || null,
  reasoningEffort: rootSummary.metadata?.reasoning_effort || null,
  pausePolicy:
    'No new assignments after current turns; final report must be rerun when every child is idle.',
  media: {
    uniqueWorks: status.uniqueWorks,
    processedWorks: status.processedWorks,
    completeBatchCount: completeBatches.length,
    completeBatches,
    fleetBaselineProcessed: FLEET_BASELINE_PROCESSED,
    fleetDeltaFromStatus: statusDelta,
    fleetWorksAttributedToWorkers: fleetWorks,
    unattributedDelta: statusDelta - fleetWorks,
    byKind: status.byKind,
  },
  tokens: {
    note: 'Counters come from separate root and child listing-summary.json files. inputTokens and totalTokens include cached input. uncachedInputTokens = inputTokens - cachedInputTokens. No subscription cost is inferred.',
    root: rootUsage,
    rootFleetBaseline: ROOT_FLEET_BASELINE,
    rootFleetDelta,
    children: childrenUsage,
    combinedRootPlusChildren: combinedUsage,
    fleetRootDeltaPlusChildren: fleetCombinedUsage,
    childCount: children.length,
    completionCalls: childCompletionCalls,
    completionCallsPerWork:
      childCompletionCalls && fleetWorks ? childCompletionCalls / fleetWorks : null,
    inputTokensPerCompletionCall: childCompletionCalls
      ? childrenUsage.inputTokens / childCompletionCalls
      : null,
    outputTokensPerCompletionCall: childCompletionCalls
      ? childrenUsage.outputTokens / childCompletionCalls
      : null,
    fleetTokensPerWork: fleetWorks
      ? {
          input: childrenUsage.inputTokens / fleetWorks,
          uncachedInput: childrenUsage.uncachedInputTokens / fleetWorks,
          output: childrenUsage.outputTokens / fleetWorks,
          total: childrenUsage.totalTokens / fleetWorks,
        }
      : null,
  },
  integrity: {
    unknownWorkers,
    missingWorkers,
    runningChildren: children
      .filter((child) => child.status === 'running')
      .map((child) => child.worker),
  },
  workers: workers.sort((a, b) => b.usage.totalTokens - a.usage.totalTokens),
  children: children.sort((a, b) => a.worker.localeCompare(b.worker)),
};

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(
  path.join(OUT_DIR, 'fleet-token-audit.json'),
  JSON.stringify(report, null, 2) + '\n',
);

const millions = (value) => `${(value / 1e6).toFixed(3)} M`;
const thousands = (value) => `${(value / 1e3).toFixed(1)} k`;
const percent = (value) => `${(100 * value).toFixed(2)} %`;
const lines = [
  '# Fleet token and media audit',
  '',
  `- Generated: ${report.generatedAt}`,
  `- Model / effort: ${report.model} / ${report.reasoningEffort}`,
  `- Processed media: **${status.processedWorks} / ${status.uniqueWorks}**`,
  `- New media since fleet baseline: **${statusDelta}**`,
  `- Works attributed to the 32 workers: **${fleetWorks}**`,
  `- Unattributed delta: **${statusDelta - fleetWorks}**`,
  `- Complete batches: **${completeBatches.length}**`,
  '',
  '## Token counters',
  '',
  '| Scope | Input | Cached input | Uncached input | Output | Total |',
  '|---|---:|---:|---:|---:|---:|',
  `| Root cumulative (includes earlier work) | ${millions(rootUsage.inputTokens)} | ${millions(rootUsage.cachedInputTokens)} | ${millions(rootUsage.uncachedInputTokens)} | ${thousands(rootUsage.outputTokens)} | ${millions(rootUsage.totalTokens)} |`,
  `| Root delta since fleet start | ${millions(rootFleetDelta.inputTokens)} | ${millions(rootFleetDelta.cachedInputTokens)} | ${millions(rootFleetDelta.uncachedInputTokens)} | ${thousands(rootFleetDelta.outputTokens)} | ${millions(rootFleetDelta.totalTokens)} |`,
  `| ${children.length} children | ${millions(childrenUsage.inputTokens)} | ${millions(childrenUsage.cachedInputTokens)} | ${millions(childrenUsage.uncachedInputTokens)} | ${thousands(childrenUsage.outputTokens)} | ${millions(childrenUsage.totalTokens)} |`,
  `| **Fleet total (root delta + children)** | **${millions(fleetCombinedUsage.inputTokens)}** | **${millions(fleetCombinedUsage.cachedInputTokens)}** | **${millions(fleetCombinedUsage.uncachedInputTokens)}** | **${thousands(fleetCombinedUsage.outputTokens)}** | **${millions(fleetCombinedUsage.totalTokens)}** |`,
  '',
  `- Child cached share: **${percent(childrenUsage.cachedShare)}**`,
  `- Child completion calls: **${report.tokens.completionCalls ?? 'not scanned (rerun with --scan-journals)'}**`,
  `- Child calls per work: **${report.tokens.completionCallsPerWork?.toFixed(2) ?? 'n/a'}**`,
  `- Child input per call: **${report.tokens.inputTokensPerCompletionCall ? Math.round(report.tokens.inputTokensPerCompletionCall).toLocaleString('en-US') : 'n/a'}**`,
  `- Child output per call: **${report.tokens.outputTokensPerCompletionCall ? Math.round(report.tokens.outputTokensPerCompletionCall).toLocaleString('en-US') : 'n/a'}**`,
  `- Child tokens per attributed work: **${report.tokens.fleetTokensPerWork ? Math.round(report.tokens.fleetTokensPerWork.total).toLocaleString('en-US') : 'n/a'} total**, ${report.tokens.fleetTokensPerWork ? Math.round(report.tokens.fleetTokensPerWork.output).toLocaleString('en-US') : 'n/a'} output`,
  '',
  'No cost is estimated: subscription billing and cached-input pricing are not present in these logs.',
  '',
  '## Workers by total tokens',
  '',
  '| Worker | Status | Works | Input | Cached | Output | Total | Calls | Calls/work | Input/call | Total/work |',
  '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
];
for (const worker of workers) {
  lines.push(
    `| ${worker.worker} | ${worker.status} | ${worker.worksWritten} | ${millions(worker.usage.inputTokens)} | ${percent(worker.usage.cachedShare)} | ${thousands(worker.usage.outputTokens)} | ${millions(worker.usage.totalTokens)} | ${worker.completionCalls ?? 'n/a'} | ${worker.callsPerWork?.toFixed(2) ?? 'n/a'} | ${worker.inputTokensPerCall ? Math.round(worker.inputTokensPerCall).toLocaleString('en-US') : 'n/a'} | ${worker.tokensPerWork ? Math.round(worker.tokensPerWork.total).toLocaleString('en-US') : 'n/a'} |`,
  );
}
lines.push(
  '',
  '## Integrity',
  '',
  `- Unknown workers: ${unknownWorkers.length ? unknownWorkers.join(', ') : 'none'}`,
  `- Missing worker logs: ${missingWorkers.length ? missingWorkers.join(', ') : 'none'}`,
  `- Workers still running: ${report.integrity.runningChildren.length ? report.integrity.runningChildren.join(', ') : 'none'}`,
  '',
);
fs.writeFileSync(path.join(OUT_DIR, 'fleet-token-audit.md'), lines.join('\n'));

console.log(
  JSON.stringify(
    {
      output: [
        path.join(OUT_DIR, 'fleet-token-audit.json'),
        path.join(OUT_DIR, 'fleet-token-audit.md'),
      ],
      media: report.media,
      tokens: report.tokens,
      integrity: report.integrity,
      topWorkers: workers
        .slice(0, 5)
        .map((worker) => ({
          worker: worker.worker,
          works: worker.worksWritten,
          usage: worker.usage,
          completionCalls: worker.completionCalls,
        })),
    },
    null,
    2,
  ),
);
