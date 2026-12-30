import { chmod, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assignSeasonNumbers } from '../../mal-scrape/from-anilist.ts';
import {
  DEFAULT_WORK_DIR,
  argValue,
  readCopyResolutions,
  readJson,
  same,
  serializeSeed,
  sha256,
  targetMetadata,
  writeJson,
} from './common.mjs';

const names = ['top-anime-anilist.json', 'top-manga-anilist.json'];

export function reconcileAniListCopies(files) {
  const rows = new Map();
  for (const file of files) {
    const seen = new Set();
    for (const row of file.catalog_media) {
      if (seen.has(row.id)) throw new Error(`Duplicate UUID in one seed: ${row.id}`);
      seen.add(row.id);
      if (!rows.has(row.id)) rows.set(row.id, []);
      rows.get(row.id).push(row);
    }
  }

  const shared = new Map();
  const catalog_media = [];
  for (const [id, copies] of rows) {
    const [a, b] = copies;
    if (b) {
      if (
        !a.externalIds?.anilist ||
        a.externalIds.anilist !== b.externalIds?.anilist ||
        a.kind !== b.kind ||
        !['anime', 'manga', 'webtoon'].includes(a.kind)
      )
        continue;
      shared.set(id, copies);
    }
    catalog_media.push({ id, kind: a.kind });
  }
  // Compute ordinal positions on a scratch graph. A one-file adaptation stub lacks its prequels.
  assignSeasonNumbers({
    catalog_media,
    catalog_media_relation: files.flatMap((file) => file.catalog_media_relation ?? []),
  });
  const changes = {};
  for (const { id, seasonNumber } of catalog_media) {
    if (!shared.has(id)) continue;
    const copies = shared.get(id);
    const [a, b] = copies;
    const seasons = copies.map((row) => row.seasonNumber ?? null);
    const fixSeason = seasons[0] !== seasons[1];
    if (fixSeason && (a.kind !== 'anime' || seasonNumber < 2 || !seasons.includes(seasonNumber)))
      continue;
    const [left, right] = copies.map((row) => targetMetadata(row.metadata));
    const fixTags = !same(left.tags, right.tags);
    if (fixTags) {
      const tags = left.tags ?? right.tags;
      if (!Array.isArray(tags) || (left.tags != null && right.tags != null)) continue;
      left.tags = right.tags = tags;
    }
    if (!same(left, right) || (!fixSeason && !fixTags)) continue;
    const change = { kind: a.kind, anilist: a.externalIds.anilist };
    if (fixSeason) {
      change.previousSeasons = seasons;
      change.seasonNumber = seasonNumber;
      for (const row of copies) row.seasonNumber = seasonNumber;
    }
    if (fixTags) {
      const target = a.metadata?.tags == null ? a : b;
      change.tagsAddedTo = names[copies.indexOf(target)];
      target.metadata ??= {};
      target.metadata.tags = [...left.tags];
    }
    changes[id] = change;
  }
  return changes;
}

export async function reconcileCopies({ workDir = DEFAULT_WORK_DIR, apply = false } = {}) {
  const manifest = await readJson(resolve(workDir, 'manifest.json'));
  const journal = resolve(workDir, 'copy-resolutions.json');
  const states = await Promise.all(
    names.map(async (name) => {
      const path = resolve(manifest.seedDir, name);
      const text = await readFile(path, 'utf8');
      const data = JSON.parse(text);
      if (serializeSeed(text, data) !== text)
        throw new Error(`Unexpected seed formatting: ${name}`);
      return { name, path, text, data, hash: sha256(text) };
    }),
  );
  const previous = await readCopyResolutions(workDir, manifest);
  if (previous) {
    if (states.every((s) => previous.afterHashes[s.name] === s.hash))
      return { alreadyApplied: true };
    throw new Error('Seeds changed after copy reconciliation');
  }
  for (const state of states) {
    if (state.hash !== manifest.seedHashes[state.name])
      throw new Error(`Changed seed: ${state.name}`);
  }
  const changes = reconcileAniListCopies(states.map((s) => s.data));
  const pending = new Set(Object.keys(changes));
  const metadata = new Map(
    states.flatMap((s) =>
      s.data.catalog_media
        .filter((r) => pending.has(r.id))
        .map((r) => [r.id, targetMetadata(r.metadata)]),
    ),
  );
  for (const batch of manifest.batches) {
    if (!['anime', 'manga', 'webtoon'].includes(batch.kind)) continue;
    const lines = await readFile(resolve(workDir, batch.worksPath), 'utf8');
    for (const line of lines.trim().split('\n')) {
      const work = JSON.parse(line);
      if (!pending.has(work.id)) continue;
      const change = changes[work.id];
      if (
        !work.copyConflictReasons?.length ||
        work.copies.length !== 2 ||
        change.kind !== work.kind ||
        change.anilist !== work.externalIds.anilist ||
        !same(work.metadata, metadata.get(work.id))
      )
        throw new Error(`Unexpected batch baseline: ${work.id}`);
      pending.delete(work.id);
    }
  }
  if (pending.size) throw new Error('Unmatched AniList copies');
  const summary = {
    apply,
    resolved: Object.keys(changes).length,
    seasons: Object.values(changes).filter((x) => x.previousSeasons).length,
    tags: Object.values(changes).filter((x) => x.tagsAddedTo).length,
  };
  if (!apply || !summary.resolved) return summary;
  const backupDir = resolve(
    workDir,
    'backups',
    `copies-${new Date().toISOString().replaceAll(':', '-')}`,
  );
  await mkdir(backupDir, { recursive: true });
  for (const state of states) {
    await writeFile(resolve(backupDir, state.name), state.text, { flag: 'wx' });
    state.output = serializeSeed(state.text, state.data);
    state.temp = `${state.path}.reconcile-${process.pid}.tmp`;
    await writeFile(state.temp, state.output, { flag: 'wx' });
    await chmod(state.temp, (await stat(state.path)).mode);
  }
  const report = {
    ...summary,
    backupDir,
    changes,
    beforeHashes: Object.fromEntries(states.map((s) => [s.name, s.hash])),
    afterHashes: Object.fromEntries(states.map((s) => [s.name, sha256(s.output)])),
  };
  await writeJson(resolve(backupDir, 'plan.json'), report);
  for (const state of states) {
    if (sha256(await readFile(state.path)) !== state.hash)
      throw new Error(`Seed changed during reconciliation: ${state.name}`);
  }
  const written = [];
  try {
    for (const state of states) {
      await rename(state.temp, state.path);
      written.push(state);
    }
    await writeFile(journal, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  } catch (error) {
    for (const state of written) await writeFile(state.path, state.text);
    throw error;
  }
  return { ...summary, backupDir };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const argv = process.argv.slice(2);
  console.log(
    await reconcileCopies({
      workDir: resolve(argValue(argv, '--work-dir', DEFAULT_WORK_DIR)),
      apply: argv.includes('--apply'),
    }),
  );
}
