import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createEntry, finalizeEntry } from './entry.mjs';
import { readJsonl, writeJsonl } from './jsonl.mjs';
import { validateEntry } from './schema.mjs';

export async function loadResults(batch, path, vocabulary, options = {}) {
  const works = new Map(batch.works.map((work) => [work.id, work]));
  const entries = new Map();
  const invalid = [];
  const warnings = [];
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { entries, invalid, warnings };
    throw error;
  }
  const parsed = await readJsonl(path, { allowTornTail: true }).catch((error) => {
    invalid.push({ file: path, errors: [error.message] });
    return { entries: [], warnings: [] };
  });
  warnings.push(...parsed.warnings);
  for (const entry of parsed.entries) {
    const work = works.get(entry?.id);
    if (!work) {
      invalid.push({ id: entry?.id, errors: ['Work is not in this batch'] });
      continue;
    }
    const errors = options.validate === false ? [] : validateEntry(entry, work, vocabulary);
    if (errors.length) {
      invalid.push({ id: entry.id, errors });
      continue;
    }
    if (entries.has(entry.id) && JSON.stringify(entries.get(entry.id)) !== JSON.stringify(entry)) {
      warnings.push(
        `Duplicate result for ${entry.id}; keeping the last ${options.validate === false ? '' : 'valid '}entry`,
      );
    }
    entries.set(entry.id, entry);
  }
  return { entries, invalid, warnings, text };
}

export function isTerminal(entry, options = {}) {
  const maxAttempts = options.maxAttempts ?? 2;
  if (['enriched', 'already_complete'].includes(entry.status)) return true;
  if (entry.status === 'partial') return !options.retryPartial;
  if (entry.status === 'unverified') return !options.retryUnverified;
  if (entry.status === 'error') return (entry.attempts ?? 1) >= maxAttempts;
  return false;
}

export function isValidationErrorMessage(message) {
  return /^Invalid (TMDB|AniList|IGDB) entry\b/.test(String(message));
}

export function isValidationErrorEntry(entry) {
  return entry?.status === 'error' && (entry.errors ?? []).some(isValidationErrorMessage);
}

export function nextAttempt(previous, status, options = {}) {
  const preserve =
    options.reprocessAll &&
    previous &&
    ['enriched', 'already_complete', 'validation-error'].includes(status);
  return (previous?.attempts ?? 0) + (preserve ? 0 : 1);
}

export function pendingWorks(batch, entries, options = {}) {
  return batch.works.filter((work) => {
    const entry = entries.get(work.id);
    if (!entry) return true;
    if (options.reprocessAll && isValidationErrorEntry(entry)) return true;
    if (options.reprocessAll && !['error', 'unverified'].includes(entry.status)) return true;
    return !isTerminal(entry, options);
  });
}

export async function writeResults(path, batch, entries) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  const ordered = batch.works.flatMap((work) => {
    const entry = entries.get(work.id);
    return entry ? [entry] : [];
  });
  await writeJsonl(temporary, ordered);
  await rename(temporary, path);
}

export function makeErrorEntry(work, error, previous, options = {}) {
  const entry = createEntry(work);
  const message = error instanceof Error ? error.message : String(error);
  entry.errors.push(message);
  const status = isValidationErrorMessage(message) ? 'validation-error' : 'error';
  entry.attempts = nextAttempt(previous, status, options);
  return finalizeEntry(entry, work);
}

export async function withBatchLock(path, owner, worker) {
  await mkdir(dirname(path), { recursive: true });
  const lock = `${path}.lock`;
  let handle;
  try {
    handle = await openExclusive(lock, JSON.stringify({ pid: process.pid, ...owner }));
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    let current;
    try {
      current = JSON.parse(await readFile(lock, 'utf8'));
    } catch {}
    let alive = false;
    try {
      process.kill(current?.pid ?? -1, 0);
      alive = true;
    } catch {}
    if (alive) return { acquired: false, owner: current };
    await rm(lock, { force: true });
    handle = await openExclusive(lock, JSON.stringify({ pid: process.pid, ...owner }));
  }
  try {
    return { acquired: true, value: await worker() };
  } finally {
    await handle.close();
    await rm(lock, { force: true });
  }
}

async function openExclusive(path, contents) {
  const { open } = await import('node:fs/promises');
  return open(path, 'wx', 0o600).then(async (handle) => {
    await handle.write(contents);
    return handle;
  });
}

export function resultPathFor(workDir, batch) {
  return resolve(workDir, 'results', `${batch.name}.jsonl`);
}
