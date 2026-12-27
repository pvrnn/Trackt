import { and, eq, ne, or, sql } from 'drizzle-orm';
import { DiscordAPIError, type Client } from 'discord.js';
import {
  BALLOT_CHANNEL,
  ballotView,
  changeBallot,
  discordBallot,
  finishBallot,
  getBallot,
} from '@trackt/db';
import type { BotContext } from '../context.js';
import { renderBallot } from './ballot.js';
import { refreshAnnouncement } from './controller.js';

const BATCH_MS = 1000;
const RETRY_MS = 5000;

export function watchBallots(client: Client, ctx: BotContext) {
  const { db, logger } = ctx;
  const timers = new Map<string, { at: number; timer: NodeJS.Timeout }>();
  const running = new Set<string>();
  const pending = new Set<string>();
  let stopped = false;
  let recovery: NodeJS.Timeout | undefined;

  // Keep the first wake-up so a steady stream of votes cannot starve an edit or a deadline.
  function schedule(id: string, at: number) {
    if (stopped) return;
    const existing = timers.get(id);
    if (existing && existing.at <= at) return;
    clearTimeout(existing?.timer);
    const timer = setTimeout(
      () => {
        timers.delete(id);
        void sync(id);
      },
      Math.max(0, at - Date.now()),
    );
    timers.set(id, { at, timer });
  }

  async function sync(id: string) {
    if (stopped) return;
    if (running.has(id)) {
      pending.add(id);
      return;
    }
    running.add(id);
    try {
      let row = await getBallot(db, id);
      if (!row?.messageId || stopped) return;
      if (row.ballot.deadline && row.ballot.deadline <= Date.now()) {
        row = await changeBallot(db, id, (b) => {
          if (b.phase === 'voting' && b.deadline && b.deadline <= Date.now()) finishBallot(b);
        });
      }
      if (row.ballot.deadline) schedule(id, row.ballot.deadline);
      if (row.revision === row.synced || !row.messageId || stopped) return;
      if (row.ballot.phase === 'launched') await refreshAnnouncement(client, ctx, id);
      else {
        const channel = await client.channels.fetch(row.channelId);
        if (!channel?.isSendable()) return;
        await channel.messages.edit(
          row.messageId,
          renderBallot(row, await ballotView(db, row, ''), ctx.env.APP_URL),
        );
      }
      await db
        .update(discordBallot)
        .set({ synced: row.revision })
        .where(and(eq(discordBallot.id, id), eq(discordBallot.revision, row.revision)));
    } catch (err) {
      if (stopped) return;
      logger.warn({ err, id }, 'Failed to sync group picks');
      if (
        err instanceof DiscordAPIError &&
        err.status >= 400 &&
        err.status < 500 &&
        err.status !== 429
      )
        return;
      schedule(id, Date.now() + RETRY_MS);
    } finally {
      running.delete(id);
      if (pending.delete(id)) schedule(id, Date.now());
    }
  }

  // LISTEN is live before this scan, including when postgres.js reconnects.
  async function recover() {
    if (stopped) return;
    clearTimeout(recovery);
    try {
      const rows = await db
        .select({ id: discordBallot.id })
        .from(discordBallot)
        .where(
          or(
            ne(discordBallot.revision, discordBallot.synced),
            sql`${discordBallot.ballot}->>'deadline' IS NOT NULL`,
          ),
        );
      for (const row of rows) schedule(row.id, Date.now());
    } catch (err) {
      logger.warn({ err }, 'Failed to recover group picks');
      if (!stopped) recovery = setTimeout(() => void recover(), RETRY_MS);
    }
  }

  const listener = db.$client.listen(
    BALLOT_CHANNEL,
    (id) => schedule(id, Date.now() + BATCH_MS),
    () => void recover(),
  );
  listener.catch((err: unknown) => logger.error({ err }, 'Failed to listen for group picks'));
  return () => {
    stopped = true;
    clearTimeout(recovery);
    for (const { timer } of timers.values()) clearTimeout(timer);
    timers.clear();
    void listener
      .then((connection) => connection.unlisten())
      .catch((err: unknown) => logger.warn({ err }, 'Failed to stop group picks listener'));
  };
}
