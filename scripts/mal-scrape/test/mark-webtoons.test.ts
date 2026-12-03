import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { markWebtoons, webtoonIds } from '../mark-webtoons.ts';
import { isWebtoon } from '../scrape.ts';

const row = (over: { id?: string; kind?: string; year?: number | null; metadata?: object }) => ({
  id: 'a',
  kind: 'manga',
  year: 2018,
  ...over,
  metadata: { ...over.metadata } as Record<string, unknown>,
});

describe('isWebtoon', () => {
  it('takes a web novel source outside Japan, whatever the year', () => {
    const solo = { source: 'web novel', country: 'KR' };
    assert.equal(isWebtoon(row({ metadata: solo })), true);
    assert.equal(isWebtoon(row({ metadata: solo, year: null })), true);
    assert.equal(isWebtoon(row({ metadata: { source: 'web novel', country: 'CN' } })), true);
  });

  it('leaves a Japanese manga adapted from a web novel alone', () => {
    // Shangri-La Frontier.
    assert.equal(isWebtoon(row({ metadata: { source: 'web novel', country: 'JP' } })), false);
    assert.equal(isWebtoon(row({ metadata: { source: 'web novel' } })), false);
  });

  it('takes the Long Strip tag from any country', () => {
    // ReLIFE.
    assert.equal(isWebtoon(row({ metadata: { country: 'JP', tags: ['Long Strip'] } })), true);
  });

  it('takes Korean works from the webtoon era, not older print', () => {
    const original = { source: 'original', country: 'KR' };
    assert.equal(isWebtoon(row({ metadata: original, year: 2010 })), true);
    assert.equal(isWebtoon(row({ metadata: original, year: 2009 })), false);
  });

  it('never touches a screen work', () => {
    const metadata = { source: 'web novel', country: 'KR' };
    assert.equal(isWebtoon(row({ kind: 'anime', metadata })), false);
  });
});

describe('marking the seeds', () => {
  it('judges a work on both copies and changes both', () => {
    const anime = { catalog_media: [row({ metadata: { country: 'JP' } })] };
    const manga = {
      catalog_media: [row({ metadata: { tags: ['Long Strip'] } }), row({ id: 'b' })],
    };
    const ids = webtoonIds([anime, manga]);
    assert.deepEqual([...ids], ['a']);
    assert.equal(markWebtoons(anime, ids).file.catalog_media[0]!.kind, 'webtoon');
    const marked = markWebtoons(manga, ids);
    assert.deepEqual(
      marked.file.catalog_media.map((entry) => entry.kind),
      ['webtoon', 'manga'],
    );
    assert.equal(markWebtoons(marked.file, ids).changed, 0);
  });
});
