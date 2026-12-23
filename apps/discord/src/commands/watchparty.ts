import { eq } from 'drizzle-orm';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ButtonInteraction,
  type Client,
} from 'discord.js';
import { z } from 'zod';
import {
  canViewMedia,
  discordGuildSettings,
  discordWatchParty,
  ensureWatchMetadata,
  media,
} from '@trackt/db';
import {
  WATCHABLE_KINDS,
  RsvpResponseSchema,
  SearchResultSchema,
  type SearchResult,
} from '@trackt/shared';
import type { BotContext } from '../context.js';
import { getJson } from '../lib/api.js';
import {
  creditCurrentItem,
  openVoiceChannel,
  refreshAnnouncement,
} from '../watch-party/controller.js';
import { renderParty, WP_PREFIX } from '../watch-party/render.js';
import {
  advanceParty,
  cancelParty,
  endParty,
  runtimeMinutes,
  episodeRuntimes,
  findNextItem,
  loadParty,
  loadPartyView,
  pauseParty,
  resolveDurationSeconds,
  resumeParty,
  setRsvp,
  startParty,
  type PartyRow,
} from '../watch-party/service.js';
import { beginSetup, handleSetup, type Setup } from '../watch-party/setup.js';
import { isTimeZone } from '../watch-party/start-time.js';
import type { Command, ComponentHandler } from './index.js';

/** What the bot needs where a party is announced: post, embed, and open a voice channel. */
const PARTY_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.ManageChannels,
];
const CATALOG_TIMEOUT_MS = 5_000;

// Leave time for Discord's callback even if the instance search stalls.
const AUTOCOMPLETE_TIMEOUT_MS = 2000;
const pendingSearches = new Map<string, Promise<SearchResult[]>>();
const SEARCH_CACHE_MS = 60_000;
const searchCache = new Map<string, { at: number; results: SearchResult[] }>();

async function searchWatchable(ctx: BotContext, query: string): Promise<SearchResult[]> {
  const key = query.toLowerCase();
  const cached = searchCache.get(key);
  if (cached && Date.now() - cached.at < SEARCH_CACHE_MS) return cached.results;
  const pending = pendingSearches.get(key);
  if (pending) return pending;
  const search = getJson(
    ctx.env,
    `search?q=${encodeURIComponent(query)}&watchable=true&limit=20`,
    SearchResultSchema.array(),
    AUTOCOMPLETE_TIMEOUT_MS,
  ).then((results) => (results ?? []).filter((result) => WATCHABLE_KINDS.includes(result.kind)));
  pendingSearches.set(key, search);
  try {
    const watchable = await search;
    if (watchable.length) {
      if (searchCache.size >= 500) searchCache.clear();
      searchCache.set(key, { at: Date.now(), results: watchable });
    }
    return watchable;
  } finally {
    pendingSearches.delete(key);
  }
}

export function choiceLabel(result: SearchResult): string {
  const year = result.year ? ` (${result.year})` : '';
  const detail =
    result.seasonNumber !== null
      ? `Season ${result.seasonNumber}`
      : result.kind === 'movie'
        ? 'Movie'
        : 'Anime';
  return `${result.title}${year} · ${detail}`.slice(0, 100);
}

export const watchparty: Command = {
  data: new SlashCommandBuilder()
    .setName('watchparty')
    .setDescription('Watch a movie or an episode together')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((sub) =>
      sub
        .setName('create')
        .setDescription('Schedule a watch party')
        .addStringOption((option) =>
          option
            .setName('title')
            .setDescription('Movie or season to watch')
            .setAutocomplete(true)
            .setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('timezone')
        .setDescription("Set the server's time zone for start times (Manage Server)")
        .addStringOption((option) =>
          option.setName('zone').setDescription('IANA zone, e.g. Europe/Paris').setRequired(true),
        ),
    )
    .toJSON(),

  async autocomplete(interaction, ctx) {
    const query = interaction.options.getFocused().trim();
    if (query.length < 2) {
      await interaction.respond([]);
      return;
    }
    const results = await searchWatchable(ctx, query);
    await interaction.respond(
      results.slice(0, 10).map((result) => ({ name: choiceLabel(result), value: result.id })),
    );
  },

  async execute(interaction, ctx) {
    const ephemeral = (content: string) =>
      interaction.reply({ content, flags: MessageFlags.Ephemeral });
    if (!interaction.inCachedGuild()) {
      await ephemeral('Run this command in a server where Trackt is connected.');
      return;
    }
    const { db, logger, env } = ctx;

    if (interaction.options.getSubcommand() === 'timezone') {
      if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) {
        await ephemeral('Setting the time zone needs **Manage Server**.');
        return;
      }
      const zone = interaction.options.getString('zone', true).trim();
      if (!isTimeZone(zone)) {
        await ephemeral(`\`${zone}\` isn't a time zone — try one like \`Europe/Paris\`.`);
        return;
      }
      await db
        .insert(discordGuildSettings)
        .values({ guildId: interaction.guildId, timezone: zone })
        .onConflictDoUpdate({ target: discordGuildSettings.guildId, set: { timezone: zone } });
      await ephemeral(`Watch party start times are now read in **${zone}**.`);
      return;
    }

    // Acknowledge before any database or catalog calls can consume Discord's reply window.
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    logger.info(
      { elapsedMs: Date.now() - interaction.createdTimestamp },
      'watch party creation acknowledged',
    );
    const channel = interaction.channel;
    if (!channel?.isSendable() || !interaction.appPermissions.has(PARTY_PERMISSIONS)) {
      await interaction.editReply(
        'I need **View Channel**, **Send Messages**, **Embed Links** and **Manage Channels** here.',
      );
      return;
    }

    const title = interaction.options.getString('title', true).trim();
    let mediaId = title;
    if (!z.uuid().safeParse(title).success && title.length >= 2) {
      const matches = (await searchWatchable(ctx, title)).filter(
        (result) => result.title.toLowerCase() === title.toLowerCase(),
      );
      if (matches.length === 1) mediaId = matches[0]!.id;
    }
    const [work] = z.uuid().safeParse(mediaId).success
      ? await db.select().from(media).where(eq(media.id, mediaId))
      : [];
    if (
      !work ||
      !canViewMedia(work) ||
      !WATCHABLE_KINDS.includes(work.kind) ||
      (work.kind !== 'movie' && work.partCount === 0)
    ) {
      await interaction.editReply('Pick a movie or a season from the list.');
      return;
    }

    if (env.CATALOG_URL && (work.kind !== 'movie' || !runtimeMinutes(work))) {
      try {
        await ensureWatchMetadata(db, env.CATALOG_URL, work.id, { timeoutMs: CATALOG_TIMEOUT_MS });
      } catch (error) {
        logger.warn({ err: error, media: work.id }, 'could not fetch runtimes from the catalog');
      }
    }

    const episodes =
      work.kind === 'movie' ? new Map<number, number>() : await episodeRuntimes(db, work.id);
    const minutes =
      runtimeMinutes(work) ?? ((await resolveDurationSeconds(db, work.id, null, null)) ?? 0) / 60;
    const [settings] = await db
      .select({ timezone: discordGuildSettings.timezone })
      .from(discordGuildSettings)
      .where(eq(discordGuildSettings.guildId, interaction.guildId));
    const zone = settings?.timezone ?? 'UTC';
    await interaction.editReply(
      beginSetup(interaction, work, zone, env.APP_URL, minutes, episodes),
    );
  },
};

async function publishParty(
  interaction: ButtonInteraction<'cached'>,
  ctx: BotContext,
  draft: Setup,
) {
  const { db, env } = ctx;
  const { partNumber, fallbackMinutes } = draft;
  const channel = interaction.channel;
  const finish = async (content: string) => {
    await interaction.editReply({ content, embeds: [], components: [] });
  };
  if (!channel?.isSendable() || !interaction.appPermissions.has(PARTY_PERMISSIONS))
    return finish('I no longer have permission to post here.');
  const [work] = await db.select().from(media).where(eq(media.id, draft.work.id));
  if (
    !work ||
    !canViewMedia(work) ||
    work.kind !== draft.work.kind ||
    (partNumber !== null && work.partCount !== null && partNumber > work.partCount)
  ) {
    return finish('This selection is no longer available. Run /watchparty create again.');
  }
  const durationSeconds = await resolveDurationSeconds(db, work.id, partNumber, fallbackMinutes);

  const [row] = await db
    .insert(discordWatchParty)
    .values({
      guildId: interaction.guildId,
      channelId: channel.id,
      hostDiscordId: interaction.user.id,
      mediaId: work.id,
      partNumber,
      scheduledAt: draft.at ?? new Date(),
      fallbackMinutes,
      durationSeconds,
    })
    .returning();
  await setRsvp(db, row!, interaction.user.id, 'going');
  const view = await loadPartyView(db, row!);
  const message = await channel.send(renderParty(view!, env.APP_URL, new Date()));
  await db
    .update(discordWatchParty)
    .set({ messageId: message.id, renderedAt: new Date() })
    .where(eq(discordWatchParty.id, row!.id));

  await finish(
    'Watch party posted: ' +
      message.url +
      (durationSeconds === null ? '\nRuntime unknown. Press End when you finish.' : ''),
  );
}

function canRun(interaction: ButtonInteraction, row: PartyRow): boolean {
  return (
    interaction.user.id === row.hostDiscordId ||
    (interaction.memberPermissions?.has(PermissionFlagsBits.ManageEvents) ?? false)
  );
}

async function updateFrom(interaction: ButtonInteraction, ctx: BotContext, id: string) {
  const row = await loadParty(ctx.db, id);
  const view = row && (await loadPartyView(ctx.db, row));
  if (view)
    await interaction.editReply(
      renderParty(
        view,
        ctx.env.APP_URL,
        new Date(),
        interaction.appPermissions?.has(PermissionFlagsBits.AttachFiles) ?? false,
      ),
    );
}

async function goToNext(client: Client, ctx: BotContext, row: PartyRow): Promise<boolean> {
  const [work] = await ctx.db.select().from(media).where(eq(media.id, row.mediaId));
  const next = work && (await findNextItem(ctx.db, work, row.partNumber));
  if (!next) return false;
  await creditCurrentItem(client, ctx, row);
  if (next.mediaId !== row.mediaId && ctx.env.CATALOG_URL) {
    await ensureWatchMetadata(ctx.db, ctx.env.CATALOG_URL, next.mediaId, {
      timeoutMs: CATALOG_TIMEOUT_MS,
    }).catch((error: unknown) =>
      ctx.logger.warn({ err: error, media: next.mediaId }, 'could not fetch runtimes'),
    );
  }
  const duration = await resolveDurationSeconds(
    ctx.db,
    next.mediaId,
    next.partNumber,
    row.fallbackMinutes,
  );
  return (await advanceParty(ctx.db, row, next, duration, new Date())) !== null;
}

export const watchpartyComponents: ComponentHandler = {
  prefix: WP_PREFIX,
  async handle(interaction, ctx) {
    if (interaction.customId.startsWith(WP_PREFIX + ':setup:')) {
      return handleSetup(interaction, ctx.env.APP_URL, (button, draft) =>
        publishParty(button, ctx, draft),
      );
    }
    if (!interaction.isButton()) return;
    const [, action, id, arg] = interaction.customId.split(':');
    const row = id ? await loadParty(ctx.db, id) : null;
    if (
      !action ||
      !row ||
      row.guildId !== interaction.guildId ||
      row.channelId !== interaction.channelId
    ) {
      await interaction.reply({
        content: 'This watch party no longer exists.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (action === 'rsvp') {
      const response = RsvpResponseSchema.safeParse(arg);
      if (!response.success) return;
      await interaction.deferUpdate();
      await setRsvp(ctx.db, row, interaction.user.id, response.data);
      await updateFrom(interaction, ctx, row.id);
      return;
    }

    if (!canRun(interaction, row)) {
      await interaction.reply({
        content: `Only <@${row.hostDiscordId}> (or someone with **Manage Events**) can do that.`,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
      return;
    }

    const now = new Date();
    const client = interaction.client;
    switch (action) {
      case 'start': {
        await interaction.deferUpdate();
        const duration =
          row.durationSeconds ??
          (await resolveDurationSeconds(ctx.db, row.mediaId, row.partNumber, row.fallbackMinutes));
        const started = await startParty(ctx.db, row.id, now, duration);
        if (started && !started.voiceChannelId) await openVoiceChannel(client, ctx, started);
        await updateFrom(interaction, ctx, row.id);
        return;
      }
      case 'pause':
      case 'resume':
        await interaction.deferUpdate();
        await (action === 'pause' ? pauseParty : resumeParty)(ctx.db, row.id, now);
        await updateFrom(interaction, ctx, row.id);
        return;
      case 'cancel':
        await interaction.deferUpdate();
        await cancelParty(ctx.db, row.id, now);
        await updateFrom(interaction, ctx, row.id);
        return;
      case 'next':
        await interaction.deferUpdate();
        if (!(await goToNext(client, ctx, row))) {
          await interaction.followUp({
            content: 'There is no next episode on Trackt yet.',
            flags: MessageFlags.Ephemeral,
          });
        }
        await updateFrom(interaction, ctx, row.id);
        return;
      case 'end':
        await interaction.reply({
          content:
            'Mark this item watched for linked participants who joined and are still in voice?',
          components: [
            new ActionRowBuilder<ButtonBuilder>().addComponents(
              new ButtonBuilder()
                .setCustomId(`${WP_PREFIX}:end-credit:${row.id}:${row.itemStartedAt?.getTime()}`)
                .setLabel('Finished — mark watched')
                .setStyle(ButtonStyle.Success),
              new ButtonBuilder()
                .setCustomId(`${WP_PREFIX}:end-stop:${row.id}:${row.itemStartedAt?.getTime()}`)
                .setLabel('Stop without marking')
                .setStyle(ButtonStyle.Secondary),
            ),
          ],
          flags: MessageFlags.Ephemeral,
        });
        return;
      case 'end-credit':
      case 'end-stop':
        if (row.status !== 'live' || arg !== String(row.itemStartedAt?.getTime())) {
          await interaction.update({
            content: 'This confirmation expired. Use the current watch party controls.',
            components: [],
          });
          return;
        }
        await interaction.update({ content: 'Ending the watch party…', components: [] });
        if (action === 'end-credit') await creditCurrentItem(client, ctx, row);
        await endParty(ctx.db, row.id, now);
        await refreshAnnouncement(client, ctx, row.id);
        await interaction.editReply({ content: 'Watch party ended.' });
        return;
    }
  },
};
