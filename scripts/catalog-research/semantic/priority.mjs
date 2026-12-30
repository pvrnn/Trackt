import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DEFAULT_WORK_DIR, KIND_ORDER, readJson } from './common.mjs';

// Top-N% priority view over the existing batches, by seed priority/order.
// Usage: node priority.mjs status [--json]
//        node priority.mjs next <batch> [count]
//        node priority.mjs progress <batch>
// PRIORITY_PERCENT overrides the default 100% cutoff.

const root = DEFAULT_WORK_DIR;
const manifest = await readJson(resolve(root, 'manifest.json'));
const percentile = Number(process.env.PRIORITY_PERCENT ?? 100);

const byKind = Object.fromEntries(KIND_ORDER.map((kind) => [kind, []]));
for (const batch of manifest.batches) byKind[batch.kind].push(batch);
for (const kind of KIND_ORDER) byKind[kind].sort((a, b) => a.start - b.start);

const cutoffs = Object.fromEntries(
  KIND_ORDER.map((kind) => {
    const total = byKind[kind].reduce((sum, batch) => sum + batch.count, 0);
    return [kind, Math.ceil((total * percentile) / 100)];
  }),
);

async function readWorks(batch) {
  const text = await readFile(resolve(root, batch.worksPath), 'utf8');
  return text
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
}

async function doneIds(batch) {
  const set = new Set();
  try {
    const text = await readFile(resolve(root, batch.resultPath), 'utf8');
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        set.add(JSON.parse(line).id);
      } catch {}
    }
  } catch {}
  return set;
}

async function priorityWorks(batch) {
  const works = await readWorks(batch);
  const limit = cutoffs[batch.kind] - batch.start;
  return works.slice(0, Math.max(0, Math.min(works.length, limit)));
}

const mode = process.argv[2] ?? 'status';
if (mode === 'next' || mode === 'progress') {
  const batchName = process.argv[3];
  const count = mode === 'next' ? Math.max(1, Number(process.argv[4] ?? 10)) : 0;
  const batch = manifest.batches.find((item) => item.name === batchName);
  if (!batch) {
    console.error(`unknown batch ${batchName}`);
    process.exit(1);
  }
  const works = await priorityWorks(batch);
  const done = await doneIds(batch);
  const remaining = works.filter((work) => !done.has(work.id));
  const next = remaining.slice(0, count);
  for (const work of next) process.stdout.write(`${JSON.stringify(work)}\n`);
  const summary = `BATCH ${batchName} allowed=${works.length} done=${works.length - remaining.length} remaining=${remaining.length} next=${remaining[0]?.id ?? 'DONE'} title=${remaining[0]?.title ?? ''}`;
  if (mode === 'progress') console.log(summary);
  else process.stderr.write(`${summary} returned=${next.length}\n`);
} else {
  const rows = [];
  for (const kind of KIND_ORDER) {
    for (const batch of byKind[kind]) {
      const works = await priorityWorks(batch);
      if (works.length === 0) continue;
      const done = await doneIds(batch);
      const remaining = works.filter((work) => !done.has(work.id));
      rows.push({
        name: batch.name,
        kind,
        allowed: works.length,
        done: works.length - remaining.length,
        remaining: remaining.length,
        nextId: remaining[0]?.id ?? null,
        nextTitle: remaining[0]?.title ?? null,
      });
    }
  }
  const summary = {
    totalWorks: manifest.uniqueWorks,
    priorityTarget: KIND_ORDER.reduce((sum, kind) => sum + cutoffs[kind], 0),
    byKind: Object.fromEntries(
      KIND_ORDER.map((kind) => {
        const sel = rows.filter((row) => row.kind === kind);
        return [
          kind,
          {
            total: byKind[kind].reduce((sum, batch) => sum + batch.count, 0),
            target: cutoffs[kind],
            done: sel.reduce((sum, row) => sum + row.done, 0),
            remaining: sel.reduce((sum, row) => sum + row.remaining, 0),
            batchesRemaining: sel.filter((row) => row.remaining > 0).length,
          },
        ];
      }),
    ),
  };
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ summary, rows }, null, 2));
  } else {
    console.log(JSON.stringify(summary, null, 2));
    console.log('---PRIORITY_BATCHES---');
    for (const row of rows) {
      if (row.remaining === 0) continue;
      console.log(
        `${row.name}\tdone=${row.done}/${row.allowed}\tremaining=${row.remaining}\tnext=${row.nextId}\t${row.nextTitle ?? ''}`,
      );
    }
  }
}
