import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import type { RunContext } from '../context.js';
import { normalizeText, truncate } from '../text.js';
import type { Candidate } from './cluster.js';

/** Feed text at least this long is the article; shorter is a teaser, and the page is read. */
const FULL_TEXT_MIN = 500;
/** Less than this is not enough to write from. */
const USABLE_MIN = 200;
/** What one source may contribute to a writing prompt. */
export const EXTRACT_MAX = 6000;

/**
 * Step 3: the text a story is written from. This replaces a provider's browsing
 * tool: only URLs that came from a registered feed are fetched, `robots.txt` is
 * honoured, and the result is plain text, so the model never sees HTML.
 */
export async function extract(ctx: RunContext, candidate: Candidate): Promise<string | null> {
  const feedText = candidate.item.content ?? '';
  if (feedText.length >= FULL_TEXT_MIN) return truncate(feedText, EXTRACT_MAX);

  const url = candidate.item.url;
  let pageText = '';
  try {
    if (await ctx.web.allowed(url)) {
      const response = await ctx.web.get(url, { accept: 'text/html,application/xhtml+xml' });
      if (response.status === 200) pageText = readableText(response.text);
    } else {
      ctx.log.info({ url }, 'robots.txt disallows the page; using the feed text');
    }
  } catch (error) {
    ctx.log.warn({ url, err: String(error) }, 'page fetch failed; using the feed text');
  }

  const best = pageText.length > feedText.length ? pageText : feedText;
  return best.length >= USABLE_MIN ? truncate(best, EXTRACT_MAX) : null;
}

export function readableText(html: string): string {
  const { document } = parseHTML(html);
  const article = new Readability(
    document as unknown as ConstructorParameters<typeof Readability>[0],
  ).parse();
  return normalizeText(article?.textContent ?? '');
}
