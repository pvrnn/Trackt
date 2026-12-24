import { describe, expect, it, vi } from 'vitest';
import { beginSetup, handleSetup } from '../../src/watch-party/setup.js';
import { watchparty } from '../../src/commands/watchparty.js';

const url = 'https://example.com';
function setup(kind: 'movie' | 'series', partCount: number | null = null) {
  const origin = { id: '123', user: { id: 'host' }, channelId: 'test', inCachedGuild: () => true };
  const preview = beginSetup(
    origin as Parameters<typeof beginSetup>[0],
    {
      id: 'work',
      kind,
      title: 'Example',
      year: 2026,
      coverUrl: null,
      partCount,
      seasonNumber: kind === 'movie' ? null : 2,
    },
    'Europe/Paris',
    url,
    kind === 'movie' ? 164 : 42,
    new Map([[3, 58]]),
  );
  const publish = vi.fn();
  const update = vi.fn();
  const reply = vi.fn();
  const showModal = vi.fn();
  const click = (action: string, fields: Record<string, string> = {}, user = 'host') =>
    handleSetup(
      {
        ...origin,
        user: { id: user },
        customId: 'wp:setup:123:' + action,
        update,
        reply,
        showModal,
        deferUpdate: vi.fn(),
        isButton: () => action !== 'episode' && !Object.keys(fields).length,
        isStringSelectMenu: () => action === 'episode',
        isModalSubmit: () => true,
        isFromMessage: () => true,
        values: [fields.episode],
        fields: { getTextInputValue: (key: string) => fields[key] },
      } as unknown as Parameters<typeof handleSetup>[0],
      url,
      publish,
    );
  return { preview, click, publish, update, reply, showModal };
}
describe('watch party setup', () => {
  it('requests only a title in the command', () => {
    expect(watchparty.data.options?.[0]).toMatchObject({
      name: 'create',
      options: [{ name: 'title', required: true, autocomplete: true }],
    });
  });
  it('shows the chosen season before asking for the episode and posts only once', async () => {
    const { preview, click, publish, update } = setup('series', 12);
    expect(preview.embeds[0]?.toJSON().description).toContain('Season 2');
    expect(preview.components[0]?.toJSON().components[0]).toMatchObject({
      type: 3,
      options: expect.any(Array),
    });
    expect(preview.components[2]?.toJSON().components[0]).toMatchObject({ disabled: true });
    await click('post');
    expect(publish).not.toHaveBeenCalled();
    await click('episode', { episode: '3' });
    await click('30');
    const embed = update.mock.lastCall?.[0].embeds[0].toJSON();
    expect(embed.description).toContain('S2E3');
    expect(preview.embeds[0]?.toJSON().fields?.[1]).toMatchObject({
      name: 'Typical episode',
      value: '42m',
    });
    expect(embed.fields[1]).toMatchObject({ name: 'Runtime', value: '58m' });
    expect(embed.fields[0].value).toMatch(/^<t:\d+:F> \(<t:\d+:R>\)$/);
    await Promise.all([click('post'), click('post')]);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ partNumber: 3, at: expect.any(Date) }),
    );
  });
  it('supports long seasons without overflowing the Discord menu', async () => {
    const { preview, click, publish, showModal, reply } = setup('series', 100);
    expect(preview.components[0]?.toJSON().components[0]).toHaveProperty('options.length', 25);
    await click('episode', { episode: 'other' });
    expect(showModal.mock.lastCall?.[0].toJSON().components).toHaveLength(1);
    await click('number', { number: '101' });
    expect(reply).toHaveBeenCalledOnce();
    await click('number', { number: '85' });
    await click('post');
    expect(publish.mock.lastCall?.[1].partNumber).toBe(85);
  });
  it('skips episodes for movies and interprets custom time in the server zone', async () => {
    const { preview, click, publish, showModal } = setup('movie');
    expect(preview.components).toHaveLength(2);
    expect(preview.embeds[0]?.toJSON().fields?.[1]).toMatchObject({
      name: 'Runtime',
      value: '2h 44m',
    });
    await click('custom');
    expect(showModal.mock.lastCall?.[0].toJSON().components).toHaveLength(2);
    await click('schedule', { start: '2099-01-02 20:30', duration: '95' });
    await click('post');
    expect(publish.mock.lastCall?.[1]).toMatchObject({
      partNumber: null,
      at: new Date('2099-01-02T19:30:00Z'),
      fallbackMinutes: 95,
    });
  });
  it('rejects other users and discarded drafts', async () => {
    const { click, publish, reply } = setup('movie');
    await click('post', {}, 'guest');
    await click('discard');
    await click('post');
    expect(reply).toHaveBeenCalledTimes(2);
    expect(publish).not.toHaveBeenCalled();
  });
});
