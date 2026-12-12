import { z } from 'zod';
import { MediaKindSchema, NewsTopicSchema, type MediaKind, type NewsTopic } from '@trackt/shared';
import { runChecks, type CheckResult } from '../checks.js';
import type { RunContext } from '../context.js';
import { truncate } from '../text.js';
import type { Candidate, Story } from './cluster.js';
import { callStep, type Usage } from './model.js';
import type { LinkedWork } from './resolve.js';

export interface Material {
  candidate: Candidate;
  text: string;
}

export interface WrittenArticle {
  title: string;
  dek: string;
  body: string;
  topic: NewsTopic;
  kinds: MediaKind[];
}

const WriteOutputSchema = z.object({
  title: z.string().min(1).max(300),
  dek: z.string().max(400),
  body: z.string().min(1),
  topic: NewsTopicSchema,
  kinds: z.array(MediaKindSchema),
});

const FRAME = `
Input: JSON with the story's topic, the catalog works it is about, its sources (outlet,
headline, publication date and text), and possibly "previous", an article already written.

Return JSON with:
- "title": a new headline of 10 to 120 characters. Never reuse a source headline.
- "dek": one or two sentences (20 to 300 characters) summing up the news.
- "body": 80 to 350 words of markdown in paragraphs of two to four sentences, separated by
  blank lines; "##" subheadings only if needed; no links, no images, no HTML.
- "topic": one of announcement, renewal, cancellation, release_date, trailer, casting,
  adaptation, award, general.
- "kinds": the media kinds of the works the story is about, not of works it only mentions.

When the input has "previous", the story is a development of an article already published:
return that article rewritten in full, leading with what is new and keeping the earlier facts
that still hold.

House rules:
- Write in English, in your own words. Never copy a sentence or a run of more than ten words
  from a source; a short quotation must be in quotation marks and attributed.
- Use only facts the sources state. No speculation, no hype, no opinions of your own.
- Credit the outlets once, early ("<outlet> reports that..."), not in every sentence. When
  sources are combined, credit an outlet again only for a fact no other source reports.
- Give dates, numbers and names exactly as the sources do.
- Write only the article. No notes to yourself, and no remarks about the sources, their
  headlines, the previous article or these instructions: if two sources disagree, report the
  newer fact and leave the reasoning out.
`;

/** What all sources together may contribute to one prompt. */
const SOURCE_BUDGET = 12_000;

export interface WriteResult {
  article: WrittenArticle;
  checks: CheckResult[];
}

/**
 * Step 5: one article per story. A draft that fails a check gets one retry with
 * the failures spelled out; if it fails again it is returned failing, and the
 * caller files nothing.
 */
export async function writeStory(
  ctx: RunContext,
  usage: Usage,
  story: Story,
  materials: Material[],
  works: LinkedWork[],
  previous: { title: string; dek: string | null; body: string } | null = null,
): Promise<WriteResult> {
  const perSource = Math.floor(SOURCE_BUDGET / Math.max(1, materials.length));
  const input = {
    topic: story.topic,
    works: works.map(({ title, kind, year, seasonNumber, role }) => ({
      title,
      kind,
      year,
      ...(seasonNumber !== null ? { season: seasonNumber } : {}),
      role,
    })),
    sources: materials.map(({ candidate, text }) => ({
      outlet: candidate.source.name,
      headline: candidate.item.title,
      publishedAt: candidate.item.publishedAt,
      text: truncate(text, perSource),
    })),
    ...(previous ? { previous } : {}),
  };
  const kindsOf = (value: WrittenArticle) => articleKinds(value.kinds, story, works);
  const checksFor = (value: WrittenArticle) =>
    runChecks({
      title: value.title,
      dek: value.dek,
      body: value.body,
      kinds: kindsOf(value),
      sources: materials.map(({ candidate, text }) => ({
        outlet: candidate.source.name,
        title: candidate.item.title,
        text,
      })),
    });

  let attempt = await callStep(ctx, usage, {
    step: 'write',
    frame: FRAME,
    input,
    schema: WriteOutputSchema,
    schemaName: 'Article',
    checks: checksFor,
  });
  const failed = attempt.checks.filter((check) => !check.ok);
  if (failed.length > 0) {
    attempt = await callStep(ctx, usage, {
      step: 'write',
      frame: FRAME,
      input,
      schema: WriteOutputSchema,
      schemaName: 'Article',
      checks: checksFor,
      feedback: `Your previous draft was rejected:\n${failed
        .map((check) => `- ${check.message}`)
        .join('\n')}\nWrite the article again and fix every point.`,
    });
  }
  return { article: { ...attempt.value, kinds: kindsOf(attempt.value) }, checks: attempt.checks };
}

/**
 * The kinds an article is tagged with: those of the works it is about, linked
 * or only proposed, so a movie story that mentions its show is not a series
 * story. With no subject at all, the model's and the cluster step's kinds.
 */
export function articleKinds(
  written: MediaKind[],
  story: Pick<Story, 'kinds' | 'works'>,
  works: LinkedWork[],
): MediaKind[] {
  const subjects = [...works, ...story.works].filter((work) => work.role === 'subject');
  if (subjects.length > 0) return [...new Set(subjects.map((work) => work.kind))];
  return [...new Set([...written, ...story.kinds])];
}
