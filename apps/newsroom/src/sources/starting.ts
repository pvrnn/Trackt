import type { NewsSourceInput } from '@trackt/shared';
import type { CatalogAdmin } from '../catalog-admin-client.js';
import { STEAM_NEWS_URL } from './steam.js';

/** Chosen for needing no key and not barring AI crawlers in robots.txt. */
export const STARTING_SOURCES: (Pick<NewsSourceInput, 'name' | 'feedUrl' | 'kinds'> & {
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

/** Registering re-enables a known feed, so never call this over sources someone has curated. */
export async function registerStartingSources(admin: CatalogAdmin) {
  const registered = [];
  for (const source of STARTING_SOURCES) registered.push(await admin.registerSource(source));
  return registered;
}
