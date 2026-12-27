import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  metadataRuntimeMinutes,
  WATCHABLE_KINDS,
  type GroupPartyView,
  type PartyAction,
} from '@trackt/shared';
import type { Db } from './index.js';
import {
  discordBallot,
  discordLink,
  media,
  type PartyBallot,
  type BallotItem,
} from './schema/index.js';
import { visibleMediaSql } from './visibility.js';

export const BALLOT_CHANNEL = 'trackt_ballot';
export type BallotRow = typeof discordBallot.$inferSelect;
type Store = Omit<Db, '$client'>;
export class BallotError extends Error {}

export async function getBallot(db: Store, id: string) {
  const [row] = await db.select().from(discordBallot).where(eq(discordBallot.id, id));
  return row;
}
export async function ballotIdentity(db: Store, userId: string) {
  const [link] = await db
    .select({ id: discordLink.discordUserId })
    .from(discordLink)
    .where(eq(discordLink.userId, userId));
  return link?.id;
}
export async function refreshPartyLinks(db: Store, discordIds: string[]) {
  if (!discordIds.length) return;
  await db.execute(sql`
    WITH changed AS (
      UPDATE discord_ballot SET revision=revision+1
      WHERE ballot->>'phase'='lobby'
        AND (ballot->'members') ?| ARRAY[${sql.join(
          discordIds.map((id) => sql`${id}`),
          sql`,`,
        )}]::text[]
      RETURNING id
    )
    SELECT pg_notify(${BALLOT_CHANNEL},id::text) FROM changed
  `);
}

export async function readableParty(db: Store, id: string, userId: string | undefined) {
  const row = await getBallot(db, id);
  if (!row || !row.messageId) return;
  if (row.ballot.phase === 'cancelled')
    return { phase: 'cancelled' as const, revision: row.revision };
  const actor = userId ? await ballotIdentity(db, userId) : undefined;
  if (row.ballot.phase !== 'lobby' && (!actor || !row.ballot.members[actor])) return;
  return { row, actor: actor ?? '' };
}

export function points(item: BallotItem) {
  return Object.values(item.votes).reduce((sum, n) => sum + n, 0);
}
export function finishBallot(b: PartyBallot) {
  const winner = b.items
    .filter((item) => Object.keys(item.votes).length)
    .sort((a, c) => points(c) - points(a) || (c.match ?? 0) - (a.match ?? 0))[0];
  b.deadline = null;
  if (winner) {
    b.winner = winner.id;
    b.phase = 'finished';
  }
}

export function workMinutes(work: typeof media.$inferSelect) {
  return work.runtimeMinutes || metadataRuntimeMinutes(work.metadata) || null;
}
export function fitsBallot(b: PartyBallot, work: typeof media.$inferSelect) {
  const minutes = workMinutes(work);
  return (
    WATCHABLE_KINDS.includes(work.kind) &&
    (b.kind === 'any' || b.kind === work.kind) &&
    (work.kind === 'movie' || work.partCount !== 0) &&
    (!b.maxMinutes || (minutes !== null && minutes <= b.maxMinutes))
  );
}

export async function changeBallot(
  db: Db,
  id: string,
  change: (b: PartyBallot, row: BallotRow, tx: Store) => Promise<void> | void,
) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(discordBallot)
      .where(eq(discordBallot.id, id))
      .for('update');
    if (!row) throw new BallotError('Unknown party.');
    await change(row.ballot, row, tx);
    const [updated] = await tx
      .update(discordBallot)
      .set({ ballot: row.ballot, revision: row.revision + 1 })
      .where(eq(discordBallot.id, id))
      .returning();
    // PostgreSQL delivers this only after commit, including writes from the Discord process.
    await tx.execute(sql`select pg_notify(${BALLOT_CHANNEL}, ${row.id})`);
    return updated!;
  });
}

export function actOnBallot(db: Db, id: string, actor: string, action: PartyAction) {
  return changeBallot(db, id, async (b, row, tx) => {
    if (!b.members[actor] || b.phase !== 'voting' || (b.deadline && Date.now() >= b.deadline))
      throw new BallotError('Voting is not open for you.');
    if (action.action === 'vote') {
      const item = b.items.find((i) => i.id === action.id);
      if (!item) throw new BallotError('This title is no longer on the ballot.');
      if (action.value) item.votes[actor] = action.value;
      else delete item.votes[actor];
    } else if (action.action === 'add') {
      if (b.items.length >= 25 || b.items.some((i) => i.id === action.id))
        throw new BallotError('Already proposed or ballot full.');
      const [work] = await tx
        .select()
        .from(media)
        .where(and(eq(media.id, action.id), visibleMediaSql()));
      if (!work || !fitsBallot(b, work))
        throw new BallotError('Choose a title that fits this party.');
      b.items.push({ id: work.id, manual: true, match: null, votes: {} });
    } else {
      if (actor !== row.hostDiscordId) throw new BallotError('Only the host can do this.');
      if (action.action === 'timer') {
        if (b.deadline) throw new BallotError('Timer already running.');
        b.deadline = Date.now() + 300000;
      } else {
        finishBallot(b);
        if (!b.winner) throw new BallotError('Cast a vote first.');
      }
    }
  });
}

export async function ballotView(
  db: Store,
  row: BallotRow,
  actor: string,
): Promise<GroupPartyView> {
  const b = row.ballot;
  const links = await db
    .select({ id: discordLink.discordUserId })
    .from(discordLink)
    .where(inArray(discordLink.discordUserId, Object.keys(b.members)));
  const linked = new Set(links.map((link) => link.id));
  const participants = Object.entries(b.members).map(([id, person]) => ({
    name: person.name,
    avatar: person.avatar,
    host: id === row.hostDiscordId,
    self: id === actor,
    linked: linked.has(id),
  }));
  const works =
    b.items.length === 0
      ? []
      : await db
          .select()
          .from(media)
          .where(
            and(
              inArray(
                media.id,
                b.items.map((i) => i.id),
              ),
              visibleMediaSql(),
            ),
          );
  const hidden = b.hidden && b.phase === 'voting';
  return {
    revision: row.revision,
    phase: b.phase,
    kind: b.kind,
    scheduledAt: row.scheduledAt.toISOString(),
    deadline: b.deadline,
    host: actor === row.hostDiscordId,
    participants,
    voted: new Set(b.items.flatMap((i) => Object.keys(i.votes))).size,
    hidden,
    maxMinutes: b.maxMinutes,
    allowSeen: b.allowSeen,
    winner: b.winner,
    discordUrl:
      'https://discord.com/channels/' + row.guildId + '/' + row.channelId + '/' + row.messageId,
    items: b.items.flatMap((i) => {
      const work = works.find((w) => w.id === i.id);
      if (!work || !fitsBallot(b, work)) return [];
      const { id, title, slug, year, coverUrl, genres, description } = work;
      return [
        {
          id,
          title,
          slug,
          year,
          coverUrl,
          genres,
          description,
          kind: work.kind as GroupPartyView['kind'],
          minutes: workMinutes(work),
          manual: i.manual,
          commonGenre: i.commonGenre ?? null,
          match: i.match,
          mine: (i.votes[actor] ?? 0) as GroupPartyView['items'][number]['mine'],
          totals: hidden
            ? null
            : [2, 1, -2].map((n) => Object.values(i.votes).filter((v) => v === n).length),
        },
      ];
    }),
  };
}
