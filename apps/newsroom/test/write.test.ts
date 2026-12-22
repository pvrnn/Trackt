import { describe, expect, it } from 'vitest';
import { sourceExcerpts } from '../src/pipeline/write.js';

describe('sourceExcerpts', () => {
  it('uses the spare budget from short notices and keeps attribution order', () => {
    const texts = ['a'.repeat(9000), 'b'.repeat(200), 'c'.repeat(9000)];
    expect(sourceExcerpts(texts)).toEqual([
      'a'.repeat(5899) + '…',
      texts[1],
      'c'.repeat(5899) + '…',
    ]);
    expect(sourceExcerpts(texts.slice(0, 2))).toEqual(texts.slice(0, 2));
  });
});
