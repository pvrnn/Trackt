import type { Span } from '@opentelemetry/api';
import { traced } from './telemetry.js';
import type {
  NewsAdminArticle,
  NewsSourceItemRef,
  NewsStatus,
  NewsSteamGame,
  NewsroomStoryOutcome,
} from '@trackt/shared';
import type { RunContext } from './context.js';
import { cluster, type Candidate, type Story } from './pipeline/cluster.js';
import { extract } from './pipeline/extract.js';
import { updateWorks } from './pipeline/facts.js';
import { findFollowUp, followUpCandidates } from './pipeline/followup.js';
import { ingest } from './pipeline/ingest.js';
import { emptyUsage, type Usage } from './pipeline/model.js';
import { buildDraft, fileArticle, fileFollowUp } from './pipeline/publish.js';
import { resolveWorks } from './pipeline/resolve.js';
import { writeStory, type Material } from './pipeline/write.js';
import { registerStartingSources } from './sources/starting.js';
import { isSteamSource, steamAppIdOf } from './sources/steam.js';

export interface RunSummary {
  ingested: number;
  pending: number;
  stale: number;
  notNews: number;
  minor: number;
  stories: number;
  deferred: number;
  filed: number;
  updated: number;
  published: number;
  rejected: number;
  failed: number;
  worksUpdated: number;
  usage: Usage;
}

export interface RunReport {
  summary: RunSummary;
  stories: NewsroomStoryOutcome[];
}

const DAY_MS = 86_400_000;
const PENDING_LIMIT = 200;
const RECENT_LIMIT = 100;

/**
 * One newsroom run: ingest → cluster → extract → resolve → follow-up? → write →
 * check → file → update works. Every step past ingest works from the ledger,
 * so a run that dies half-way leaves its entries pending for the next one. The
 * run is recorded in the catalog's history at its start and at its end.
 */
export async function runOnce(ctx: RunContext): Promise<RunReport> {
  return traced(
    ctx.runId,
    'newsroom.run',
    {
      'newsroom.dry_run': ctx.config.dryRun,
      'newsroom.auto_publish': ctx.config.autoPublish,
      'gen_ai.request.model': ctx.model,
    },
    (span) => executeRun(ctx, span),
  );
}

async function executeRun(ctx: RunContext, span: Span): Promise<RunReport> {
  const started = Date.now();
  const report: RunReport = {
    summary: {
      ingested: 0,
      pending: 0,
      stale: 0,
      notNews: 0,
      minor: 0,
      stories: 0,
      deferred: 0,
      filed: 0,
      updated: 0,
      published: 0,
      rejected: 0,
      failed: 0,
      worksUpdated: 0,
      usage: emptyUsage(),
    },
    stories: [],
  };

  const { dryRun, autoPublish, followUpDays, updateWorks, minImportance, maxStoriesPerRun } =
    ctx.config;
  ctx.log.info(
    {
      model: ctx.model,
      dryRun,
      autoPublish,
      followUpDays,
      updateWorks,
      minImportance,
      maxStoriesPerRun,
    },
    'run started',
  );

  let recorded = false;
  if (!dryRun) {
    try {
      await traced(ctx.runId, 'newsroom.history.start', {}, () =>
        ctx.admin.startRun({ id: ctx.runId, model: ctx.model, dryRun }),
      );
      recorded = true;
    } catch (error) {
      ctx.log.warn({ err: String(error) }, 'run history unavailable; the run goes on unrecorded');
    }
  }

  let failure: unknown = null;
  try {
    await pipeline(ctx, report);
  } catch (error) {
    failure = error;
  }

  const { usage, ...counts } = report.summary;
  for (const [key, count] of Object.entries(counts))
    span.setAttribute('newsroom.count.' + key, count);
  span.setAttributes({
    'newsroom.model.calls': usage.calls,
    'newsroom.input_tokens': usage.inputTokens,
    'newsroom.output_tokens': usage.outputTokens,
    'newsroom.history.started': recorded,
  });
  const durationMs = Date.now() - started;
  if (failure) {
    ctx.log.error({ err: failure, ...report.summary, durationMs }, 'run failed');
  } else {
    ctx.log.info({ ...report.summary, durationMs }, 'run finished');
  }
  if (recorded) {
    try {
      await traced(ctx.runId, 'newsroom.history.finish', {}, () =>
        ctx.admin.finishRun(ctx.runId, {
          status: failure ? 'failed' : 'succeeded',
          summary: { ...report.summary, durationMs },
          stories: report.stories.slice(0, 200),
          error: failure ? String(failure).slice(0, 4000) : null,
        }),
      );
    } catch (error) {
      ctx.log.warn({ err: String(error) }, 'could not record the end of the run');
    }
  }
  if (failure) throw failure;
  return report;
}

/** A catalog with no sources at all gets the starting set; one with any is left as it is. */
async function bootstrapSources(ctx: RunContext): Promise<void> {
  if ((await ctx.admin.listSources()).length > 0) return;
  if (ctx.config.dryRun) {
    ctx.log.warn(
      { dryRun: true },
      'no sources registered; dry run: starting sources not registered',
    );
    return;
  }
  const registered = await registerStartingSources(ctx.admin);
  ctx.log.info({ sources: registered.map((source) => source.name) }, 'starting sources registered');
}

async function pipeline(ctx: RunContext, report: RunReport): Promise<void> {
  const { summary } = report;
  const usage = summary.usage;
  summary.ingested = await traced(ctx.runId, 'newsroom.ingest', {}, async () => {
    await bootstrapSources(ctx);
    return ingest(ctx);
  });

  const sources = await ctx.admin.listSources();
  const enabled = new Map(sources.filter((source) => source.enabled).map((s) => [s.id, s]));
  const items = (
    await traced(ctx.runId, 'newsroom.pending', {}, () =>
      ctx.admin.listItems('pending', PENDING_LIMIT),
    )
  ).filter((item) => enabled.has(item.sourceId));
  summary.pending = items.length;
  ctx.log.info({ pending: items.length }, 'pending entries');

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
  if (candidates.length === 0) return;

  const { stories, notNews } = await traced(
    ctx.runId,
    'newsroom.cluster',
    { 'newsroom.candidates': candidates.length },
    () => cluster(ctx, usage, candidates),
  );
  summary.notNews = notNews.length;
  await skip(ctx, notNews, 'not news');

  for (const story of stories) {
    ctx.log.info(
      {
        importance: story.importance,
        topic: story.topic,
        kinds: story.kinds,
        works: story.works.map((work) => `${work.title} (${work.kind}, ${work.role})`),
        reason: story.reason,
        headlines: headlines(story),
        kept: story.importance >= ctx.config.minImportance,
      },
      'story found',
    );
  }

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
  for (const story of queue.slice(ctx.config.maxStoriesPerRun)) {
    summary.deferred += 1;
    report.stories.push(outcome(story, 'deferred', { reason: 'over the per-run limit' }));
    ctx.log.info({ headlines: headlines(story) }, 'story deferred to the next run');
  }

  const recent = await recentArticles(ctx);
  for (const story of taken) {
    const storyStarted = Date.now();
    let result: NewsroomStoryOutcome;
    try {
      result = await traced(
        ctx.runId,
        'newsroom.story',
        {
          'newsroom.topic': story.topic,
          'newsroom.importance': story.importance,
          'newsroom.sources': story.candidates.map((c) => c.source.name),
        },
        async (span) => {
          const outcome = await fileStory(ctx, usage, story, recent);
          span.setAttributes({
            'newsroom.outcome': outcome.outcome,
            'newsroom.article.published': outcome.published,
            'newsroom.article.id': outcome.articleId ?? undefined,
            'newsroom.article.slug': outcome.slug ?? undefined,
            'newsroom.works_updated': outcome.workUpdates.length,
          });
          if (outcome.outcome === 'rejected')
            span.setAttribute('newsroom.rejection', outcome.title ? 'checks' : 'no_usable_source');
          return outcome;
        },
      );
    } catch (error) {
      result = outcome(story, 'failed', { reason: String(error).slice(0, 2000) });
      ctx.log.error(
        { headlines: headlines(story), err: String(error) },
        'story failed; its entries stay pending',
      );
    }
    report.stories.push(result);
    if (result.outcome === 'filed') summary.filed += 1;
    else if (result.outcome === 'updated') summary.updated += 1;
    else if (result.outcome === 'rejected') summary.rejected += 1;
    else if (result.outcome === 'failed') summary.failed += 1;
    if (result.published) summary.published += 1;
    summary.worksUpdated += result.workUpdates.length;
    ctx.log.info(
      {
        outcome: result.outcome,
        articleId: result.articleId,
        slug: result.slug,
        title: result.title,
        published: result.published,
        reason: result.reason,
        workUpdates: result.workUpdates.length,
        durationMs: Date.now() - storyStarted,
      },
      'story done',
    );
  }
}

async function fileStory(
  ctx: RunContext,
  usage: Usage,
  story: Story,
  recent: NewsAdminArticle[],
): Promise<NewsroomStoryOutcome> {
  ctx.log.info(
    { importance: story.importance, topic: story.topic, headlines: headlines(story) },
    'story started',
  );

  const materials: Material[] = [];
  for (const candidate of story.candidates) {
    const material = await traced(
      ctx.runId,
      'newsroom.extract',
      {
        'newsroom.source.name': candidate.source.name,
      },
      async (span) => {
        const material = await extract(ctx, candidate);
        span.setAttribute('newsroom.characters', material?.text.length ?? 0);
        return material;
      },
    );
    ctx.log.info(
      { url: candidate.item.url, chars: material?.text.length ?? 0, usable: material !== null },
      'source text',
    );
    if (material) materials.push(material);
  }
  const unusable = story.candidates.filter(
    (candidate) => !materials.some((material) => material.candidate === candidate),
  );
  await skip(ctx, unusable, 'no usable text');
  if (materials.length === 0) {
    return outcome(story, 'rejected', { reason: 'no source had usable text' });
  }

  const works = await traced(ctx.runId, 'newsroom.resolve', {}, () => resolveWorks(ctx, story));
  ctx.log.info(
    {
      linked: works.map(({ id, title, kind, role }) => ({ id, title, kind, role })),
      unlinked: story.works
        .filter((proposal) => !works.some((work) => work.title === proposal.title))
        .map((proposal) => `${proposal.title} (${proposal.kind})`),
    },
    'works resolved',
  );

  const followUp = await findFollowUp(
    ctx,
    usage,
    story,
    materials,
    followUpCandidates(story, works, recent),
  );
  if (followUp) {
    ctx.log.info(
      { articleId: followUp.article.id, title: followUp.article.title, reason: followUp.reason },
      'story is a follow-up; updating the article',
    );
  }

  const { article, checks } = await writeStory(
    ctx,
    usage,
    story,
    materials,
    works,
    followUp?.article ?? null,
  );
  const failed = checks.filter((check) => !check.ok);
  if (failed.length > 0) {
    ctx.log.warn(
      { title: article.title, failed: failed.map((check) => check.message) },
      'article failed its checks twice; not filed',
    );
    await skip(
      ctx,
      materials.map((material) => material.candidate),
      'article rejected',
    );
    return outcome(story, 'rejected', {
      title: article.title,
      reason: failed.map((check) => check.message).join('; '),
    });
  }

  const draft = buildDraft(article, materials, works);
  const filed = await traced(
    ctx.runId,
    'newsroom.file',
    { 'newsroom.follow_up': !!followUp, 'newsroom.works': works.length },
    () => (followUp ? fileFollowUp(ctx, followUp.article, draft) : fileArticle(ctx, draft)),
  );
  if (filed.article) {
    // A later story in this run can follow up on what was just written.
    const index = recent.findIndex((entry) => entry.id === filed.article!.id);
    if (index >= 0) recent.splice(index, 1);
    recent.unshift(filed.article);
  }

  let workUpdates: NewsroomStoryOutcome['workUpdates'] = [];
  if (ctx.config.updateWorks) {
    try {
      workUpdates = (
        await traced(ctx.runId, 'newsroom.update_works', {}, () =>
          updateWorks(ctx, usage, materials, works),
        )
      ).applied;
    } catch (error) {
      ctx.log.warn({ err: String(error) }, 'work updates failed; the article stands');
    }
  }

  return outcome(story, followUp ? 'updated' : 'filed', {
    articleId: filed.article?.id ?? null,
    slug: filed.article?.slug ?? null,
    title: filed.article?.title ?? article.title,
    published: filed.published,
    reason: followUp ? `follow-up: ${followUp.reason}` : null,
    workUpdates,
  });
}

/** Recent articles a story may follow up on; best effort, since follow-ups are an extra. */
async function recentArticles(ctx: RunContext): Promise<NewsAdminArticle[]> {
  if (ctx.config.followUpDays <= 0) return [];
  const statuses: NewsStatus[] = ctx.config.autoPublish ? ['published'] : ['published', 'draft'];
  const cutoff = ctx.now().getTime() - ctx.config.followUpDays * DAY_MS;
  try {
    const articles: NewsAdminArticle[] = [];
    for (const status of statuses) {
      articles.push(
        ...(await traced(ctx.runId, 'newsroom.recent', { 'newsroom.status': status }, () =>
          ctx.admin.listArticles(status, RECENT_LIMIT),
        )),
      );
    }
    const recent = articles
      .filter((article) => new Date(article.updatedAt).getTime() >= cutoff)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    ctx.log.info({ articles: recent.length, days: ctx.config.followUpDays }, 'recent articles');
    return recent;
  } catch (error) {
    ctx.log.warn({ err: String(error) }, 'recent articles unavailable; no follow-ups this run');
    return [];
  }
}

function outcome(
  story: Story,
  kind: NewsroomStoryOutcome['outcome'],
  fields: Partial<Omit<NewsroomStoryOutcome, 'outcome'>> = {},
): NewsroomStoryOutcome {
  return {
    outcome: kind,
    importance: story.importance,
    topic: story.topic,
    headlines: headlines(story).slice(0, 50),
    articleId: null,
    slug: null,
    title: null,
    published: false,
    reason: null,
    workUpdates: [],
    ...fields,
  };
}

async function skip(ctx: RunContext, candidates: Candidate[], reason: string): Promise<void> {
  if (candidates.length === 0) return;
  for (const { item, source } of candidates) {
    ctx.log.info(
      {
        reason,
        source: source.name,
        title: item.title,
        url: item.url,
        publishedAt: item.publishedAt,
      },
      'entry skipped',
    );
  }
  if (ctx.config.dryRun) return;
  const refs: NewsSourceItemRef[] = candidates.map(({ item }) => ({
    sourceId: item.sourceId,
    guid: item.guid,
  }));
  await ctx.admin.setItemStatus(refs, 'skipped');
}

function headlines(story: Story): string[] {
  return story.candidates.map((candidate) => candidate.item.title.slice(0, 300));
}

function newest(story: Story): number {
  return Math.max(
    ...story.candidates.map(({ item }) => new Date(item.publishedAt ?? item.seenAt).getTime()),
  );
}
