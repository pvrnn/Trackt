import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  time,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import type { media } from '@trackt/db';
import type { ComponentHandler } from '../commands/index.js';
import { embeddableUrl } from '../lib/urls.js';
import { TRACKT_COLOR } from '../news/embed.js';
import { formatDuration } from './clock.js';
import { partyAuthor } from './emojis.js';
import { WP_PREFIX, episodeCode } from './render.js';
import { parseStartTime } from './start-time.js';

type Work = Pick<
  typeof media.$inferSelect,
  'id' | 'title' | 'year' | 'kind' | 'seasonNumber' | 'partCount' | 'coverUrl'
>;
export interface Setup {
  id: string;
  owner: string;
  channel: string;
  work: Work;
  minutes: number;
  episodes: ReadonlyMap<number, number>;
  zone: string;
  partNumber: number | null;
  at: Date | null;
  fallbackMinutes: number | null;
}

const drafts = new Map<string, Setup>();
const presets = [0, 15, 30, 60];
const key = (draft: Setup, action: string) => [WP_PREFIX, 'setup', draft.id, action].join(':');

export function beginSetup(
  interaction: ChatInputCommandInteraction<'cached'>,
  work: Work,
  zone: string,
  appUrl: string,
  minutes = 0,
  episodes: ReadonlyMap<number, number> = new Map(),
) {
  const draft: Setup = {
    id: interaction.id,
    owner: interaction.user.id,
    channel: interaction.channelId,
    work,
    minutes,
    episodes,
    zone,
    partNumber: null,
    at: null,
    fallbackMinutes: null,
  };
  drafts.set(draft.id, draft);
  setTimeout(() => drafts.delete(draft.id), 15 * 60_000).unref();
  return preview(draft, appUrl);
}

function preview(draft: Setup, appUrl: string) {
  const { work, at, partNumber, fallbackMinutes } = draft;
  const episodic = work.kind !== 'movie';
  const embed = new EmbedBuilder()
    .setColor(TRACKT_COLOR)
    .setAuthor(partyAuthor())
    .setTitle(work.title.slice(0, 256))
    .setDescription(
      [
        work.year,
        work.seasonNumber !== null ? 'Season ' + work.seasonNumber : null,
        episodic
          ? partNumber
            ? episodeCode(work.seasonNumber, partNumber)
            : 'Choose an episode below'
          : 'Movie',
      ]
        .filter(Boolean)
        .join(' · '),
    )
    .addFields({
      name: 'Starts',
      value: at ? time(at, 'F') + ' (' + time(at, 'R') + ')' : 'Now · when you post',
    });
  const exact = partNumber === null ? undefined : draft.episodes.get(partNumber);
  const minutes = exact ?? (draft.minutes || fallbackMinutes);
  if (minutes)
    embed.addFields({
      name:
        exact || (!episodic && draft.minutes)
          ? 'Runtime'
          : draft.minutes
            ? 'Typical episode'
            : 'Fallback runtime',
      value: formatDuration(minutes * 60_000),
    });
  const cover = embeddableUrl(work.coverUrl, appUrl);
  if (cover) embed.setThumbnail(cover);
  const components: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] = [];
  if (episodic) {
    const count = work.partCount ?? Infinity;
    const menu = new StringSelectMenuBuilder()
      .setCustomId(key(draft, 'episode'))
      .setPlaceholder(partNumber ? 'Episode ' + partNumber : 'Choose an episode');
    for (let i = 1; i <= Math.min(count, count > 25 ? 24 : 25); i++) {
      menu.addOptions({ label: 'Episode ' + i, value: String(i), default: i === partNumber });
    }
    if (count > 25) menu.addOptions({ label: 'Enter episode number…', value: 'other' });
    components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
  }
  const button = (action: string, label: string, style = ButtonStyle.Secondary) =>
    new ButtonBuilder().setCustomId(key(draft, action)).setLabel(label).setStyle(style);
  components.push(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      ...presets.map((m) =>
        button(String(m), m === 0 ? 'Now' : m === 60 ? 'In 1 hour' : 'In ' + m + ' min'),
      ),
      button('custom', 'Custom…'),
    ),
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      button('post', 'Post watch party', ButtonStyle.Success).setDisabled(episodic && !partNumber),
      button('discard', 'Cancel'),
    ),
  );
  return { embeds: [embed], components };
}

function input(id: string, label: string, placeholder: string, required = true) {
  return new LabelBuilder()
    .setLabel(label)
    .setTextInputComponent(
      new TextInputBuilder()
        .setCustomId(id)
        .setStyle(TextInputStyle.Short)
        .setRequired(required)
        .setPlaceholder(placeholder)
        .setMaxLength(40),
    );
}

export async function handleSetup(
  interaction: Parameters<ComponentHandler['handle']>[0],
  appUrl: string,
  publish: (button: ButtonInteraction<'cached'>, draft: Setup) => Promise<void>,
) {
  const [, , id, action] = interaction.customId.split(':');
  const draft = id && drafts.get(id);
  const warn = async (content: string) => {
    await interaction.reply({
      content,
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  };
  if (
    !interaction.inCachedGuild() ||
    !draft ||
    draft.owner !== interaction.user.id ||
    draft.channel !== interaction.channelId
  ) {
    return warn('This setup is unavailable. Run /watchparty create again.');
  }
  const modal = (name: string, title: string) =>
    new ModalBuilder().setTitle(title).setCustomId(key(draft, name));
  const max = draft.work.partCount ?? 2147483647;
  if (interaction.isButton()) {
    if (action === 'discard') {
      drafts.delete(draft.id);
      await interaction.update({ content: 'Watch party discarded.', embeds: [], components: [] });
      return;
    }
    if (action === 'post') {
      if (draft.work.kind !== 'movie' && !draft.partNumber) return warn('Choose an episode first.');
      if (draft.at && draft.at.getTime() < Date.now())
        return warn('That time has passed. Choose another start time.');
      drafts.delete(draft.id);
      await interaction.deferUpdate();
      return publish(interaction, draft);
    }
    if (action === 'custom') {
      await interaction.showModal(
        modal('schedule', 'Schedule watch party').addLabelComponents(
          input(
            'start',
            ('Start time · ' + draft.zone).slice(0, 45),
            '20:30, YYYY-MM-DD HH:mm, or in 45m',
            false,
          ),
          input(
            'duration',
            'Fallback runtime in minutes',
            '1–600 if the runtime is unknown',
            false,
          ),
        ),
      );
      return;
    }
    if (!presets.includes(Number(action))) return warn('Choose a start time.');
    draft.at = action === '0' ? null : new Date(Date.now() + Number(action) * 60000);
  } else if (interaction.isStringSelectMenu() && interaction.values[0] === 'other') {
    await interaction.showModal(
      modal('number', 'Choose an episode').addLabelComponents(
        input('number', 'Episode number', draft.work.partCount ? '1–' + max : 'e.g. 42'),
      ),
    );
    return;
  } else if (interaction.isModalSubmit() && interaction.isFromMessage() && action === 'schedule') {
    const start = interaction.fields.getTextInputValue('start').trim();
    const minutes = interaction.fields.getTextInputValue('duration').trim();
    if (minutes && (!/^\d+$/.test(minutes) || Number(minutes) < 1 || Number(minutes) > 600))
      return warn('Enter a runtime between 1 and 600 minutes.');
    if (start) {
      const parsed = parseStartTime(start, draft.zone, new Date());
      if (!parsed.ok) return warn(parsed.error);
      draft.at = start.toLowerCase() === 'now' ? null : parsed.at;
    }
    if (minutes) draft.fallbackMinutes = Number(minutes);
  } else if (
    interaction.isStringSelectMenu() ||
    (interaction.isModalSubmit() && interaction.isFromMessage())
  ) {
    const value = interaction.isStringSelectMenu()
      ? interaction.values[0]
      : interaction.fields.getTextInputValue('number').trim();
    if (!value || !/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max)
      return warn('Enter a valid episode number for this season.');
    draft.partNumber = Number(value);
  } else return;
  await interaction.update(preview(draft, appUrl));
}
