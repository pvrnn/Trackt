import { and, desc, inArray, sql } from 'drizzle-orm';
import {
  discordLink,
  eligibleSuggestions,
  history,
  tastes,
  tasteScore,
  media,
  visibleMediaSql,
  fitsBallot,
  type PartyBallot,
  type BallotItem,
  BallotError,
} from '@trackt/db';
import { SearchResultSchema, WATCHABLE_KINDS } from '@trackt/shared';
import { getJson } from '../lib/api.js';
import type { BotContext } from '../context.js';

export function groupMatch(scores: number[]) {
  if (!scores.length) return null;
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  return Math.round(100 * (0.7 * mean + 0.3 * Math.min(...scores)));
}

export async function groupPicks(ctx: BotContext, b: PartyBallot) {
  const { db, env } = ctx;
  const links = await db
    .select()
    .from(discordLink)
    .where(inArray(discordLink.discordUserId, Object.keys(b.members)));
  const profiles: {
    tastes: ReturnType<typeof tastes>;
    known: Map<string, Awaited<ReturnType<typeof history>>[number]>;
  }[] = [];
  for (const link of links) {
    const rows = await history(db, link.userId);
    profiles.push({ tastes: tastes(rows), known: new Map(rows.map((r) => [r.id, r])) });
  }
  const completed = new Set(
    [...(profiles[0]?.known.keys() ?? [])].filter((id) =>
      profiles.every((p) => p.known.get(id)?.status === 'completed'),
    ),
  );
  const kinds = b.kind === 'any' ? WATCHABLE_KINDS : [b.kind];
  const popular = (
    await Promise.all(
      kinds.map((kind) =>
        getJson(env, 'media/showcase?kind=' + kind, SearchResultSchema.array()).catch(() => null),
      ),
    )
  ).flatMap((rows) => rows?.map((r) => r.id) ?? []);
  const planned = profiles.flatMap((p) =>
    [...p.known.values()]
      .filter((r) => r.status === 'planned' && kinds.includes(r.kind))
      .slice(0, 100)
      .map((r) => r.id),
  );
  const preferred = [
    ...new Set(
      profiles.flatMap((p) =>
        p.tastes.filter((t) => kinds.includes(t.kind)).flatMap((t) => t.preferred.slice(0, 4)),
      ),
    ),
  ];
  const priority = [...new Set([...popular, ...planned])];
  const candidates = await db
    .select()
    .from(media)
    .where(
      and(
        visibleMediaSql(),
        inArray(media.kind, kinds),
        sql`coalesce(${media.seasonNumber},1)=1 and coalesce(${media.status}::text,'') not in ('announced','cancelled') and (${media.releaseDate} is null or ${media.releaseDate}<=current_date)`,
        sql`not exists(select 1 from unnest(${media.genres}) g where lower(g) in ('ecchi','hentai'))`,
      ),
    )
    .orderBy(
      desc(priority.length ? inArray(media.id, priority) : sql`(0=1)`),
      desc(
        preferred.length
          ? sql`${media.genres} && ARRAY[${sql.join(
              preferred.map((g) => sql`${g}`),
              sql`,`,
            )}]::text[]`
          : sql`(0=1)`,
      ),
      desc(sql`${media.coverUrl} is not null`),
      sql`${media.year} desc nulls last`,
      media.id,
    )
    .limit(600);
  const ranked = candidates
    .flatMap((work) => {
      if (!fitsBallot(b, work) || b.items.some((i) => i.id === work.id)) return [];
      const scores: number[] = [];
      for (const person of profiles) {
        const known = person.known.get(work.id);
        if (known && known.status !== 'planned' && !b.allowSeen) return [];
        const profile = person.tastes.find((t) => t.kind === work.kind);
        if (known?.status === 'dropped' || (known?.score ?? 10) < 5) scores.push(0);
        else if (profile || known?.status === 'planned') {
          // Normalize each library independently before balancing the mean and weakest match.
          const affinity = profile ? tasteScore(profile, work) / profile.weight : 0;
          scores.push(
            Math.min(
              1,
              0.5 + 0.48 * Math.tanh(affinity * 2) + (known?.status === 'planned' ? 0.25 : 0),
            ),
          );
        }
      }
      const match = groupMatch(scores);
      return [
        {
          id: work.id,
          match,
          genre: work.genres[0],
          commonGenre:
            profiles.length >= 2
              ? work.genres.find((g) =>
                  profiles.every((person) =>
                    person.tastes.some(
                      (profile) => profile.kind === work.kind && profile.preferred.includes(g),
                    ),
                  ),
                )
              : undefined,
          rank: (match ?? 50) + (popular.includes(work.id) ? 3 : 0),
        },
      ];
    })
    .sort((a, c) => c.rank - a.rank);
  const allowed = await eligibleSuggestions(
    db,
    env,
    ranked.slice(0, 300),
    completed,
    undefined,
    () => {
      throw new BallotError('Catalog unavailable. Try again shortly.');
    },
  );
  const items: BallotItem[] = b.items.filter((i) => i.manual);
  const genres = new Map<string, number>();
  const target = Math.min(25, items.length + b.count);
  while (allowed.length && items.length < target) {
    const score = (item: (typeof allowed)[number]) =>
      item.rank - 4 * (genres.get(item.genre ?? '') ?? 0);
    allowed.sort((a, c) => score(c) - score(a));
    const item = allowed.shift()!;
    genres.set(item.genre ?? '', 1 + (genres.get(item.genre ?? '') ?? 0));
    items.push({
      commonGenre: item.commonGenre,
      id: item.id,
      match: item.match,
      manual: false,
      votes: {},
    });
  }
  if (!items.some((i) => !i.manual) && b.phase === 'voting')
    throw new BallotError('No fresh matches. Current votes kept.');
  return items;
}
