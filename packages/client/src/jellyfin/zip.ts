/**
 * Just enough of a zip reader for a Jellyfin backup: the central directory, and
 * one entry at a time as a stream. Reads go through `Blob.slice`, so a backup of
 * several gigabytes is never held in memory; inflating is the platform's own
 * `DecompressionStream`.
 */

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  localHeaderOffset: number;
}

export class ZipError extends Error {}

const EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX_COMMENT = 0xffff;

async function bytes(blob: Blob, start: number, end: number): Promise<DataView> {
  return new DataView(await blob.slice(start, end).arrayBuffer());
}

/** u64 as a JS number: exact below 2^53, which no backup reaches. */
function u64(view: DataView, offset: number): number {
  return view.getUint32(offset, true) + view.getUint32(offset + 4, true) * 2 ** 32;
}

async function centralDirectory(
  blob: Blob,
): Promise<{ offset: number; size: number; count: number }> {
  const tailStart = Math.max(0, blob.size - (22 + MAX_COMMENT + 20));
  const tail = await bytes(blob, tailStart, blob.size);
  let at = -1;
  for (let index = tail.byteLength - 22; index >= 0; index--) {
    if (tail.getUint32(index, true) === EOCD) {
      at = index;
      break;
    }
  }
  if (at < 0) throw new ZipError('not a zip archive');

  const count = tail.getUint16(at + 10, true);
  const size = tail.getUint32(at + 12, true);
  const offset = tail.getUint32(at + 16, true);
  if (count !== 0xffff && size !== 0xffffffff && offset !== 0xffffffff) {
    return { offset, size, count };
  }

  const locator = at - 20;
  if (locator < 0 || tail.getUint32(locator, true) !== ZIP64_LOCATOR) {
    throw new ZipError('a zip64 archive without its locator');
  }
  const recordAt = u64(tail, locator + 8);
  const record = await bytes(blob, recordAt, recordAt + 56);
  if (record.getUint32(0, true) !== ZIP64_EOCD) throw new ZipError('a broken zip64 record');
  return { count: u64(record, 32), size: u64(record, 40), offset: u64(record, 48) };
}

export async function readZipEntries(blob: Blob): Promise<Map<string, ZipEntry>> {
  const directory = await centralDirectory(blob);
  const view = await bytes(blob, directory.offset, directory.offset + directory.size);
  const decoder = new TextDecoder();
  const entries = new Map<string, ZipEntry>();
  let at = 0;
  for (let index = 0; index < directory.count; index++) {
    if (at + 46 > view.byteLength || view.getUint32(at, true) !== CENTRAL) {
      throw new ZipError('a broken central directory');
    }
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    let compressedSize = view.getUint32(at + 20, true);
    let size = view.getUint32(at + 24, true);
    let localHeaderOffset = view.getUint32(at + 42, true);
    const name = decoder
      .decode(new Uint8Array(view.buffer, view.byteOffset + at + 46, nameLength))
      .replaceAll('\\', '/');

    // Zip64 extra field: only the values the fixed header saturated, in this order.
    let extra = at + 46 + nameLength;
    const extraEnd = extra + extraLength;
    while (extra + 4 <= extraEnd) {
      const id = view.getUint16(extra, true);
      const length = view.getUint16(extra + 2, true);
      if (id === 0x0001) {
        let field = extra + 4;
        if (size === 0xffffffff) {
          size = u64(view, field);
          field += 8;
        }
        if (compressedSize === 0xffffffff) {
          compressedSize = u64(view, field);
          field += 8;
        }
        if (localHeaderOffset === 0xffffffff) localHeaderOffset = u64(view, field);
      }
      extra += 4 + length;
    }

    entries.set(name, {
      name,
      method: view.getUint16(at + 10, true),
      compressedSize,
      size,
      localHeaderOffset,
    });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** One entry's bytes, inflated; `onRead` counts the compressed bytes as they pass. */
export async function openZipEntry(
  blob: Blob,
  entry: ZipEntry,
  onRead?: (compressedBytes: number) => void,
): Promise<ReadableStream<Uint8Array>> {
  const header = await bytes(blob, entry.localHeaderOffset, entry.localHeaderOffset + 30);
  if (header.getUint32(0, true) !== LOCAL) throw new ZipError(`a broken entry: ${entry.name}`);
  const start =
    entry.localHeaderOffset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
  let raw = blob.slice(start, start + entry.compressedSize).stream() as ReadableStream<Uint8Array>;
  if (onRead) {
    raw = raw.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          onRead(chunk.byteLength);
          controller.enqueue(chunk);
        },
      }),
    );
  }
  if (entry.method === 0) return raw;
  if (entry.method === 8) {
    return raw.pipeThrough(
      new DecompressionStream('deflate-raw') as unknown as ReadableWritablePair<
        Uint8Array,
        Uint8Array
      >,
    );
  }
  throw new ZipError(`${entry.name} uses compression method ${entry.method}`);
}
