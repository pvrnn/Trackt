import type { NewsSourceItemRef, NewsSteamGame } from '@trackt/shared';
import type { RunContext } from './context.js';
import { cluster, type Candidate, type Story } from './pipeline/cluster.js';
import { extract } from './pipeline/extract.js';
import { ingest } from './pipeline/ingest.js';
import { emptyUsage, type Usage } from './pipeline/model.js';
import { buildDraft, publish } from './pipeline/publish.js';
import { resolveWorks } from './pipeline/resolve.js';
import { writeStory, type Material } from './pipeline/write.js';
import { isSteamSource, steamAppIdOf } from './sources/steam.js';

export interface RunSummary {
  ingested: number;
  pending: number;
  stale: number;
  notNews: number;
  minor: number;
  stories: number;
  filed: number;
  rejected: number;
  failed: number;
  usage: Usage;
}

const DAY_MS = 86_400_000;
const PENDING_LIMIT = 200;

/**
 * One newsroom run: ingest → cluster → extract → resolve → write → check →
 * file. Every step past ingest works from the ledger, so a run that dies
 * half-way leaves its entries pending for the next one.
 */
export async function runOnce(ctx: RunContext): Promise<RunSummary> {
  const usage = emptyUsage();
  const summary: RunSummary = {
    ingested: 0,
    pending: 0,
    stale: 0,
    notNews: 0,
    minor: 0,
    stories: 0,
    filed: 0,
    rejected: 0,
    failed: 0,
    usage,
  };

  summary.ingested = await ingest(ctx);

  const sources = await ctx.admin.listSources();
  const enabled = new Map(sources.filter((source) => source.enabled).map((s) => [s.id, s]));
  const items = (await ctx.admin.listItems('pending', PENDING_LIMIT)).filter((item) =>
    enabled.has(item.sourceId),
  );
  summary.pending = items.length;

  const games = new Map<number, NewsSteamGame>();
  if (items.some((item) => steamAppIdOf(item.guid) !== null)) {
    const steam = sources.find((source) => isSteamSource(source.feedUrl));
    if (steam) {
      for (const game of await ctx.admin.steamGames({
        minRatingCount: ctx.config.steamMinRatingCount,
        fromYear: ctx.config.steamFromYear,
      })) {
        games.set(game.appId, game);
      }
    }
  }

  const cutoff = ctx.now().getTime() - ctx.config.maxItemAgeDays * DAY_MS;
  const stale: Candidate[] = [];
  const candidates: Candidate[] = [];
  for (const item of items) {
    const appId = steamAppIdOf(item.guid);
    const candidate: Candidate = {
      item,
      source: enabled.get(item.sourceId)!,
      game: appId === null ? null : (games.get(appId) ?? null),
    };
    const age = new Date(item.publishedAt ?? item.seenAt).getTime();
    (age < cutoff ? stale : candidates).push(candidate);
  }
  summary.stale = stale.length;
  await skip(ctx, stale, 'too old');
  if (candidates.length === 0) return finish(ctx, summary);

  const { stories, notNews } = await cluster(ctx, usage, candidates);
  summary.notNews = notNews.length;
  await skip(ctx, notNews, 'not news');

  const minor = stories.filter((story) => story.importance < ctx.config.minImportance);
  summary.minor = minor.length;
  await skip(
    ctx,
    minor.flatMap((story) => story.candidates),
    'below the importance bar',
  );

  // Most important first, then newest; what does not fit waits for the next run.
  const queue = stories
    .filter((story) => story.importance >= ctx.config.minImportance)
    .sort((a, b) => b.importance - a.importance || newest(b) - newest(a));
  const taken = queue.slice(0, ctx.config.maxStoriesPerRun);
  summary.stories = queue.length;

  for (const story of taken) {
    try {
      const outcome = await fileStory(ctx, usage, story);
      if (outcome === 'filed') summary.filed += 1;
      else summary.rejected += 1;
    } catch (error) {
      summary.failed += 1;
      ctx.log.error(
        { headlines: story.candidates.map((c) => c.item.title), err: String(error) },
        'story failed; its entries stay pending',
      );
    }
  }
  return finish(ctx, summary);
}

async function fileStory(
  ctx: RunContext,
  usage: Usage,
  story: Story,
): Promise<'filed' | 'rejected'> {
  const materials: Material[] = [];
  for (const candidate of story.candidates) {
    const text = await extract(ctx, candidate);
    if (text) materials.push({ candidate, text });
  }
  const unusable = story.candidates.filter(
    (candidate) => !materials.some((material) => material.candidate === candidate),
  );
  await skip(ctx, unusable, 'no usable text');
  if (materials.length === 0) return 'rejected';

  const works = await resolveWorks(ctx, story);
  const { article, checks } = await writeStory(ctx, usage, story, materials, works);
  const failed = checks.filter((check) => !check.ok);
  if (failed.length > 0) {
    ctx.log.warn(
      { title: article.title, failed: failed.map((check) => check.message) },
      'draft failed its checks twice; not filed',
    );
    await skip(
      ctx,
      materials.map((material) => material.candidate),
      'draft rejected',
    );
    return 'rejected';
  }

  await publish(ctx, buildDraft(article, materials, works));
  return 'filed';
}

async function skip(ctx: RunContext, candidates: Candidate[], reason: string): Promise<void> {
  if (candidates.length === 0) return;
  ctx.log.info(
    {
      reason,
      count: candidates.length,
      headlines: candidates.slice(0, 10).map((c) => c.item.title),
    },
    'skipping entries',
  );
  if (ctx.config.dryRun) return;
  const refs: NewsSourceItemRef[] = candidates.map(({ item }) => ({
    sourceId: item.sourceId,
    guid: item.guid,
  }));
  await ctx.admin.setItemStatus(refs, 'skipped');
}

function newest(story: Story): number {
  return Math.max(
    ...story.candidates.map(({ item }) => new Date(item.publishedAt ?? item.seenAt).getTime()),
  );
}

function finish(ctx: RunContext, summary: RunSummary): RunSummary {
  ctx.log.info({ ...summary, runId: ctx.runId }, 'run finished');
  return summary;
}
