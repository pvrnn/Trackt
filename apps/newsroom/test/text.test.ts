import { describe, expect, it } from 'vitest';
import { bbcodeToText, foldTitle, htmlToText, truncate } from '../src/text.js';

describe('htmlToText', () => {
  it('keeps paragraph breaks, decodes entities and drops scripts', () => {
    expect(
      htmlToText(
        '<p>Season&nbsp;3 &#8211; confirmed.</p><script>alert(1)</script><p>More &amp; more</p>',
      ),
    ).toBe('Season 3 – confirmed.\n\nMore & more');
  });
});

describe('bbcodeToText', () => {
  it('drops images and markup but keeps the words and list items', () => {
    expect(
      bbcodeToText(
        '[h2]Patch 1.2[/h2][img]{STEAM_CLAN_IMAGE}/x.png[/img][list][*]New boss[*]Bug fixes[/list][b]Enjoy[/b]',
      ),
    ).toBe('Patch 1.2\n\n• New boss\n• Bug fixes\nEnjoy');
  });
});

describe('truncate', () => {
  it('cuts at a word boundary and marks the cut', () => {
    expect(truncate('one two three four five', 14)).toBe('one two three…');
    expect(truncate('short', 14)).toBe('short');
  });
});

describe('foldTitle', () => {
  it('ignores case, accents and punctuation', () => {
    expect(foldTitle('Pokémon: Legends — Z-A')).toBe(foldTitle('pokemon legends z a'));
    expect(foldTitle('Law & Order')).toBe('law and order');
  });
});
