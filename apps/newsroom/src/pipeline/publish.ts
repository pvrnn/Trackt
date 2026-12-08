import type { NewsDraft } from '@trackt/shared';
import type { RunContext } from '../context.js';
import type { LinkedWork } from './resolve.js';
import type { Material, WrittenArticle } from './write.js';

/**
 * Step 6: file the draft. Nothing goes live from here — the catalog lands every
 * article as `draft` and a person publishes it (ADR-0005). Filing it also marks
 * the ledger entries it was written from as used.
 */
export function buildDraft(
  article: WrittenArticle,
  materials: Material[],
  works: LinkedWork[],
): NewsDraft {
  const subject = works.find((work) => work.role === 'subject') ?? works[0];
  const art = subject?.bannerUrl ?? subject?.coverUrl ?? null;
  const kinds = [...new Set([...article.kinds, ...works.map((work) => work.kind)])];
  return {
    title: article.title.trim(),
    dek: article.dek.trim() || null,
    body: article.body.trim(),
    topic: article.topic,
    kinds,
    // Only the work's own catalog art: no hotlinking of third-party images.
    coverUrl: art && /^https:\/\//.test(art) ? art : null,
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

export async function publish(ctx: RunContext, draft: NewsDraft): Promise<string | null> {
  if (ctx.config.dryRun) {
    ctx.log.info({ draft }, 'dry run: draft not filed');
    return null;
  }
  const created = await ctx.admin.createDraft(draft);
  ctx.log.info({ id: created.id, slug: created.slug, title: created.title }, 'draft filed');
  return created.id;
}
