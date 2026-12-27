import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DEFAULT_WORK_DIR, KIND_ORDER, argValue, readJson } from './common.mjs';

export async function semanticStatus(workDir = DEFAULT_WORK_DIR) {
  const root = resolve(workDir);
  const manifest = await readJson(resolve(root, 'manifest.json'));
  const batches = [];
  for (const batch of manifest.batches) {
    let count = 0;
    let lastId = null;
    try {
      const text = await readFile(resolve(root, batch.resultPath), 'utf8');
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        count++;
        try {
          lastId = JSON.parse(line).id ?? lastId;
        } catch {
          lastId = null;
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    batches.push({
      name: batch.name,
      kind: batch.kind,
      total: batch.count,
      processed: count,
      remaining: batch.count - count,
      complete: count === batch.count,
      lastId,
    });
  }
  const byKind = Object.fromEntries(
    KIND_ORDER.map((kind) => {
      const selected = batches.filter((batch) => batch.kind === kind);
      return [
        kind,
        {
          total: selected.reduce((sum, batch) => sum + batch.total, 0),
          processed: selected.reduce((sum, batch) => sum + batch.processed, 0),
          batches: selected.length,
          completeBatches: selected.filter((batch) => batch.complete).length,
        },
      ];
    }),
  );
  return {
    uniqueWorks: manifest.uniqueWorks,
    processedWorks: batches.reduce((sum, batch) => sum + batch.processed, 0),
    byKind,
    activeOrPartial: batches.filter((batch) => batch.processed > 0 && !batch.complete),
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const status = await semanticStatus(argValue(argv, '--work-dir', DEFAULT_WORK_DIR));
  console.log(JSON.stringify(status, null, 2));
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
