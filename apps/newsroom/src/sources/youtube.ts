import { parseHTML } from 'linkedom';
import { z } from 'zod';
import type { Web } from '../web.js';

export function youtubeEmbed(html: string) {
  const { document } = parseHTML(html);
  const scope = document.querySelector('article') ?? document.querySelector('main') ?? document;
  for (const frame of scope.querySelectorAll('iframe')) {
    const src = frame.getAttribute('src') || frame.getAttribute('data-src') || '';
    const match =
      /^(?:https:)?\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed\/([\w-]{11})(?:[?#]|$)/i.exec(
        src,
      );
    if (match) return match[1];
  }
}

const storySchema = z.object({
  story: z.object({
    slug: z.string(),
    content: z.object({
      body: z.array(z.object({ component: z.string(), youtube: z.unknown().optional() })),
    }),
  }),
});

// Crunchyroll's RSS and server-rendered page both omit videos. The reader loads these blocks separately.
export async function crunchyrollVideo(web: Web, page: URL) {
  const slug = page.pathname.slice('/news/'.length);
  const url =
    'https://cr-news-api-service.prd.crunchyrollsvc.com/v1/en-US/stories?slug=' +
    encodeURIComponent(slug);
  if (!(await web.allowed(url))) return;
  const response = await web.get(url, { accept: 'application/json' });
  if (response.status !== 200) return;
  const { story } = storySchema.parse(JSON.parse(response.text));
  if (story.slug !== slug) return;
  for (const block of story.content.body) {
    if (block.component !== 'youtubeembed' || typeof block.youtube !== 'string') continue;
    const id = youtubeEmbed(block.youtube);
    if (id) return id;
  }
}
