import { z } from 'zod';
import { bbcodeToText } from '../text.js';
import type { Web } from '../web.js';

/** A source whose feed URL is this endpoint is read as Steam news for each watched game. */
export const STEAM_NEWS_URL = 'https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/';

export function isSteamSource(feedUrl: string): boolean {
  return new URL(feedUrl).host === new URL(STEAM_NEWS_URL).host;
}

export function steamGuid(appId: number, gid: string): string {
  return `steam:${appId}:${gid}`;
}

/** The app id a Steam ledger entry belongs to, or null for any other guid. */
export function steamAppIdOf(guid: string): number | null {
  const match = /^steam:(\d+):/.exec(guid);
  return match ? Number(match[1]) : null;
}

const SteamNewsResponseSchema = z.object({
  appnews: z.object({
    newsitems: z.array(
      z.object({
        gid: z.string(),
        title: z.string(),
        url: z.string(),
        contents: z.string().default(''),
        feedname: z.string().default(''),
        date: z.number(),
      }),
    ),
  }),
});

export interface SteamNewsItem {
  gid: string;
  title: string;
  url: string;
  content: string;
  publishedAt: string;
}

/**
 * The developer's own announcements for one game. Without
 * `feeds=steam_community_announcements` the endpoint mixes in third-party press
 * reposts, most of them not in English.
 */
export async function fetchSteamNews(web: Web, appId: number, count = 5): Promise<SteamNewsItem[]> {
  const query = new URLSearchParams({
    appid: String(appId),
    count: String(count),
    maxlength: '0',
    feeds: 'steam_community_announcements',
    format: 'json',
  });
  const response = await web.get(`${STEAM_NEWS_URL}?${query}`);
  if (response.status !== 200) {
    throw new Error(`Steam news for ${appId} → ${response.status}`);
  }
  const parsed = SteamNewsResponseSchema.parse(JSON.parse(response.text));
  return parsed.appnews.newsitems.map((item) => ({
    gid: item.gid,
    title: item.title.trim(),
    url: item.url,
    content: bbcodeToText(item.contents),
    publishedAt: new Date(item.date * 1000).toISOString(),
  }));
}
