import { and, eq, isNull } from 'drizzle-orm';
import {
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  SlashCommandBuilder,
} from 'discord.js';
import { discordLink, refreshPartyLinks, issueLinkCode } from '@trackt/db';
import type { BotContext } from '../context.js';
import { findLinkedUser } from '../linking.js';
import { instanceUrl } from '../lib/urls.js';
import type { Command, ComponentHandler } from './index.js';

const PREFIX = 'link';

/**
 * The code only ever appears in an ephemeral reply to the Discord user it was
 * issued for: that is the Discord half of the proof, and the signed-in
 * redemption on the web is the Trackt half.
 */
async function connectAccount(
  interaction: ChatInputCommandInteraction | ButtonInteraction,
  { db, env }: BotContext,
) {
  const linked = await findLinkedUser(db, interaction.user.id);
  if (linked) {
    const [login] = await db
      .select({ id: discordLink.oauthAccountId })
      .from(discordLink)
      .where(eq(discordLink.userId, linked.userId));
    if (login?.id) {
      await interaction.reply({
        content: `You're signed in with Discord as **@${linked.username}**. Manage this login from your Trackt profile.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await interaction.reply({
      content: `You're linked to Trackt account **@${linked.username}**.`,
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`${PREFIX}:unlink`)
            .setLabel('Unlink')
            .setStyle(ButtonStyle.Danger),
        ),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const { code, expiresAt } = await issueLinkCode(db, {
    discordUserId: interaction.user.id,
    discordUsername: interaction.user.username,
  });
  const url = instanceUrl(`/link/discord?code=${code}`, env.APP_URL);
  await interaction.reply({
    content: `Open this link while signed in to Trackt to finish linking. It works once and expires <t:${Math.floor(expiresAt.getTime() / 1000)}:R>. Don't share it.`,
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setLabel('Link on Trackt').setStyle(ButtonStyle.Link).setURL(url),
      ),
    ],
    flags: MessageFlags.Ephemeral,
  });
}

export const connect: Command = {
  data: new SlashCommandBuilder()
    .setName('connect')
    .setDescription('Connect Trackt to sync your watch parties or check your connection')
    .toJSON(),
  execute: connectAccount,
};

export const link: Command = {
  data: { ...connect.data, name: 'link', description: 'Alias for /connect' },
  execute: connectAccount,
};

async function removeLink(db: Parameters<Command['execute']>[1]['db'], discordUserId: string) {
  return db.transaction(async (tx) => {
    const removed = await tx
      .delete(discordLink)
      .where(and(eq(discordLink.discordUserId, discordUserId), isNull(discordLink.oauthAccountId)))
      .returning({ userId: discordLink.userId });
    if (removed.length) await refreshPartyLinks(tx, [discordUserId]);
    return removed.length > 0;
  });
}

export const unlink: Command = {
  data: new SlashCommandBuilder()
    .setName('unlink')
    .setDescription('Unlink your Discord account from Trackt')
    .toJSON(),
  async execute(interaction, { db }) {
    const removed = await removeLink(db, interaction.user.id);
    await interaction.reply({
      content: removed
        ? 'Unlinked from Trackt.'
        : 'No bot-only link found. Manage Discord login from your Trackt profile.',
      flags: MessageFlags.Ephemeral,
    });
  },
};

export const linkComponents: ComponentHandler = {
  prefix: PREFIX,
  async handle(interaction, ctx) {
    if (interaction.isButton() && interaction.customId === 'link:connect')
      return connectAccount(interaction, ctx);
    const { db } = ctx;
    if (!interaction.isButton() || interaction.customId !== `${PREFIX}:unlink`) return;
    const removed = await removeLink(db, interaction.user.id);
    await interaction.update({
      content: removed
        ? 'Unlinked from Trackt.'
        : 'No bot-only link found. Check /connect for your current status.',
      components: [],
    });
  },
};
