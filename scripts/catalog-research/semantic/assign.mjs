import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DEFAULT_WORK_DIR, KIND_ORDER, readJson } from './common.mjs';

// Usage: node assign.mjs [--work-dir <dir>] [--limit <n>]
// Liste les lots incomplets avec leur progression et le prochain UUID restant,
// triés par kind puis numéro, pour permettre à l'orchestrateur d'assigner des sessions.
const argv = process.argv.slice(2);
const argValue = (flag, fallback) => {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : fallback;
};
const root = resolve(argValue('--work-dir', DEFAULT_WORK_DIR));
const limit = Number(argValue('--limit', '400'));

const manifest = await readJson(resolve(root, 'manifest.json'));
const rows = [];
for (const batch of manifest.batches) {
  const worksText = await readFile(resolve(root, batch.worksPath), 'utf8');
  const works = worksText
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
  const done = new Set();
  let resultLines = 0;
  try {
    const resText = await readFile(resolve(root, batch.resultPath), 'utf8');
    for (const l of resText.split('\n')) {
      if (!l.trim()) continue;
      resultLines++;
      try {
        done.add(JSON.parse(l).id);
      } catch {}
    }
  } catch {}
  const remainingWorks = works.filter((w) => !done.has(w.id));
  rows.push({
    name: batch.name,
    kind: batch.kind,
    total: works.length,
    done: done.size,
    resultLines,
    remaining: remainingWorks.length,
    complete: remainingWorks.length === 0,
    nextId: remainingWorks[0]?.id ?? null,
    nextTitle: remainingWorks[0]?.title ?? null,
  });
}

const order = Object.fromEntries(KIND_ORDER.map((k, i) => [k, i]));
rows.sort((a, b) => order[a.kind] - order[b.kind] || a.name.localeCompare(b.name));

const incomplete = rows.filter((r) => !r.complete);
const summary = {
  uniqueWorks: manifest.uniqueWorks,
  totalBatches: rows.length,
  completeBatches: rows.filter((r) => r.complete).length,
  processedWorks: rows.reduce((s, r) => s + r.done, 0),
  remainingWorks: rows.reduce((s, r) => s + r.remaining, 0),
  byKind: Object.fromEntries(
    KIND_ORDER.map((kind) => {
      const sel = rows.filter((r) => r.kind === kind);
      return [
        kind,
        {
          batches: sel.length,
          complete: sel.filter((r) => r.complete).length,
          total: sel.reduce((s, r) => s + r.total, 0),
          done: sel.reduce((s, r) => s + r.done, 0),
          remaining: sel.reduce((s, r) => s + r.remaining, 0),
        },
      ];
    }),
  ),
};
console.log(JSON.stringify(summary, null, 2));
console.log('---INCOMPLETE_BATCHES---');
for (const r of incomplete.slice(0, limit)) {
  console.log(
    `${r.name}\tdone=${r.done}/${r.total}\tremaining=${r.remaining}\tnext=${r.nextId}\t${r.nextTitle ?? ''}`,
  );
}
