import { eq } from 'drizzle-orm';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  LabelBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags,
  StringSelectMenuBuilder,
  escapeMarkdown,
  type ChatInputCommandInteraction,
  type SlashCommandSubcommandBuilder,
  type User,
} from 'discord.js';
import {
  actOnBallot,
  ballotView,
  BallotError,
  changeBallot,
  discordBallot,
  discordGuildSettings,
  discordWatchParty,
  discordWatchPartyRsvp,
  ensureWatchMetadata,
  getBallot,
  media,
  canViewMedia,
  type BallotRow,
} from '@trackt/db';
import { PartyKindSchema, PartyVoteSchema, type GroupPartyView } from '@trackt/shared';
import type { ComponentHandler } from '../commands/index.js';
import type { BotContext } from '../context.js';
import { parseStartTime } from './start-time.js';
import { choiceLabel, searchWatchable } from './search.js';
import { groupPicks } from './group-picks.js';
import { resolveDurationSeconds } from './service.js';

export function suggestCommand(sub: SlashCommandSubcommandBuilder) {
  return sub
    .setName('suggest')
    .setDescription('Gather a group and vote on personalized picks')
    .addStringOption((o) =>
      o
        .setName('type')
        .setDescription('What to watch')
        .setRequired(true)
        .addChoices(...PartyKindSchema.options.map((value) => ({ name: value, value }))),
    )
    .addStringOption((o) =>
      o.setName('start').setDescription('now, in 45m, 21:00 or 2026-12-31 21:00'),
    )
    .addIntegerOption((o) =>
      o
        .setName('count')
        .setDescription('Number of picks')
        .addChoices({ name: '5', value: 5 }, { name: '10', value: 10 }),
    )
    .addIntegerOption((o) =>
      o
        .setName('minutes')
        .setDescription('Maximum movie or episode duration')
        .setMinValue(1)
        .setMaxValue(600),
    )
    .addBooleanOption((o) =>
      o.setName('rewatch').setDescription('Include previously watched picks'),
    )
    .addBooleanOption((o) => o.setName('blind').setDescription('Hide vote totals until the end'));
}

function member(user: User) {
  return { name: user.displayName, avatar: user.displayAvatarURL({ size: 64 }) };
}
export async function createBallot(i: ChatInputCommandInteraction<'cached'>, ctx: BotContext) {
  const channel = i.channel;
  if (!channel?.isSendable()) return;
  const [settings] = await ctx.db
    .select()
    .from(discordGuildSettings)
    .where(eq(discordGuildSettings.guildId, i.guildId));
  const start = parseStartTime(
    i.options.getString('start') ?? 'now',
    settings?.timezone ?? 'UTC',
    new Date(),
  );
  if (!start.ok) {
    await i.editReply(start.error);
    return;
  }
  const [row] = await ctx.db
    .insert(discordBallot)
    .values({
      guildId: i.guildId,
      channelId: channel.id,
      hostDiscordId: i.user.id,
      scheduledAt: start.at,
      ballot: {
        members: { [i.user.id]: member(i.user) },
        kind: PartyKindSchema.parse(i.options.getString('type')),
        count: i.options.getInteger('count') ?? 10,
        maxMinutes: i.options.getInteger('minutes'),
        allowSeen: i.options.getBoolean('rewatch') ?? false,
        hidden: i.options.getBoolean('blind') ?? false,
        phase: 'lobby',
        items: [],
        deadline: null,
        winner: null,
      },
    })
    .returning();
  const message = await channel.send(
    renderBallot(row!, await ballotView(ctx.db, row!, ''), ctx.env.APP_URL),
  );
  await ctx.db
    .update(discordBallot)
    .set({ messageId: message.id })
    .where(eq(discordBallot.id, row!.id));
  await i.editReply('Group picks posted · ' + message.url);
}

export function renderBallot(row: BallotRow, v: GroupPartyView, url: string) {
  const b = row.ballot;
  const button = (action: string, label: string, style: ButtonStyle = ButtonStyle.Secondary) =>
    new ButtonBuilder()
      .setCustomId('ballot:' + action + ':' + row.id)
      .setLabel(label)
      .setStyle(style);
  const controls = new ActionRowBuilder<ButtonBuilder>();
  const components: (
    ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>
  )[] = [];
  const lines = [
    '<@' +
      row.hostDiscordId +
      '> · <t:' +
      Math.floor(row.scheduledAt.getTime() / 1000) +
      ':f> · ' +
      b.kind +
      (b.maxMinutes ? ' · ≤ ' + b.maxMinutes + ' min' : ''),
  ];
  if (b.phase === 'lobby') {
    lines.push(
      'Join to use your linked Trackt tastes for group picks. No account needed to vote.',
      '**Joined · ' + v.participants.length + '**',
      ...Object.keys(b.members).map(
        (id, index) =>
          '<@' +
          id +
          '> · ' +
          (v.participants[index]?.linked ? 'Trackt linked' : 'Invited guest') +
          (id === row.hostDiscordId ? ' · Host' : ''),
      ),
    );
    controls.addComponents(
      button('join', 'Join', ButtonStyle.Success),
      button('leave', 'Leave'),
      button('generate', 'Generate picks', ButtonStyle.Primary),
    );
  }
  if (b.phase === 'voting') {
    lines.push(
      v.voted +
        '/' +
        v.participants.length +
        ' voted' +
        (v.hidden ? ' · Blind vote' : '') +
        (b.deadline ? ' · Ends <t:' + Math.floor(b.deadline / 1000) + ':R>' : ''),
    );
    lines.push('❤️ +2 · 👍 +1 · 👎 −2 · Vote on any number of titles.');
    if (v.items.length) {
      const select = new StringSelectMenuBuilder()
        .setCustomId('ballot:pick:' + row.id)
        .setPlaceholder('Choose a title to vote on');
      for (const item of v.items) {
        const title = item.title.slice(0, 55) + (item.year ? ' (' + item.year + ')' : '');
        lines.push(
          escapeMarkdown(title) +
            (item.match !== null ? ' · ' + item.match + '%' : '') +
            (item.totals
              ? ' · ❤️ ' + item.totals[0] + ' 👍 ' + item.totals[1] + ' 👎 ' + item.totals[2]
              : ''),
        );
        select.addOptions({ label: title, value: item.id });
      }
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select));
    } else lines.push('No matches. Suggest a title below.');
    components.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        button('suggest', 'Suggest a title', ButtonStyle.Success).setDisabled(b.items.length >= 25),
      ),
    );
    controls.addComponents(
      button('generate', 'Replace picks').setDisabled(!!b.deadline),
      button('timer', '5 min timer').setDisabled(!!b.deadline),
      button('finish', 'Finish vote', ButtonStyle.Primary),
    );
  }
  if (b.phase === 'finished') {
    const winner = v.items.find((item) => item.id === b.winner);
    lines.push('🏆 ' + escapeMarkdown(winner?.title ?? 'Title unavailable'));
    if (winner?.commonGenre)
      lines.push('A shared favorite genre · ' + escapeMarkdown(winner.commonGenre));
    if (winner?.totals)
      lines.push('❤️ ' + winner.totals[0] + ' 👍 ' + winner.totals[1] + ' 👎 ' + winner.totals[2]);
    controls.addComponents(
      button('launch', 'Create watch party', ButtonStyle.Success).setDisabled(!winner),
    );
  }
  if (b.phase !== 'cancelled') {
    controls.addComponents(
      button('cancel', 'Cancel', ButtonStyle.Danger),
      new ButtonBuilder()
        .setStyle(ButtonStyle.Link)
        .setLabel('Open Trackt')
        .setURL(new URL('/party/' + row.id, url).href),
    );
    components.push(controls);
  }
  const embed = new EmbedBuilder()
    .setTitle('🍿 Group picks · ' + b.phase)
    .setDescription(lines.join('\n').slice(0, 4096))
    .setColor(0xd96bb0);
  return { embeds: [embed], components, allowedMentions: { parse: [] } };
}

export async function launchBallot(ctx: BotContext, row: BallotRow) {
  const id = row.ballot.winner;
  if (!id || row.ballot.phase !== 'finished') throw new BallotError('Finish voting first.');
  const { db, env } = ctx;
  if (env.CATALOG_URL)
    await ensureWatchMetadata(db, env.CATALOG_URL, id, { timeoutMs: 5000 }).catch((err: unknown) =>
      ctx.logger.warn({ err }, 'No catalog runtime'),
    );
  const [work] = await db.select().from(media).where(eq(media.id, id));
  if (!work || !canViewMedia(work)) throw new BallotError('Title unavailable.');
  const partNumber = work.kind === 'movie' ? null : 1;
  const durationSeconds = await resolveDurationSeconds(db, id, partNumber, null);
  await changeBallot(db, row.id, async (b, current, tx) => {
    if (b.phase !== 'finished' || b.winner !== id) throw new BallotError('Party already closed.');
    b.phase = 'launched';
    const { guildId, channelId, messageId, hostDiscordId } = current;
    await tx.insert(discordWatchParty).values({
      id: row.id,
      guildId,
      channelId,
      messageId,
      hostDiscordId,
      mediaId: id,
      partNumber,
      durationSeconds,
      scheduledAt: new Date(Math.max(Date.now(), row.scheduledAt.getTime())),
    });
    await tx.insert(discordWatchPartyRsvp).values(
      Object.keys(b.members).map((discordUserId) => ({
        partyId: row.id,
        discordUserId,
        response: 'going' as const,
      })),
    );
  });
}

export const ballotComponents: ComponentHandler = {
  prefix: 'ballot',
  async handle(i, ctx) {
    const [, action, id, title, value] = i.customId.split(':');
    if (action === 'suggest' && i.isButton()) {
      await i.showModal(
        new ModalBuilder()
          .setTitle('Suggest a title')
          .setCustomId('ballot:search:' + id)
          .addLabelComponents(
            new LabelBuilder()
              .setLabel('Movie or season')
              .setTextInputComponent(
                new TextInputBuilder()
                  .setCustomId('query')
                  .setStyle(TextInputStyle.Short)
                  .setMinLength(2)
                  .setMaxLength(100),
              ),
          ),
      );
      return;
    }
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const actor = i.user.id;
    try {
      const row = id && (await getBallot(ctx.db, id));
      if (
        !row ||
        row.guildId !== i.guildId ||
        row.channelId !== i.channelId ||
        (!['vote', 'add'].includes(action ?? '') && row.messageId !== i.message?.id)
      )
        throw new BallotError('Unknown party.');
      if (action === 'search' && i.isModalSubmit()) {
        if (!row.ballot.members[actor] || row.ballot.phase !== 'voting')
          throw new BallotError('Only participants can suggest titles during voting.');
        const results = (
          await searchWatchable(ctx, i.fields.getTextInputValue('query').trim())
        ).filter(
          (item) =>
            (row.ballot.kind === 'any' || item.kind === row.ballot.kind) &&
            !row.ballot.items.some((existing) => existing.id === item.id),
        );
        if (!results.length) throw new BallotError('No new matching titles found.');
        const menu = new StringSelectMenuBuilder()
          .setCustomId('ballot:add:' + row.id)
          .setPlaceholder('Add to the ballot')
          .addOptions(results.map((item) => ({ label: choiceLabel(item), value: item.id })));
        await i.editReply({
          components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)],
        });
        return;
      }
      if (!i.isMessageComponent()) return;
      if (action === 'add' && i.isStringSelectMenu()) {
        await actOnBallot(ctx.db, row.id, actor, { action: 'add', id: i.values[0]! });
      } else if (action === 'join' || action === 'leave') {
        await changeBallot(ctx.db, row.id, (b) => {
          if (b.phase !== 'lobby') throw new BallotError('Registration has closed.');
          if (action === 'join') {
            if (Object.keys(b.members).length >= 50) throw new BallotError('Party full.');
            b.members[actor] = member(i.user);
          } else {
            if (actor === row.hostDiscordId) throw new BallotError('The host cannot leave.');
            delete b.members[actor];
          }
        });
      } else if (action === 'pick' && i.isStringSelectMenu()) {
        const item = row.ballot.items.find((item) => item.id === i.values[0]);
        if (!row.ballot.members[actor] || !item || row.ballot.phase !== 'voting')
          throw new BallotError('Join before voting starts.');
        const controls = new ActionRowBuilder<ButtonBuilder>();
        for (const [n, label] of [
          [2, '❤️ Love'],
          [1, '👍 Yes'],
          [-2, '👎 No'],
          [0, 'Clear'],
        ] as const) {
          controls.addComponents(
            new ButtonBuilder()
              .setStyle(item.votes[actor] === n ? ButtonStyle.Primary : ButtonStyle.Secondary)
              .setCustomId(['ballot', 'vote', row.id, item.id, n].join(':'))
              .setLabel(label),
          );
        }
        await i.editReply({
          content: i.component.options.find((o) => o.value === item.id)?.label ?? 'Vote',
          components: [controls],
          allowedMentions: { parse: [] },
        });
        return;
      } else if (action === 'vote' && title) {
        await actOnBallot(ctx.db, row.id, actor, {
          action: 'vote',
          id: title,
          value: PartyVoteSchema.parse(Number(value)),
        });
      } else {
        if (actor !== row.hostDiscordId) throw new BallotError('Only the host can do this.');
        if (action === 'generate') {
          if (!['lobby', 'voting'].includes(row.ballot.phase) || row.ballot.deadline)
            throw new BallotError('Cannot generate now.');
          await i.editReply('Finding group picks…');
          const items = await groupPicks(ctx, row.ballot);
          await changeBallot(ctx.db, row.id, (b, current) => {
            if (row.revision !== current.revision)
              throw new BallotError('The group or votes changed. Try again.');
            b.items = items;
            b.phase = 'voting';
          });
        } else if (action === 'timer' || action === 'finish')
          await actOnBallot(ctx.db, row.id, actor, { action });
        else if (action === 'launch') await launchBallot(ctx, row);
        else if (action === 'cancel')
          await changeBallot(ctx.db, row.id, (b) => {
            if (b.phase === 'launched') throw new BallotError('Party already launched.');
            b.phase = 'cancelled';
            b.deadline = null;
          });
      }
      await i.editReply(action === 'vote' ? 'Vote saved.' : 'Party updated.');
    } catch (err) {
      if (!(err instanceof BallotError)) throw err;
      await i.editReply(err.message);
    }
  },
};
