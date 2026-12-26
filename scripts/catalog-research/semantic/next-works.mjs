import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DEFAULT_WORK_DIR } from './common.mjs';

// Usage: node next-works.mjs <batch> [count]
// Écrit sur stdout les `count` premières œuvres du lot pas encore dans results/<batch>.jsonl (JSONL).
// Un résumé part sur stderr.
const [batch, countArg] = process.argv.slice(2);
if (!batch) {
  console.error('usage: node next-works.mjs <batch> [count]');
  process.exit(1);
}
const count = Math.max(1, Number(countArg ?? 30));
const root = DEFAULT_WORK_DIR;

const worksText = await readFile(resolve(root, 'batches', `${batch}.works.jsonl`), 'utf8');
const works = worksText
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));

const done = new Set();
try {
  const resText = await readFile(resolve(root, 'results', `${batch}.jsonl`), 'utf8');
  for (const l of resText.split('\n')) {
    if (!l.trim()) continue;
    try {
      done.add(JSON.parse(l).id);
    } catch {}
  }
} catch {}

const remaining = works.filter((w) => !done.has(w.id));
const next = remaining.slice(0, count);
for (const w of next) process.stdout.write(`${JSON.stringify(w)}\n`);
process.stderr.write(
  `batch=${batch} total=${works.length} done=${done.size} remaining=${remaining.length} returned=${next.length}\n`,
);
