/**
 * `node scripts/mal-scrape/mark-webtoons.ts [--apply]`
 *
 * Gives every row `isWebtoon` recognises the `webtoon` kind. The two AniList
 * seeds share rows and only one copy may carry tags, so a work is judged on the
 * metadata of both: the seeder upserts, and a copy left `manga` in the file
 * loaded last would undo the other. Ids do not change (ADR-0001).
 */

import { readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { isWebtoon } from './scrape.ts';

type SeedRow = {
  id: string;
  kind: string;
  year: number | null;
  metadata: Record<string, unknown>;
};

type SeedFile = { catalog_media: SeedRow[]; [key: string]: unknown };

/** Ids the rule recognises, over every copy of each row. */
export function webtoonIds(files: SeedFile[]): Set<string> {
  const works = new Map<string, SeedRow>();
  for (const file of files) {
    for (const row of file.catalog_media) {
      const known = works.get(row.id);
      works.set(
        row.id,
        known
          ? {
              ...known,
              year: known.year ?? row.year,
              metadata: { ...known.metadata, ...row.metadata },
            }
          : row,
      );
    }
  }
  return new Set([...works.values()].filter(isWebtoon).map((row) => row.id));
}

export function markWebtoons(
  file: SeedFile,
  ids: ReadonlySet<string>,
): { file: SeedFile; changed: number } {
  let changed = 0;
  const rows = file.catalog_media.map((row) => {
    if (row.kind === 'webtoon' || !ids.has(row.id)) return row;
    changed++;
    return { ...row, kind: 'webtoon' };
  });
  return { file: changed ? { ...file, catalog_media: rows } : file, changed };
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const paths = ['top-anime-anilist.json', 'top-manga-anilist.json'].map((name) =>
    resolve('apps/catalog/seed', name),
  );
  const files: SeedFile[] = [];
  for (const path of paths) files.push(JSON.parse(await readFile(path, 'utf8')) as SeedFile);

  const ids = webtoonIds(files);
  console.log(`${ids.size} webtoons`);
  for (const [index, path] of paths.entries()) {
    const { file, changed } = markWebtoons(files[index]!, ids);
    console.log(`${path.split('/').pop()}: ${changed} rows to change`);
    if (!apply || !changed) continue;
    await writeFile(`${path}.tmp`, `${JSON.stringify(file, null, 2)}\n`, 'utf8');
    await rename(`${path}.tmp`, path);
  }
  if (!apply) console.log('\nDry run — re-run with --apply to write the seeds.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
