import { z } from 'zod';
import {
  MediaStatusSchema,
  PartialDateSchema,
  type MediaKind,
  type MediaStatus,
  type NewsroomWorkUpdate,
} from '@trackt/shared';
import type { RunContext } from '../context.js';
import { truncate } from '../text.js';
import { callStep, type Usage } from './model.js';
import type { LinkedWork } from './resolve.js';
import type { Material } from './write.js';

const FactsOutputSchema = z.object({
  updates: z.array(
    z.object({
      work: z.number().int(),
      status: MediaStatusSchema.nullable(),
      startDate: z.string().nullable(),
      evidence: z.string(),
    }),
  ),
});
type ProposedUpdate = z.infer<typeof FactsOutputSchema>['updates'][number];

const FRAME = `
Input: JSON with "works", numbered catalog works with their kind, current status and current
release date, and "sources", the news text.

Return JSON with an "updates" array, empty when the sources change nothing. One entry per work
that changed:
- "work": the work's number.
- "status": the new status when the sources state it changed, else null. One of announced,
  airing (a series or anime season on air), publishing (a manga or webtoon running), ended
  (finished, or released for a movie or game), cancelled.
- "startDate": the work's release or premiere date when the sources give one that differs
  from the current one, as YYYY, YYYY-MM or YYYY-MM-DD, as precise as the sources are; else
  null.
- "evidence": the sentence from a source that states the change, copied exactly.
`;

/** Which status a work of this kind may move to from the one it has. */
const NEXT_STATUS: Record<'episodic' | 'serial' | 'single', Record<string, MediaStatus[]>> = {
  episodic: {
    none: ['announced', 'airing', 'cancelled'],
    announced: ['airing', 'cancelled'],
    airing: ['ended', 'cancelled'],
  },
  serial: {
    none: ['announced', 'publishing', 'cancelled'],
    announced: ['publishing', 'cancelled'],
    publishing: ['ended', 'cancelled'],
  },
  single: {
    none: ['announced', 'cancelled'],
    announced: ['ended', 'cancelled'],
  },
};

function shapeOf(kind: MediaKind): keyof typeof NEXT_STATUS {
  if (kind === 'series' || kind === 'anime') return 'episodic';
  if (kind === 'manga' || kind === 'webtoon') return 'serial';
  return 'single';
}

/** Lower-cased, quotes and dashes unified, whitespace collapsed: how evidence is matched. */
function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[‐‑‒–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

export type Vetted = { ok: true; update: NewsroomWorkUpdate } | { ok: false; reason: string };

/**
 * The guard between what a model says and the catalog. A change is applied
 * only when its evidence is a sentence the sources really contain, the status
 * move is one a work of that kind can make, and a date is a real, plausible
 * date that does not lose precision.
 */
export function vetUpdate(
  work: LinkedWork,
  proposed: Omit<ProposedUpdate, 'work'>,
  sourceTexts: string[],
  now: Date,
): Vetted {
  const evidence = normalize(proposed.evidence);
  if (evidence.length < 20) return { ok: false, reason: 'evidence too short' };
  if (!sourceTexts.some((text) => normalize(text).includes(evidence))) {
    return { ok: false, reason: 'evidence is not in the sources' };
  }

  const update: NewsroomWorkUpdate = {
    mediaId: work.id,
    title: work.title,
    evidence: proposed.evidence.slice(0, 600),
  };
  const notes: string[] = [];

  if (proposed.status && proposed.status !== work.status) {
    const allowed = NEXT_STATUS[shapeOf(work.kind)][work.status ?? 'none'] ?? [];
    if (allowed.includes(proposed.status)) update.status = proposed.status;
    else
      notes.push(
        `${work.status ?? 'no status'} → ${proposed.status} is not a move a ${work.kind} makes`,
      );
  }

  if (proposed.startDate && proposed.startDate !== work.startDate) {
    const date = proposed.startDate;
    const year = Number(date.slice(0, 4));
    const released = work.status !== null && work.status !== 'announced';
    if (!PartialDateSchema.safeParse(date).success) notes.push(`"${date}" is not a date`);
    else if (released) notes.push('the work is already out; its release date stays');
    else if (year < now.getUTCFullYear() - 1 || year > now.getUTCFullYear() + 10) {
      notes.push(`${year} is not a plausible release year`);
    } else if (work.startDate && work.startDate.startsWith(date)) {
      notes.push('less precise than the date the catalog has');
    } else update.startDate = date;
  }

  if (!update.status && !update.startDate) {
    return { ok: false, reason: notes.join('; ') || 'nothing changes' };
  }
  return { ok: true, update };
}

export interface FactsResult {
  applied: NewsroomWorkUpdate[];
  refused: { title: string; reason: string }[];
}

/**
 * Step 7: correct the catalog's works from the news — a status change or a
 * release date the sources state. Only subject works, only through
 * {@link vetUpdate}, and only the two fields the catalog route accepts.
 */
export async function updateWorks(
  ctx: RunContext,
  usage: Usage,
  materials: Material[],
  works: LinkedWork[],
): Promise<FactsResult> {
  const result: FactsResult = { applied: [], refused: [] };
  const subjects = works.filter((work) => work.role === 'subject');
  if (subjects.length === 0) return result;

  const texts = materials.map((material) => material.text);
  const { value } = await callStep(ctx, usage, {
    step: 'facts',
    frame: FRAME,
    input: {
      works: subjects.map((work, n) => ({
        n,
        title: work.title,
        kind: work.kind,
        ...(work.seasonNumber !== null ? { season: work.seasonNumber } : {}),
        status: work.status,
        releaseDate: work.startDate,
      })),
      sources: materials.map(({ candidate, text }) => ({
        outlet: candidate.source.name,
        headline: candidate.item.title,
        text: truncate(text, 4000),
      })),
    },
    schema: FactsOutputSchema,
    schemaName: 'WorkUpdates',
  });

  const seen = new Set<string>();
  for (const { work: n, ...proposed } of value.updates) {
    const work = subjects[n];
    if (!work || seen.has(work.id)) continue;
    seen.add(work.id);
    const vetted = vetUpdate(work, proposed, texts, ctx.now());
    if (!vetted.ok) {
      result.refused.push({ title: work.title, reason: vetted.reason });
      ctx.log.info(
        { mediaId: work.id, title: work.title, proposed, reason: vetted.reason },
        'work update refused',
      );
      continue;
    }
    const { update } = vetted;
    const facts = {
      ...(update.status ? { status: update.status } : {}),
      ...(update.startDate ? { startDate: update.startDate } : {}),
    };
    if (ctx.config.dryRun) {
      ctx.log.info(
        { ...update, from: { status: work.status, startDate: work.startDate } },
        'dry run: work not updated',
      );
    } else {
      await ctx.admin.updateMediaFacts(work.id, facts);
      ctx.log.info(
        { ...update, from: { status: work.status, startDate: work.startDate } },
        'work updated',
      );
    }
    result.applied.push(update);
  }
  return result;
}
