import { z } from 'zod';
import type { NewsAdminArticle } from '@trackt/shared';
import type { RunContext } from '../context.js';
import { truncate } from '../text.js';
import type { Story } from './cluster.js';
import { callStep, type Usage } from './model.js';
import type { LinkedWork } from './resolve.js';
import type { Material } from './write.js';

const MatchOutputSchema = z.object({
  article: z.number().int().nullable(),
  reason: z.string(),
});

const FRAME = `
Input: JSON with "story", the new story's topic and sources (outlet, headline, start of the
text), and "articles", numbered articles the feed already ran about the same work.

Return JSON with:
- "article": the number of the article this story updates, or null when it is separate news.
- "reason": why, in at most twelve words.
`;

/** How many recent articles one story is compared against. */
const MAX_CANDIDATES = 5;

export interface FollowUp {
  article: NewsAdminArticle;
  reason: string;
}

/**
 * Recent articles that share a subject work with the story: the only ones it
 * can be a development of. Pure, so the window and the overlap rule are tested
 * without a model.
 */
export function followUpCandidates(
  works: LinkedWork[],
  recent: NewsAdminArticle[],
): NewsAdminArticle[] {
  const subjects = new Set(works.filter((work) => work.role === 'subject').map((work) => work.id));
  if (subjects.size === 0) return [];
  return recent
    .filter((article) =>
      article.media.some((link) => link.role === 'subject' && subjects.has(link.id)),
    )
    .slice(0, MAX_CANDIDATES);
}

/**
 * Step 4b: is this story a development of an article already written? Only
 * asked when a recent article covers the same work, so most stories cost
 * nothing here.
 */
export async function findFollowUp(
  ctx: RunContext,
  usage: Usage,
  story: Story,
  materials: Material[],
  candidates: NewsAdminArticle[],
): Promise<FollowUp | null> {
  if (candidates.length === 0) return null;
  const { value } = await callStep(ctx, usage, {
    step: 'match',
    frame: FRAME,
    input: {
      story: {
        topic: story.topic,
        sources: materials.map(({ candidate, text }) => ({
          outlet: candidate.source.name,
          headline: candidate.item.title,
          text: truncate(text, 1500),
        })),
      },
      articles: candidates.map((article, n) => ({
        n,
        title: article.title,
        dek: article.dek,
        topic: article.topic,
        publishedAt: article.publishedAt ?? article.createdAt,
      })),
    },
    schema: MatchOutputSchema,
    schemaName: 'FollowUp',
  });
  const article = value.article === null ? undefined : candidates[value.article];
  return article ? { article, reason: value.reason } : null;
}
