import { parseHTML } from 'linkedom';

const BLOCK_TAGS = /<\/?(p|div|br|li|ul|ol|h[1-6]|blockquote|tr|section|article|figure)[^>]*>/gi;

/** Plain text from an HTML fragment: block boundaries become line breaks, scripts and styles go. */
export function htmlToText(html: string): string {
  const { document } = parseHTML(
    `<!doctype html><html><body>${html.replace(BLOCK_TAGS, '\n$&')}</body></html>`,
  );
  for (const node of document.querySelectorAll('script, style, noscript, iframe')) node.remove();
  return normalizeText(document.body?.textContent ?? '');
}

/** Plain text from Steam's BBCode-flavoured announcement markup. */
export function bbcodeToText(source: string): string {
  return normalizeText(
    source
      .replace(/\[img\][\s\S]*?\[\/img\]/gi, '')
      .replace(/\[previewyoutube=[^\]]*\][\s\S]*?\[\/previewyoutube\]/gi, '')
      .replace(/\{STEAM_CLAN_IMAGE\}\S*/g, '')
      .replace(/\[\*\]/g, '\n• ')
      .replace(/\[\/?(h\d|p|list|olist|quote|table|tr|td|th)\]/gi, '\n')
      .replace(/\[[^\]]{1,80}\]/g, ''),
  );
}

export function normalizeText(text: string): string {
  return text
    .replace(/ /g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Cut at a word boundary under `max` characters. */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${space > max * 0.8 ? cut.slice(0, space) : cut}…`;
}

/** Lowercase, unaccented, punctuation-free — the form titles are compared in. */
export function foldTitle(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
