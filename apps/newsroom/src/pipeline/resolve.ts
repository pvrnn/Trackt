import {
  PartialDateSchema,
  type CatalogSearchHit,
  type MediaKind,
  type MediaStatus,
  type NewsMediaRole,
} from '@trackt/shared';
import type { RunContext } from '../context.js';
import { foldTitle } from '../text.js';
import type { Story, WorkProposal } from './cluster.js';

export interface LinkedWork {
  id: string;
  kind: MediaKind;
  title: string;
  year: number | null;
  seasonNumber: number | null;
  coverUrl: string | null;
  bannerUrl: string | null;
  status: MediaStatus | null;
  /** `metadata.startDate` as the importer wrote it: `YYYY`, `YYYY-MM` or `YYYY-MM-DD`. */
  startDate: string | null;
  role: NewsMediaRole;
}

/**
 * Step 4: tie a story to works the catalog already has. The model only ever
 * names a work; the id always comes from the catalog, so it can never invent
 * one (ADR-0001). A work the catalog lacks is left in the prose, unlinked: a
 * wrong link is worse than none, so only an exact title or synonym match counts.
 */
export async function resolveWorks(ctx: RunContext, story: Story): Promise<LinkedWork[]> {
  const linked = new Map<string, LinkedWork>();

  // A Steam post is about the game it was polled for; that link needs no guessing.
  for (const candidate of story.candidates) {
    const game = candidate.game;
    if (!game || linked.has(game.mediaId)) continue;
    const hits = await searchSafely(ctx, game.title, 'game');
    const hit = hits.find((entry) => entry.id === game.mediaId);
    linked.set(game.mediaId, {
      id: game.mediaId,
      kind: 'game',
      title: game.title,
      year: hit?.year ?? null,
      seasonNumber: null,
      coverUrl: hit?.coverUrl ?? null,
      bannerUrl: hit?.bannerUrl ?? null,
      status: hit?.status ?? null,
      startDate: hit ? startDateOf(hit) : null,
      role: 'subject',
    });
  }

  for (const proposal of story.works) {
    const already = [...linked.values()].some(
      (work) => work.kind === proposal.kind && foldTitle(work.title) === foldTitle(proposal.title),
    );
    if (already) continue;
    // The model can mislabel a kind ("The Simpsons" as a movie); the story's other
    // kinds are the only other places the work is looked for.
    let hit: CatalogSearchHit | null = null;
    for (const kind of [proposal.kind, ...story.kinds.filter((k) => k !== proposal.kind)]) {
      hit = pickMatch({ ...proposal, kind }, await searchSafely(ctx, proposal.title, kind));
      if (hit) break;
    }
    if (!hit || linked.has(hit.id)) continue;
    linked.set(hit.id, {
      id: hit.id,
      kind: hit.kind,
      title: hit.title,
      year: hit.year,
      seasonNumber: hit.seasonNumber,
      coverUrl: hit.coverUrl,
      bannerUrl: hit.bannerUrl,
      status: hit.status,
      startDate: startDateOf(hit),
      role: proposal.role,
    });
  }
  return [...linked.values()];
}

function startDateOf(hit: CatalogSearchHit): string | null {
  const value = hit.metadata.startDate;
  return typeof value === 'string' && PartialDateSchema.safeParse(value).success ? value : null;
}

async function searchSafely(
  ctx: RunContext,
  q: string,
  kind: MediaKind,
): Promise<CatalogSearchHit[]> {
  try {
    return await ctx.admin.search({ q: q.slice(0, 200), kind, limit: 20 });
  } catch (error) {
    ctx.log.warn({ q, kind, err: String(error) }, 'catalog search failed; work left unlinked');
    return [];
  }
}

/**
 * The hit that is this work: an exact title or synonym match of the right
 * kind. Seasons share their show's title (ADR-0003), so among them the named
 * season wins, then the stated year, then the latest season. Works that share
 * a title without being seasons (a remake, a reboot) need the year to tell them
 * apart; without it the match is ambiguous and nothing is linked.
 */
export function pickMatch(
  proposal: WorkProposal,
  hits: CatalogSearchHit[],
): CatalogSearchHit | null {
  const wanted = foldTitle(proposal.title);
  if (!wanted) return null;
  const matches = hits.filter(
    (hit) =>
      hit.kind === proposal.kind &&
      (foldTitle(hit.title) === wanted || hit.synonyms.some((name) => foldTitle(name) === wanted)),
  );
  if (matches.length === 0) return null;

  if (proposal.seasonNumber !== null) {
    const season = matches.find((hit) => hit.seasonNumber === proposal.seasonNumber);
    if (season) return season;
  }
  if (proposal.year !== null) {
    const sameYear = matches.find((hit) => hit.year === proposal.year);
    if (sameYear) return sameYear;
  }
  if (matches.length > 1 && matches.every((hit) => hit.seasonNumber === null)) return null;
  return [...matches].sort((a, b) => (b.seasonNumber ?? 0) - (a.seasonNumber ?? 0))[0]!;
}
