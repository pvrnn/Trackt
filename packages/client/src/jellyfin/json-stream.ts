/**
 * The elements of a top-level JSON array, one at a time, from a byte stream.
 * A backup's `BaseItems.json` is one array of every item in the library with its
 * metadata blob, hundreds of megabytes on a large server: `JSON.parse` on the
 * whole of it would not survive a browser tab. Only objects and arrays are
 * yielded, which is all a table dump holds.
 */
export async function* jsonArrayItems(stream: ReadableStream<Uint8Array>): AsyncGenerator<unknown> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let depth = 0;
  let inString = false;
  let escaped = false;
  let pending = '';
  let started = false;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      const chunk = done ? decoder.decode() : decoder.decode(value, { stream: true });
      let start = started ? 0 : -1;
      const items: unknown[] = [];

      for (let index = 0; index < chunk.length; index++) {
        const char = chunk.charCodeAt(index);
        if (inString) {
          if (escaped) escaped = false;
          else if (char === 0x5c) escaped = true;
          else if (char === 0x22) inString = false;
          continue;
        }
        if (char === 0x22) {
          inString = true;
        } else if (char === 0x7b || char === 0x5b) {
          depth++;
          if (depth === 2) {
            start = index;
            started = true;
          }
        } else if (char === 0x7d || char === 0x5d) {
          if (depth === 2) {
            items.push(JSON.parse(pending + chunk.slice(start, index + 1)));
            pending = '';
            started = false;
            start = -1;
          }
          depth--;
        }
      }

      if (started) pending += chunk.slice(Math.max(start, 0));
      for (const item of items) yield item;
      if (done) break;
    }
  } finally {
    reader.releaseLock();
  }

  if (started || depth !== 0) throw new SyntaxError('the JSON array ends part-way through');
}
