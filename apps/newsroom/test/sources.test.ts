import { describe, expect, it } from 'vitest';
import { parseFeed } from '../src/sources/rss.js';
import { isSteamSource, STEAM_NEWS_URL, steamAppIdOf, steamGuid } from '../src/sources/steam.js';

const RSS = `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>Example</title>
    <item>
      <title>Show &#8216;Neon Harbor&#8217; Renewed</title>
      <link>https://example.test/neon-harbor</link>
      <guid isPermaLink="false">example-1</guid>
      <pubDate>Mon, 07 Dec 2026 20:00:00 +0000</pubDate>
      <description><![CDATA[<p>Short teaser.</p>]]></description>
      <content:encoded><![CDATA[<p>The full story, with <b>much</b> more text.</p>]]></content:encoded>
    </item>
    <item>
      <title>No link here</title>
    </item>
  </channel>
</rss>`;

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <title>Ashfall Chronicle gets a film</title>
    <link rel="enclosure" href="https://example.test/poster.jpg"/>
    <link rel="alternate" href="https://example.test/ashfall"/>
    <id>tag:example.test,2026:ashfall</id>
    <updated>2026-12-07T10:00:00Z</updated>
    <summary>A theatrical film is coming.</summary>
  </entry>
</feed>`;

describe('parseFeed', () => {
  it('reads RSS entries, preferring the longer body', () => {
    expect(parseFeed(RSS)).toEqual([
      {
        guid: 'example-1',
        url: 'https://example.test/neon-harbor',
        title: 'Show ‘Neon Harbor’ Renewed',
        publishedAt: '2026-12-07T20:00:00.000Z',
        content: 'The full story, with much more text.',
      },
    ]);
  });

  it('reads Atom entries and takes the alternate link', () => {
    expect(parseFeed(ATOM)).toEqual([
      {
        guid: 'tag:example.test,2026:ashfall',
        url: 'https://example.test/ashfall',
        title: 'Ashfall Chronicle gets a film',
        publishedAt: '2026-12-07T10:00:00.000Z',
        content: 'A theatrical film is coming.',
      },
    ]);
  });
});

describe('Steam guids', () => {
  it('round-trips the app id and recognises the Steam source', () => {
    expect(steamAppIdOf(steamGuid(1245620, '5001'))).toBe(1245620);
    expect(steamAppIdOf('https://example.test/a')).toBeNull();
    expect(isSteamSource(STEAM_NEWS_URL)).toBe(true);
    expect(isSteamSource('https://example.test/feed.xml')).toBe(false);
  });
});
