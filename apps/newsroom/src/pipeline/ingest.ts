import type { Span } from '@opentelemetry/api';
import { traced } from '../telemetry.js';
import { NEWS_ITEM_CONTENT_MAX, type NewsSource, type NewsSourceItemInput } from '@trackt/shared';
import type { RunContext } from '../context.js';
import { parseFeed } from '../sources/rss.js';
import { fetchSteamNews, isSteamSource, steamGuid } from '../sources/steam.js';
import { truncate } from '../text.js';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/**
 * Step 1: read every enabled source and file what is new in the ledger. No
 * model involved; the ledger's primary key does the dedup, so a source can be
 * read again without writing a story twice.
 */
export async function ingest(ctx: RunContext): Promise<number> {
  const sources = (await ctx.admin.listSources()).filter((source) => source.enabled);
  let created = 0;
  for (const source of sources) {
    try {
      created += await traced(
        ctx.runId,
        'newsroom.source',
        {
          'newsroom.source.id': source.id,
          'newsroom.source.name': source.name,
        },
        async (span) => {
          const items = isSteamSource(source.feedUrl)
            ? await readSteam(ctx, source, span)
            : await readFeed(ctx, source, span);
          if (items === null) return 0;
          const added = items.length > 0 ? await ctx.admin.addItems(items) : [];
          span.setAttributes({
            'newsroom.source.seen': items.length,
            'newsroom.source.new': added.length,
          });
          for (const item of added) {
            ctx.log.info(
              {
                source: source.name,
                title: item.title,
                url: item.url,
                publishedAt: item.publishedAt,
              },
              'entry ingested',
            );
          }
          ctx.log.info(
            { source: source.name, seen: items.length, new: added.length },
            'source read',
          );
          return added.length;
        },
      );
    } catch (error) {
      ctx.log.warn({ source: source.name, err: String(error) }, 'source failed; skipped this run');
    }
  }
  return created;
}

function isFresh(ctx: RunContext, publishedAt: string | null): boolean {
  if (!publishedAt) return true;
  return (
    ctx.now().getTime() - new Date(publishedAt).getTime() <= ctx.config.maxItemAgeDays * DAY_MS
  );
}

function toItem(
  source: NewsSource,
  entry: { guid: string; url: string; title: string; content: string; publishedAt: string | null },
): NewsSourceItemInput {
  return {
    sourceId: source.id,
    guid: entry.guid.slice(0, 500),
    url: entry.url,
    title: truncate(entry.title, 480),
    content: entry.content ? truncate(entry.content, NEWS_ITEM_CONTENT_MAX - 10) : null,
    publishedAt: entry.publishedAt,
  };
}

/** A conditional GET, so an unchanged feed costs one 304. Returns null when nothing changed. */
async function readFeed(
  ctx: RunContext,
  source: NewsSource,
  span: Span,
): Promise<NewsSourceItemInput[] | null> {
  const headers: Record<string, string> = {
    accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.5',
  };
  if (source.etag) headers['if-none-match'] = source.etag;
  if (source.lastModified) headers['if-modified-since'] = source.lastModified;

  const response = await ctx.web.get(source.feedUrl, headers);
  span.setAttribute('http.response.status_code', response.status);
  const polledAt = ctx.now().toISOString();
  if (response.status === 304) {
    await ctx.admin.updateSource(source.id, { lastPolledAt: polledAt });
    ctx.log.info({ source: source.name }, 'feed unchanged since the last poll');
    return null;
  }
  if (response.status !== 200) throw new Error(`feed answered ${response.status}`);

  const items = parseFeed(response.text)
    .filter((entry) => isFresh(ctx, entry.publishedAt))
    .map((entry) => toItem(source, entry));
  await ctx.admin.updateSource(source.id, {
    etag: response.headers.get('etag'),
    lastModified: response.headers.get('last-modified'),
    lastPolledAt: polledAt,
  });
  return items;
}

/**
 * Steam news for each watched game, at most once per `steamIntervalHours`.
 * The poll is only stamped when most games answered, so an outage is retried
 * on the next run rather than six hours later.
 */
async function readSteam(
  ctx: RunContext,
  source: NewsSource,
  span: Span,
): Promise<NewsSourceItemInput[] | null> {
  const due =
    !source.lastPolledAt ||
    ctx.now().getTime() - new Date(source.lastPolledAt).getTime() >=
      ctx.config.steamIntervalHours * HOUR_MS;
  if (!due) {
    span.setAttribute('newsroom.source.skipped', true);
    ctx.log.info(
      { source: source.name, lastPolledAt: source.lastPolledAt },
      'Steam not due this run',
    );
    return null;
  }

  const games = await ctx.admin.steamGames({
    minRatingCount: ctx.config.steamMinRatingCount,
    fromYear: ctx.config.steamFromYear,
  });
  const items: NewsSourceItemInput[] = [];
  let failures = 0;
  for (const game of games) {
    try {
      for (const news of await fetchSteamNews(ctx.web, game.appId, 3)) {
        if (!isFresh(ctx, news.publishedAt)) continue;
        items.push(
          toItem(source, {
            guid: steamGuid(game.appId, news.gid),
            url: `https://store.steampowered.com/news/app/${game.appId}/view/${news.gid}`,
            title: news.title,
            content: news.content,
            publishedAt: news.publishedAt,
          }),
        );
      }
    } catch (error) {
      failures += 1;
      ctx.log.warn(
        { appId: game.appId, game: game.title, err: String(error) },
        'Steam game failed',
      );
    }
  }
  span.setAttributes({ 'newsroom.steam.games': games.length, 'newsroom.steam.failures': failures });
  if (games.length > 0 && failures > games.length / 2) {
    throw new Error(`${failures} of ${games.length} Steam games failed`);
  }
  await ctx.admin.updateSource(source.id, { lastPolledAt: ctx.now().toISOString() });
  ctx.log.info({ games: games.length, failures }, 'polled Steam');
  return items;
}
