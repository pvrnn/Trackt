import { setPartyEmojis } from '../../src/watch-party/emojis.js';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { renderParty, itemLabel, type PartyView } from '../../src/watch-party/render.js';

const now = new Date('2026-09-30T20:30:00Z');
const ID = '00000000-0000-4000-8000-000000000001';

function view(overrides: Partial<PartyView> = {}): PartyView {
  return {
    id: ID,
    status: 'scheduled',
    hostDiscordId: '111',
    scheduledAt: new Date('2026-09-30T21:00:00Z'),
    endedAt: null,
    voiceChannelId: null,
    clock: { itemStartedAt: null, pausedAt: null, pausedMs: 0 },
    durationSeconds: 47 * 60,
    media: {
      title: 'Breaking Bad',
      slug: 'breaking-bad-2008',
      kind: 'series',
      year: 2008,
      seasonNumber: 1,
      coverUrl: 'https://image.tmdb.org/t/p/w500/bb.jpg',
    },
    partNumber: 3,
    partTitle: "...And the Bag's in the River",
    rsvps: [
      { discordUserId: '201', response: 'going' },
      { discordUserId: '202', response: 'maybe' },
      { discordUserId: '203', response: 'declined' },
    ],
    hasNext: true,
    ...overrides,
  };
}

function customIds(rendered: ReturnType<typeof renderParty>): string[] {
  return rendered.components.flatMap((row) =>
    row.toJSON().components.map((c) => ('custom_id' in c ? c.custom_id : '')),
  );
}

describe('itemLabel', () => {
  it('names episodes by season and number', () => {
    expect(itemLabel(view())).toBe("S1E3 · ...And the Bag's in the River");
    expect(itemLabel(view({ partTitle: null }))).toBe('S1E3');
    expect(itemLabel(view({ partNumber: null }))).toBe('Breaking Bad');
  });
});

describe('renderParty', () => {
  it('uses the installed application icons and falls back individually', () => {
    const iconURL = 'https://cdn.discordapp.com/emojis/123.png';
    setPartyEmojis([
      { name: 'trackt_party', imageURL: () => iconURL },
      { name: 'trackt_going', imageURL: () => iconURL, toString: () => '<:trackt_going:123>' },
    ]);
    try {
      const embed = renderParty(view(), 'https://trackt.example', now).embeds[0]!.toJSON();
      expect(embed.author?.icon_url).toBe(iconURL);
      expect(embed.fields?.[0]?.name).toBe('<:trackt_going:123> Going (1)');
      expect(embed.fields?.[1]?.name).toBe('🤔 Maybe (1)');
    } finally {
      setPartyEmojis([]);
    }
  });

  it('announces a scheduled party with RSVPs and host controls', () => {
    const rendered = renderParty(view(), 'https://trackt.example', now);
    const embed = rendered.embeds[0]!.toJSON();
    expect(embed.url).toBe('https://trackt.example/media/breaking-bad-2008');
    expect(embed.description).toContain('Runtime · **47m**');
    expect(embed.description).toContain('Starts <t:1790802000:F>');
    expect(embed.fields?.map((f) => [f.name, f.value])).toEqual([
      ['✅ Going (1)', '<@201>'],
      ['🤔 Maybe (1)', '<@202>'],
      ['❌ Declined', '1'],
    ]);
    expect(customIds(rendered)).toEqual([
      `wp:rsvp:${ID}:going`,
      `wp:rsvp:${ID}:maybe`,
      `wp:rsvp:${ID}:declined`,
      'link:connect',
      `wp:start:${ID}`,
      `wp:cancel:${ID}`,
    ]);
  });

  it('attaches a prism bar for a feature film or falls back to text without Attach Files', () => {
    const movie = view({
      status: 'live',
      partNumber: null,
      durationSeconds: 164 * 60,
      clock: { itemStartedAt: new Date('2026-09-30T18:55:00Z'), pausedAt: null, pausedMs: 0 },
    });
    const rendered = renderParty(movie, 'https://trackt.example', now);
    expect(rendered.embeds[0]!.toJSON().fields?.at(-1)?.value).toContain('1h 35m / 2h 44m');
    expect(rendered.embeds[0]!.toJSON().image?.url).toBe('attachment://progress.png');
    const { width, height, data } = PNG.sync.read(rendered.files[0]!.attachment);
    const pixel = (x: number) => data.readUInt32BE(((width * height) / 2 + x) * 4);
    expect(pixel(24)).toBe(0xd9a441ff);
    expect(pixel(288)).toBe(0xd96bb0ff);
    expect(pixel(552)).toBe(0xffffffff);
    expect(pixel(800)).toBe(0x4b4656ff);
    const text = renderParty(movie, 'https://trackt.example', now, false);
    expect(text.files).toHaveLength(0);
    expect(text.embeds[0]!.toJSON().fields?.at(-1)?.value).toContain('▰');
  });

  it('omits empty RSVP groups and keeps the timer immediately above the bar', () => {
    const party = view({ status: 'live', rsvps: [{ response: 'going', discordUserId: '201' }] });
    const embed = renderParty(party, 'https://trackt.example', now).embeds[0]!.toJSON();
    expect(embed.fields?.map((field) => field.value)).toEqual(['<@201>', '▶️ Live · 0m / 47m']);
    expect(embed.image?.url).toBe('attachment://progress.png');
  });

  it('shows progress and when a live item ends', () => {
    const rendered = renderParty(
      view({
        status: 'live',
        voiceChannelId: '999',
        clock: { itemStartedAt: new Date('2026-09-30T20:00:00Z'), pausedAt: null, pausedMs: 0 },
      }),
      'https://trackt.example',
      now,
    );
    const description = rendered.embeds[0]!.toJSON().description!;
    expect(description).not.toContain('Live');
    expect(rendered.embeds[0]!.toJSON().fields?.at(-1)?.value).toBe('▶️ Live · 30m / 47m');
    expect(description).toContain('Ends <t:1790801220:R>');
    expect(description).toContain('🔊 Join <#999>');
    expect(customIds(rendered).slice(4)).toEqual([
      `wp:pause:${ID}`,
      `wp:next:${ID}`,
      `wp:end:${ID}`,
    ]);
  });

  it('says so once the item has run its length', () => {
    const rendered = renderParty(
      view({
        status: 'live',
        clock: { itemStartedAt: new Date('2026-09-30T19:00:00Z'), pausedAt: null, pausedMs: 0 },
      }),
      'https://trackt.example',
      now,
    );
    expect(rendered.embeds[0]!.toJSON().fields?.at(-1)?.value).toContain('47m / 47m');
    expect(rendered.embeds[0]!.toJSON().description).toContain(
      'the host can start the next episode',
    );
  });

  it('copes without a runtime', () => {
    const rendered = renderParty(
      view({
        status: 'live',
        durationSeconds: null,
        clock: { itemStartedAt: new Date('2026-09-30T20:00:00Z'), pausedAt: null, pausedMs: 0 },
      }),
      'https://trackt.example',
      now,
    );
    expect(rendered.embeds[0]!.toJSON().description).toContain('30m in · runtime unknown');
  });

  it('offers Resume while paused, and no Next for a movie', () => {
    const rendered = renderParty(
      view({
        status: 'live',
        partNumber: null,
        media: { ...view().media, kind: 'movie' },
        clock: {
          itemStartedAt: new Date('2026-09-30T20:00:00Z'),
          pausedAt: new Date('2026-09-30T20:10:00Z'),
          pausedMs: 0,
        },
      }),
      'https://trackt.example',
      now,
    );
    expect(rendered.embeds[0]!.toJSON().fields?.at(-1)?.value).toContain('⏸ Paused · 10m / 47m');
    expect(customIds(rendered).slice(4)).toEqual([`wp:resume:${ID}`, `wp:end:${ID}`]);
  });

  it('drops every control once over', () => {
    const rendered = renderParty(view({ status: 'ended', endedAt: now }), 'https://t.example', now);
    expect(rendered.components).toEqual([]);
    expect(rendered.attachments).toEqual([]);
    expect(rendered.files).toEqual([]);
  });
});
