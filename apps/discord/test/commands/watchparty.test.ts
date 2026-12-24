import type { SearchResult } from '@trackt/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  MessageFlags,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import type { BotContext } from '../../src/context.js';
import { choiceLabel, watchparty } from '../../src/commands/watchparty.js';

const base: SearchResult = {
  id: '00000000-0000-4000-8000-000000000001',
  slug: 'x',
  kind: 'movie',
  title: 'The Matrix',
  year: 1999,
  status: 'ended',
  seasonNumber: null,
  coverUrl: null,
  description: null,
};

describe('choiceLabel', () => {
  it('says what kind of thing each choice is', () => {
    expect(choiceLabel(base)).toBe('The Matrix (1999) · Movie');
    expect(
      choiceLabel({ ...base, kind: 'series', title: 'Breaking Bad', year: 2009, seasonNumber: 2 }),
    ).toBe('Breaking Bad (2009) · Season 2');
    expect(choiceLabel({ ...base, kind: 'anime', year: null })).toBe('The Matrix · Anime');
  });

  it("fits Discord's 100-character limit", () => {
    expect(choiceLabel({ ...base, title: 'x'.repeat(200) })).toHaveLength(100);
  });
});

describe('/watchparty create', () => {
  it('acknowledges privately before querying media and edits the reply for invalid choices', async () => {
    const deferReply = vi.fn();
    const editReply = vi.fn();
    const select = vi.fn(() => ({ from: () => ({ where: async () => [] }) }));
    const interaction = {
      inCachedGuild: () => true,
      options: { getSubcommand: () => 'create', getString: () => base.id },
      channel: { isSendable: () => true },
      appPermissions: { has: () => true },
      deferReply,
      editReply,
    } as unknown as ChatInputCommandInteraction;
    await watchparty.execute(interaction, {
      db: { select },
      logger: { info: vi.fn() },
    } as unknown as BotContext);
    expect(deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(deferReply).toHaveBeenCalledBefore(select);
    expect(editReply).toHaveBeenCalledWith('Pick a movie or a season from the list.');
  });
});

it('shares simultaneous autocomplete lookups and retries empty results', async () => {
  const fetchSearch = vi
    .fn()
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(
      Response.json([{ ...base, kind: 'manga' }, { ...base, kind: 'webtoon' }, base]),
    );
  vi.stubGlobal('fetch', fetchSearch);
  try {
    const respond = vi.fn();
    const autocomplete = () =>
      watchparty.autocomplete!(
        {
          options: { getFocused: () => 'matrix' },
          respond,
        } as unknown as AutocompleteInteraction,
        { env: { PORT: 3001 } } as BotContext,
      );
    await Promise.all([autocomplete(), autocomplete()]);
    expect(fetchSearch).toHaveBeenCalledTimes(1);
    expect(fetchSearch).toHaveBeenCalledWith(
      expect.objectContaining({ search: expect.stringContaining('watchable=true') }),
      expect.anything(),
    );
    expect(respond).toHaveBeenCalledTimes(2);
    expect(respond).toHaveBeenCalledWith([]);
    await autocomplete();
    await autocomplete();
    expect(fetchSearch).toHaveBeenCalledTimes(2);
    expect(respond).toHaveBeenLastCalledWith([{ name: choiceLabel(base), value: base.id }]);
  } finally {
    vi.unstubAllGlobals();
  }
});
