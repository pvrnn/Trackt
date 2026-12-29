import { expect, it } from 'vitest';
import { toggleMediaKind } from '../src/profile.js';

it('toggles media types independently in catalog order', () => {
  const selected = toggleMediaKind(['manga', 'game'], 'movie');
  expect(selected).toEqual(['movie', 'manga', 'game']);
  expect(toggleMediaKind(selected, 'manga')).toEqual(['movie', 'game']);
  expect(toggleMediaKind(['anime'], 'anime')).toEqual([]);
});
