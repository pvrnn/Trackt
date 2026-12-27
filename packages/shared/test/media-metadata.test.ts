import { expect, it } from 'vitest';
import { normalizeGenres, normalizeMediaMetadata } from '../src/media-metadata.js';

it('folds genre aliases without assigning both genres from a composite category', () => {
  const genres = normalizeGenres([
    'Sci-Fi',
    'science fiction',
    'Sport',
    'Sports',
    'Action & Adventure',
    'Sci-Fi & Fantasy',
    'War & Politics',
  ]);
  expect(genres).toEqual([
    'science fiction',
    'sports',
    'action and adventure',
    'science fiction and fantasy',
    'war and politics',
  ]);
  expect(normalizeGenres(genres)).toEqual(genres);
});

it('preserves seasonal facts and separate roles and characters on repeated publication', () => {
  const credit = { role: 'Cast', name: 'A', character: 'One' };
  const metadata = normalizeMediaMetadata({
    pacing: 'Slow',
    showPacing: 'Fast',
    showTags: ['Magic', 'Dragons'],
    tags: ['Time Loop', 'Magic'],
    directors: ['A'],
    credits: [
      { ...credit, order: 1, provider: 'tmdb', providerId: 7 },
      credit,
      { ...credit, character: 'Two' },
      { role: 'Director', name: 'A', job: 'Director', department: 'Directing', character: '' },
    ],
  });
  expect(metadata).toEqual({
    pacing: 'Slow',
    tags: ['Time Loop', 'Magic', 'Dragons'],
    directors: ['A'],
    credits: [credit, { ...credit, character: 'Two' }, { role: 'Director', name: 'A' }],
  });
  expect(normalizeMediaMetadata(metadata)).toEqual(metadata);
});
