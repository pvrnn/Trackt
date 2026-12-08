import type { NewsSourceInput } from '@trackt/shared';
import { createCatalogAdmin } from './catalog-admin-client.js';
import { loadNewsroomEnv } from './env.js';
import { STEAM_NEWS_URL } from './sources/steam.js';

/**
 * `pnpm --filter @trackt/newsroom sources:seed` — registers the starting set of
 * sources. Registration is idempotent on the feed URL, so this can be re-run.
 * Chosen for needing no key and not barring AI crawlers in robots.txt.
 */
const STARTING_SOURCES: (Pick<NewsSourceInput, 'name' | 'feedUrl' | 'kinds'> & {
  homepageUrl: string;
})[] = [
  {
    name: 'Crunchyroll News',
    feedUrl: 'https://cr-news-api-service.prd.crunchyrollsvc.com/v1/en-US/rss',
    homepageUrl: 'https://www.crunchyroll.com/news',
    kinds: ['anime', 'manga'],
  },
  {
    name: 'Steam',
    feedUrl: STEAM_NEWS_URL,
    homepageUrl: 'https://store.steampowered.com/news/',
    kinds: ['game'],
  },
  {
    name: '/Film',
    feedUrl: 'https://www.slashfilm.com/category/movie-news/feed/',
    homepageUrl: 'https://www.slashfilm.com',
    kinds: ['movie'],
  },
  {
    name: 'TVLine',
    feedUrl: 'https://tvline.com/category/news/feed/',
    homepageUrl: 'https://tvline.com',
    kinds: ['series'],
  },
];

const env = loadNewsroomEnv();
const admin = createCatalogAdmin({ baseUrl: env.catalogUrl, token: env.catalogAdminToken });
for (const source of STARTING_SOURCES) {
  const registered = await admin.registerSource(source);
  console.log(`${registered.enabled ? '✓' : '·'} ${registered.name} → ${registered.feedUrl}`);
}
