import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createDb,
  runMigrations,
  seedMedia,
  discordLink,
  users,
  userMedia,
  discordBallot,
  discordWatchPartyRsvp,
  discordWatchParty,
  actOnBallot,
  ballotView,
  BallotError,
  changeBallot,
  getBallot,
  type Db,
} from '@trackt/db';
import { canonicalMediaId, loadEnv, PartyViewSchema } from '@trackt/shared';
import { testDatabase } from '../support/database.js';
import { groupMatch, groupPicks } from '../../src/watch-party/group-picks.js';
import type { Client } from 'discord.js';
import { watchBallots } from '../../src/watch-party/ballot-sync.js';
import { launchBallot, renderBallot } from '../../src/watch-party/ballot.js';
import type { BotContext } from '../../src/context.js';

const url = await testDatabase('trackt_discord_ballot_test');
it('balances the group and keeps a cold start unscored', () => {
  expect(groupMatch([0.75, 0.75])).toBeGreaterThan(groupMatch([1, 0.5])!);
  expect(groupMatch([])).toBeNull();
});
describe.runIf(url)('group picks', () => {
  let db: Db;
  beforeAll(async () => {
    await runMigrations(url!);
    db = createDb(url!);
    await seedMedia(db);
    await db.delete(discordBallot);
    await db.delete(discordWatchParty);
    await db.delete(users);
  });
  afterAll(async () => {
    await db.$client.end();
  });
  it('respects linked history, votes once per member and hands off exactly once', async () => {
    const ctx = {
      db,
      logger: { warn: vi.fn(), error: vi.fn() },
      env: loadEnv({ NODE_ENV: 'test', CATALOG_URL: '' }),
    } as unknown as BotContext;
    const matrix = canonicalMediaId('movie', 603);
    const userId = randomUUID();
    await db.insert(users).values({ id: userId, email: 'watch@example.org', name: 'Test' });
    await db.insert(discordLink).values({ userId, discordUsername: 'Test', discordUserId: '1' });
    await db.insert(userMedia).values({ userId, mediaId: matrix, status: 'completed' });
    const scheduledAt = new Date(Date.now() + 3600000);
    const [row] = await db
      .insert(discordBallot)
      .values({
        guildId: '42',
        channelId: '21',
        messageId: '41',
        scheduledAt,
        hostDiscordId: '1',
        ballot: {
          phase: 'lobby',
          kind: 'movie',
          count: 5,
          hidden: true,
          allowSeen: false,
          maxMinutes: null,
          deadline: null,
          winner: null,
          items: [],
          members: { 1: { name: 'Host', avatar: null }, 2: { name: 'Guest', avatar: null } },
        },
      })
      .returning();
    const id = row!.id;
    const lobby = await ballotView(db, row!, '1');
    const announcement = renderBallot(row!, lobby, ctx.env.APP_URL).embeds[0]!.toJSON().description;
    expect(announcement).toContain('<@1> · Trackt linked · Host');
    expect(announcement).toContain('<@2> · Invited guest');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json([])),
    );
    try {
      const items = await groupPicks(ctx, row!.ballot);
      expect(items.some((i) => i.id === matrix)).toBe(false);
      expect(
        (await groupPicks(ctx, { ...row!.ballot, allowSeen: true })).some((i) => i.id === matrix),
      ).toBe(true);
      await changeBallot(db, id, (b) => {
        b.phase = 'voting';
        b.items = items;
      });
    } finally {
      vi.unstubAllGlobals();
    }
    const add = { action: 'add', id: matrix } as const;
    await expect(actOnBallot(db, id, '3', add)).rejects.toThrow(BallotError);
    await actOnBallot(db, id, '2', add);
    await expect(actOnBallot(db, id, '2', add)).rejects.toThrow(BallotError);
    const vote = { action: 'vote', id: matrix, value: 1 } as const;
    await Promise.all(['1', '2'].map((actor) => actOnBallot(db, id, actor, vote)));
    const current = await actOnBallot(db, id, '1', { ...vote, value: 2 });
    const view = PartyViewSchema.parse(await ballotView(db, current, '1'));
    expect(view.voted).toBe(2);
    expect(view.items.find((i) => i.id === matrix)).toMatchObject({ mine: 2, totals: null });
    const render = renderBallot(current, view, 'http://localhost:3000');
    for (const component of render.components) expect(component.toJSON()).toBeDefined();
    await expect(actOnBallot(db, id, '2', { action: 'finish' })).rejects.toThrow(BallotError);
    await actOnBallot(db, id, '1', { action: 'timer' });
    await changeBallot(db, id, (b) => {
      b.deadline = Date.now() - 1;
    });
    await expect(actOnBallot(db, id, '1', vote)).rejects.toThrow(BallotError);
    const edit = vi.fn();
    const client = {
      channels: { fetch: async () => ({ isSendable: () => true, messages: { edit } }) },
    } as unknown as Client;
    const stop = watchBallots(client, ctx);
    try {
      await vi.waitFor(() => expect(edit).toHaveBeenCalledTimes(1));
      await vi.waitFor(async () => {
        const latest = (await getBallot(db, id))!;
        expect(latest.synced).toBe(latest.revision);
      });
    } finally {
      stop();
    }
    expect(edit).toHaveBeenCalledTimes(1);
    const finished = (await getBallot(db, id))!;
    expect(finished.ballot.winner).toBe(matrix);
    expect(
      (await ballotView(db, finished, '2')).items.find((i) => i.id === matrix)?.totals,
    ).toEqual([1, 1, 0]);
    await expect(actOnBallot(db, id, '1', vote)).rejects.toThrow(BallotError);
    await launchBallot(ctx, finished);
    await expect(launchBallot(ctx, finished)).rejects.toThrow(BallotError);
    expect(await db.select().from(discordWatchPartyRsvp)).toHaveLength(2);
    expect(await db.select().from(discordWatchParty)).toMatchObject([
      { scheduledAt, mediaId: matrix, messageId: '41' },
    ]);
  });

  it('coalesces a burst during an edit and wakes for a persisted deadline without a vote', async () => {
    await db.delete(discordBallot);
    const ctx = {
      db,
      logger: { warn: vi.fn(), error: vi.fn() },
      env: loadEnv({ NODE_ENV: 'test', CATALOG_URL: '' }),
    } as unknown as BotContext;
    const matrix = canonicalMediaId('movie', 603);
    const [party] = await db
      .insert(discordBallot)
      .values({
        guildId: '42',
        channelId: '21',
        messageId: '41',
        hostDiscordId: '1',
        scheduledAt: new Date(),
        revision: 1,
        ballot: {
          phase: 'voting',
          kind: 'movie',
          count: 5,
          hidden: false,
          allowSeen: true,
          maxMinutes: null,
          deadline: null,
          winner: null,
          items: [{ id: matrix, manual: false, match: 87, votes: {} }],
          members: { 1: { name: 'Host', avatar: null }, 2: { name: 'Guest', avatar: null } },
        },
      })
      .returning();
    const id = party!.id;
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const edit = vi.fn().mockReturnValueOnce(blocked);
    const client = {
      channels: { fetch: async () => ({ isSendable: () => true, messages: { edit } }) },
    } as unknown as Client;
    const stop = watchBallots(client, ctx);
    try {
      await vi.waitFor(() => expect(edit).toHaveBeenCalledTimes(1));
      for (const value of [2, -2, 1] as const)
        await actOnBallot(db, id, '2', { action: 'vote', id: matrix, value });
      await new Promise((resolve) => setTimeout(resolve, 1150));
      expect(edit).toHaveBeenCalledTimes(1);
      release();
      await vi.waitFor(() => expect(edit).toHaveBeenCalledTimes(2), { timeout: 2500 });
      expect(edit.mock.calls[1]![1].embeds[0].toJSON().description).toContain('👍 1');
      await changeBallot(db, id, (b) => {
        b.deadline = Date.now() + 2500;
      });
      await actOnBallot(db, id, '1', { action: 'vote', id: matrix, value: 2 });
      await actOnBallot(db, id, '1', { action: 'vote', id: matrix, value: 1 });
      await vi.waitFor(() => expect(edit).toHaveBeenCalledTimes(3), { timeout: 2200 });
      expect(edit.mock.calls[2]![1].embeds[0].toJSON().description).toContain('👍 2');
      await vi.waitFor(() => expect(edit).toHaveBeenCalledTimes(4), { timeout: 2500 });
      expect((await getBallot(db, id))!.ballot.winner).toBe(matrix);
    } finally {
      release();
      stop();
    }
  }, 10000);
});
