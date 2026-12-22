import { splitNewsVideo, withNewsVideo } from '@trackt/shared';
import type { NewsAdminArticle, NewsArticleUpdate, NewsDraft, NewsMediaRole } from '@trackt/shared';
import type { RunContext } from '../context.js';
import type { LinkedWork } from './resolve.js';
import type { Material, WrittenArticle } from './write.js';

export function buildDraft(
  article: WrittenArticle,
  materials: Material[],
  works: LinkedWork[],
): NewsDraft {
  const ordered = [...works].sort(
    (a, b) => Number(b.role === 'subject') - Number(a.role === 'subject'),
  );
  const art = ordered
    .flatMap((work) => [work.bannerUrl, work.coverUrl])
    .find((url) => url && /^https:\/\//i.test(url));
  return {
    title: article.title.trim(),
    dek: article.dek.trim() || null,
    body: withNewsVideo(article.body.trim(), materials.find((m) => m.videoId)?.videoId),
    topic: article.topic,
    kinds: article.kinds,
    // Only the work's own catalog art: no hotlinking of third-party images.
    coverUrl: art ?? null,
    sources: materials.map(({ candidate }) => ({
      url: candidate.item.url,
      outlet: candidate.source.name,
      title: candidate.item.title,
      publishedAt: candidate.item.publishedAt,
    })),
    media: works.map((work) => ({ id: work.id, role: work.role })),
    sourceItemIds: materials.map(({ candidate }) => ({
      sourceId: candidate.item.sourceId,
      guid: candidate.item.guid,
    })),
  };
}

/**
 * The patch that turns an earlier article into its follow-up: the new text,
 * and the union of both stories' sources, works and kinds — an update never
 * drops the attribution the first version carried.
 */
export function buildFollowUp(
  existing: NewsAdminArticle,
  draft: NewsDraft,
  autoPublish: boolean,
): NewsArticleUpdate {
  const sources = [...existing.sources];
  for (const source of draft.sources) {
    if (!sources.some((known) => known.url === source.url)) sources.push(source);
  }
  const media: { id: string; role: NewsMediaRole }[] = existing.media.map(({ id, role }) => ({
    id,
    role,
  }));
  for (const link of draft.media) {
    const known = media.find((entry) => entry.id === link.id);
    if (!known) media.push(link);
    else if (link.role === 'subject') known.role = 'subject';
  }
  return {
    title: draft.title,
    dek: draft.dek,
    body: splitNewsVideo(draft.body).videoId
      ? draft.body
      : withNewsVideo(draft.body, splitNewsVideo(existing.body).videoId),
    topic: draft.topic,
    kinds: [...new Set([...existing.kinds, ...draft.kinds])],
    ...(existing.coverUrl === null && draft.coverUrl ? { coverUrl: draft.coverUrl } : {}),
    sources,
    media,
    sourceItemIds: draft.sourceItemIds,
    ...(autoPublish && existing.status === 'draft' ? { status: 'published' as const } : {}),
  };
}

export interface Filed {
  article: NewsAdminArticle | null;
  published: boolean;
}

/**
 * Step 6: file the article and close the ledger entries it was written from.
 * With auto-publish on, it goes live in the same step; off, it waits as a
 * draft for a person (ADR-0005).
 */
export async function fileArticle(ctx: RunContext, draft: NewsDraft): Promise<Filed> {
  if (ctx.config.dryRun) {
    ctx.log.info({ draft }, 'dry run: article not filed');
    return { article: null, published: false };
  }
  let article = await ctx.admin.createDraft(draft);
  ctx.log.info({ articleId: article.id, slug: article.slug, title: article.title }, 'draft filed');
  if (ctx.config.autoPublish) {
    article = await ctx.admin.updateArticle(article.id, { status: 'published' });
    ctx.log.info({ articleId: article.id, slug: article.slug }, 'article published');
  }
  return { article, published: article.status === 'published' };
}

export async function fileFollowUp(
  ctx: RunContext,
  existing: NewsAdminArticle,
  draft: NewsDraft,
): Promise<Filed> {
  const patch = buildFollowUp(existing, draft, ctx.config.autoPublish);
  if (ctx.config.dryRun) {
    ctx.log.info({ articleId: existing.id, patch }, 'dry run: article not updated');
    return { article: null, published: false };
  }
  const article = await ctx.admin.updateArticle(existing.id, patch);
  ctx.log.info(
    {
      articleId: article.id,
      slug: article.slug,
      previousTitle: existing.title,
      title: article.title,
      sources: article.sources.length,
    },
    'article updated with a follow-up',
  );
  return { article, published: article.status === 'published' };
}
