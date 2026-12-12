import { z } from 'zod';
import type { NewsAdminArticle } from '@trackt/shared';
import type { RunContext } from '../context.js';
import { foldTitle, truncate } from '../text.js';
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
text), and "articles", numbered articles the feed already ran about the same work, with the
start of each one's text.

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

/** Words too common in titles to tell two works apart, sequel numbers included. */
const GENERIC_WORDS = new Set(
  [
    'a an and the of in on at to for with from vs versus part season new',
    'movie film series show game anime manga webtoon',
    'one two three four five six seven eight nine ten ii iii iv v vi',
  ]
    .join(' ')
    .split(' '),
);

/**
 * Recent articles the story could be a development of, the ones linked to one
 * of its subject works first. A subject the catalog lacks links nothing, so an
 * article that names such a work in its title, dek or subject works counts
 * too: that is how a second story about an unreleased film, filed
 * in the same run or a day later, is caught. Pure, so the rules are tested
 * without a model; the match step makes the call.
 */
export function followUpCandidates(
  story: Pick<Story, 'works'>,
  works: LinkedWork[],
  recent: NewsAdminArticle[],
): NewsAdminArticle[] {
  const subjects = new Set(works.filter((work) => work.role === 'subject').map((work) => work.id));
  const names = story.works
    .filter((proposal) => proposal.role === 'subject')
    .filter((proposal) => !works.some((work) => work.title === proposal.title))
    .map((proposal) => distinctiveWords(proposal.title))
    .filter((words) => words.length > 0);

  const linked = recent.filter((article) =>
    article.media.some((link) => link.role === 'subject' && subjects.has(link.id)),
  );
  const named = recent.filter((article) => {
    if (linked.includes(article)) return false;
    const words = new Set(
      distinctiveWords(
        [
          article.title,
          article.dek ?? '',
          ...article.media.filter((link) => link.role === 'subject').map((link) => link.title),
        ].join(' '),
      ),
    );
    return names.some((name) => name.every((word) => words.has(word)));
  });
  return [...linked, ...named].slice(0, MAX_CANDIDATES);
}

function distinctiveWords(text: string): string[] {
  return foldTitle(text)
    .split(' ')
    .filter((word) => word && !GENERIC_WORDS.has(word) && !/^\d+$/.test(word));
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
        body: truncate(article.body, 1500),
        publishedAt: article.publishedAt ?? article.createdAt,
      })),
    },
    schema: MatchOutputSchema,
    schemaName: 'FollowUp',
  });
  const article = value.article === null ? undefined : candidates[value.article];
  return article ? { article, reason: value.reason } : null;
}
