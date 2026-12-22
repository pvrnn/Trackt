import { z } from 'zod';
import {
  MediaKindSchema,
  NewsMediaRoleSchema,
  NewsTopicSchema,
  type MediaKind,
  type NewsMediaRole,
  type NewsSource,
  type NewsSourceItem,
  type NewsSteamGame,
  type NewsTopic,
} from '@trackt/shared';
import type { RunContext } from '../context.js';
import { truncate } from '../text.js';
import { callStep, type Usage } from './model.js';

/** A ledger entry with the source it came from, and the game when it is a Steam post. */
export interface Candidate {
  item: NewsSourceItem;
  source: NewsSource;
  game: NewsSteamGame | null;
}

export interface WorkProposal {
  title: string;
  kind: MediaKind;
  year: number | null;
  seasonNumber: number | null;
  role: NewsMediaRole;
}

export interface Story {
  candidates: Candidate[];
  /** 1–5, how much the story matters to people who follow the work. */
  importance: number;
  topic: NewsTopic;
  kinds: MediaKind[];
  works: WorkProposal[];
  /** The cluster step's own one-line reason, kept for the logs and the run history. */
  reason: string;
}

const ClusterOutputSchema = z.object({
  stories: z.array(
    z.object({
      items: z.array(z.number().int()).min(1),
      newsworthy: z.boolean(),
      importance: z.number().int(),
      topic: NewsTopicSchema,
      kinds: z.array(MediaKindSchema),
      works: z.array(
        z.object({
          title: z.string().min(1),
          kind: MediaKindSchema,
          year: z.number().int().nullable(),
          seasonNumber: z.number().int().nullable(),
          role: NewsMediaRoleSchema,
        }),
      ),
      reason: z.string(),
    }),
  ),
});

const FRAME = `
Input: a JSON array of feed entries, each with a number "n", the outlet, the media kinds the
outlet covers, its headline, the game when it is a Steam post, and the start of its text.

Return JSON with a "stories" array. Every entry number belongs to exactly one story:
- "items": the numbers of the entries reporting the same event. Group entries only when they
  report the very same event about the very same work.
- "newsworthy": false for anything that is not news about a work, as the instruction defines.
- "importance": 1 to 5, how much the story matters to people who follow the work, as the
  instruction defines.
- "topic": one of announcement, renewal, cancellation, release_date, trailer, casting,
  adaptation, award, general.
- "kinds": the media kinds the story is about (movie, series, anime, manga, webtoon, game).
- "works": every work the story is about, by its usual English title. Separate TV season
  numbers from the series title. Preserve numbers and subtitles that identify distinct
  games, movies or sequels. Include an explicitly named original work for an adaptation
  as "mentioned" and the adaptation as "subject". Give each work once, with its kind,
  its release year when the entries state it (else null), the season number when the story is about one season (else null), and role "subject" for what
  the story is about or "mentioned" for a work named in passing.
- "reason": why, in at most twelve words.
`;

/** Entries per call. Large, because two outlets' takes on one story only merge within a batch. */
const BATCH = 100;

export interface ClusterResult {
  stories: Story[];
  notNews: Candidate[];
}

/** Step 2: group entries into stories and set aside what is not news, from headlines and teasers only. */
export async function cluster(
  ctx: RunContext,
  usage: Usage,
  candidates: Candidate[],
): Promise<ClusterResult> {
  const result: ClusterResult = { stories: [], notNews: [] };
  // Steam posts are each about one game and rarely meet another outlet's story,
  // so they go last and the press entries share the first batch.
  const ordered = [...candidates].sort((a, b) => Number(a.game !== null) - Number(b.game !== null));
  // Nano can exhaust the 16k completion budget before closing a full batch of stories.
  const batchSize = ctx.model.startsWith('mistral-5-nano') ? 8 : BATCH;
  for (let start = 0; start < ordered.length; start += batchSize) {
    const batch = ordered.slice(start, start + batchSize);
    const input = batch.map((candidate, n) => ({
      n,
      outlet: candidate.source.name,
      outletKinds: candidate.source.kinds,
      headline: candidate.item.title,
      ...(candidate.game ? { game: candidate.game.title } : {}),
      text: truncate(candidate.item.content ?? '', 500),
    }));
    const { value } = await callStep(ctx, usage, {
      step: 'cluster',
      frame: FRAME,
      input,
      schema: ClusterOutputSchema,
      schemaName: 'Stories',
      maxOutputTokens: 16_000,
    });

    const claimed = new Set<number>();
    for (const story of value.stories) {
      const members = story.items
        .filter((n) => n >= 0 && n < batch.length && !claimed.has(n))
        .map((n) => {
          claimed.add(n);
          return batch[n]!;
        });
      if (members.length === 0) continue;
      if (!story.newsworthy) {
        result.notNews.push(...members);
        ctx.log.info(
          { reason: story.reason, headlines: members.map((m) => m.item.title) },
          'not news',
        );
        continue;
      }
      result.stories.push({
        candidates: members,
        importance: Math.min(5, Math.max(1, story.importance)),
        topic: story.topic,
        kinds: story.kinds.length > 0 ? [...new Set(story.kinds)] : kindsOf(members),
        works: story.works,
        reason: story.reason,
      });
    }
  }
  return result;
}

function kindsOf(candidates: Candidate[]): MediaKind[] {
  return [...new Set(candidates.flatMap((candidate) => candidate.source.kinds))];
}
