import { XMLParser } from 'fast-xml-parser';
import { htmlToText, normalizeText } from '../text.js';

export interface FeedEntry {
  guid: string;
  url: string;
  title: string;
  publishedAt: string | null;
  /** Plain text of the entry's body or summary, whichever is longer. */
  content: string;
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  isArray: (name) => name === 'item' || name === 'entry' || name === 'link',
});

/** RSS 2.0 and Atom entries, in feed order. Entries without a link or title are dropped. */
export function parseFeed(xml: string): FeedEntry[] {
  const doc = parser.parse(xml) as Record<string, unknown>;
  const rss = doc.rss as { channel?: { item?: unknown[] } } | undefined;
  const feed = doc.feed as { entry?: unknown[] } | undefined;
  const raw = rss?.channel?.item ?? feed?.entry ?? [];
  const entries: FeedEntry[] = [];
  for (const node of raw) {
    const entry = toEntry(node as Record<string, unknown>);
    if (entry) entries.push(entry);
  }
  return entries;
}

function toEntry(node: Record<string, unknown>): FeedEntry | null {
  const url = linkOf(node.link);
  const title = normalizeText(htmlToText(text(node.title)));
  if (!url || !title || !/^https?:\/\//.test(url)) return null;

  const bodies = [node['content:encoded'], node.content, node.description, node.summary]
    .map((value) => htmlToText(text(value)))
    .filter(Boolean);
  const content = bodies.sort((a, b) => b.length - a.length)[0] ?? '';

  return {
    guid: text(node.guid) || text(node.id) || url,
    url,
    title,
    publishedAt: dateOf(node.pubDate ?? node.published ?? node.updated ?? node['dc:date']),
    content,
  };
}

function text(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (Array.isArray(value)) return text(value[0]);
  if (typeof value === 'object') return text((value as Record<string, unknown>)['#text']);
  return '';
}

/** RSS has `<link>url</link>`; Atom has `<link href rel>`, where `alternate` (or no rel) is the page. */
function linkOf(value: unknown): string {
  const links = Array.isArray(value) ? value : value === undefined ? [] : [value];
  for (const link of links) {
    if (typeof link === 'string') return link.trim();
    if (link && typeof link === 'object') {
      const attrs = link as Record<string, unknown>;
      const rel = attrs['@_rel'];
      if (typeof attrs['@_href'] === 'string' && (rel === undefined || rel === 'alternate')) {
        return attrs['@_href'].trim();
      }
      if (typeof attrs['#text'] === 'string') return attrs['#text'].trim();
    }
  }
  return '';
}

function dateOf(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
