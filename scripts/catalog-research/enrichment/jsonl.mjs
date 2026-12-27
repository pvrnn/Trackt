import { createReadStream } from 'node:fs';
import { appendFile, mkdir, open, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';

export async function writeJsonl(path, entries) {
  await mkdir(dirname(path), { recursive: true });
  const handle = await open(path, 'w');
  try {
    let buffer = '';
    for await (const entry of entries) {
      buffer += `${JSON.stringify(entry)}\n`;
      if (buffer.length >= 1_000_000) {
        await handle.write(buffer);
        buffer = '';
      }
    }
    if (buffer) await handle.write(buffer);
  } finally {
    await handle.close();
  }
}

export async function appendJsonl(path, entry) {
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
}

export async function scanJsonl(path, onEntry, options = {}) {
  const input = createReadStream(path, { encoding: 'utf8' });
  const lines = createInterface({ input, crlfDelay: Infinity });
  const warnings = [];
  let previous = null;
  let lineNumber = 0;
  let previousNumber = 0;
  const consume = async (raw, number, isLast) => {
    if (!raw.trim()) return;
    try {
      await onEntry(JSON.parse(raw), number);
    } catch (error) {
      if (isLast && options.allowTornTail !== false && error instanceof SyntaxError) {
        warnings.push(`Ignored torn final line ${number}`);
        return;
      }
      throw new Error(`${path}:${number}: ${error instanceof Error ? error.message : error}`);
    }
  };
  for await (const line of lines) {
    lineNumber++;
    if (previous !== null) await consume(previous, previousNumber, false);
    previous = line;
    previousNumber = lineNumber;
  }
  if (previous !== null) await consume(previous, previousNumber, true);
  return { warnings, lines: lineNumber };
}

export async function readJsonl(path, options = {}) {
  const entries = [];
  const result = await scanJsonl(
    path,
    (entry) => {
      entries.push(entry);
    },
    options,
  );
  return { entries, warnings: result.warnings };
}

export async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}
