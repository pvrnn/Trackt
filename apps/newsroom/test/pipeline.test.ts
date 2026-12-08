import { describe, expect, it } from 'vitest';
import type { LlmClient, LlmJsonRequest, LlmResult } from '@trackt/llm';
import type {
  CatalogSearchHit,
  NewsAdminArticle,
  NewsDraft,
  NewsSource,
  NewsSourceItem,
  NewsSteamGame,
} from '@trackt/shared';
import type { CatalogAdmin } from '../src/catalog-admin-client.js';
import type { RunConfig, RunContext } from '../src/context.js';
import { createPromptSet } from '../src/prompts.js';
import type { StepTrace } from '../src/record.js';
import { runOnce } from '../src/run.js';
import { STEAM_NEWS_URL } from '../src/sources/steam.js';
import { foldTitle } from '../src/text.js';
import type { Web, WebResponse } from '../src/web.js';

const NOW = new Date('2026-12-08T12:00:00.000Z');
const SERIES_S2 = '11111111-1111-5111-8111-111111111112';
const GAME = '22222222-2222-5222-8222-222222222222';

function media(overrides: Partial<CatalogSearchHit>): CatalogSearchHit {
  return {
    id: crypto.randomUUID(),
    kind: 'series',
    title: 'Neon Harbor',
    synonyms: [],
    year: 2024,
    status: 'airing',
    genres: [],
    partCount: 10,
    seasonNumber: 1,
    externalIds: {},
    metadata: {},
    description: null,
    coverUrl: null,
    bannerUrl: null,
    rank: 1,
    ...overrides,
  };
}

const CATALOG: CatalogSearchHit[] = [
  media({ seasonNumber: 1 }),
  media({ id: SERIES_S2, seasonNumber: 2, year: 2025, bannerUrl: 'https://img.test/neon-s2.jpg' }),
  media({
    id: GAME,
    kind: 'game',
    title: 'Starfall Tactics',
    seasonNumber: null,
    coverUrl: 'https://img.test/starfall.jpg',
  }),
];
const GAMES: NewsSteamGame[] = [{ mediaId: GAME, title: 'Starfall Tactics', appId: 4242 }];

function fakeCatalog() {
  const sources: NewsSource[] = [];
  const items = new Map<string, NewsSourceItem>();
  const drafts: NewsDraft[] = [];
  const key = (sourceId: string, guid: string) => `${sourceId}|${guid}`;
  const admin: CatalogAdmin = {
    async listSources() {
      return sources;
    },
    async registerSource(input) {
      const source: NewsSource = {
        id: crypto.randomUUID(),
        homepageUrl: null,
        kinds: [],
        enabled: true,
        etag: null,
        lastModified: null,
        lastPolledAt: null,
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
        ...input,
      };
      sources.push(source);
      return source;
    },
    async updateSource(id, patch) {
      const source = sources.find((entry) => entry.id === id)!;
      Object.assign(source, patch);
      return source;
    },
    async addItems(list) {
      const created: NewsSourceItem[] = [];
      for (const input of list) {
        if (items.has(key(input.sourceId, input.guid))) continue;
        const item: NewsSourceItem = {
          ...input,
          content: input.content ?? null,
          publishedAt: input.publishedAt ?? null,
          status: 'pending',
          articleId: null,
          seenAt: NOW.toISOString(),
        };
        items.set(key(input.sourceId, input.guid), item);
        created.push(item);
      }
      return created;
    },
    async listItems(status, limit) {
      return [...items.values()].filter((item) => item.status === status).slice(0, limit);
    },
    async setItemStatus(refs, status) {
      let updated = 0;
      for (const ref of refs) {
        const item = items.get(key(ref.sourceId, ref.guid));
        if (item && item.status !== 'used') {
          item.status = status;
          updated += 1;
        }
      }
      return updated;
    },
    async createDraft(draft) {
      drafts.push(draft);
      const id = crypto.randomUUID();
      for (const ref of draft.sourceItemIds) {
        const item = items.get(key(ref.sourceId, ref.guid))!;
        item.status = 'used';
        item.articleId = id;
      }
      return { id, slug: 'x', title: draft.title } as NewsAdminArticle;
    },
    async steamGames() {
      return GAMES;
    },
    async search({ q, kind }) {
      return CATALOG.filter(
        (hit) => hit.kind === kind && foldTitle(hit.title).includes(foldTitle(q)),
      );
    },
  };
  return { admin, sources, items, drafts };
}

const longText = (topic: string) =>
  Array.from(
    { length: 6 },
    (_, n) =>
      `Paragraph ${n + 1} about ${topic}: the studio described production plans, the returning cast and the schedule for the coming year in some detail, and answered questions from the press.`,
  ).join(' ');

const PAGE = `<!doctype html><html><head><title>Neon Harbor</title></head><body>
  <nav>Menu</nav><article><h1>Neon Harbor renewed</h1>
  ${longText('the renewal')
    .split('. ')
    .map((sentence) => `<p>${sentence}.</p>`)
    .join('')}
  </article><footer>Footer</footer></body></html>`;

function rss(items: { title: string; link: string; description: string; date: string }[]): string {
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>Feed</title>${items
    .map(
      (item) =>
        `<item><title>${item.title}</title><link>${item.link}</link><guid>${item.link}</guid><pubDate>${item.date}</pubDate><description>${item.description}</description></item>`,
    )
    .join('')}</channel></rss>`;
}

const RESPONSES: Record<string, WebResponse> = {
  'https://wire.test/feed.xml': {
    status: 200,
    headers: new Headers({ etag: '"v1"' }),
    text: rss([
      {
        title: 'Neon Harbor Renewed For Season 3',
        link: 'https://wire.test/neon-harbor-renewed',
        description: 'The drama returns.',
        date: 'Mon, 07 Dec 2026 20:00:00 +0000',
      },
      {
        title: 'Quiz: Which Harbor Character Are You?',
        link: 'https://wire.test/quiz',
        description: 'Take the quiz.',
        date: 'Mon, 07 Dec 2026 18:00:00 +0000',
      },
    ]),
  },
  'https://daily.test/feed.xml': {
    status: 200,
    headers: new Headers(),
    text: rss([
      {
        title: 'Neon Harbor gets a third season',
        link: 'https://daily.test/neon-third-season',
        description: longText('the third season'),
        date: 'Mon, 07 Dec 2026 21:00:00 +0000',
      },
    ]),
  },
  'https://wire.test/neon-harbor-renewed': { status: 200, headers: new Headers(), text: PAGE },
};

function steamResponse(): WebResponse {
  return {
    status: 200,
    headers: new Headers(),
    text: JSON.stringify({
      appnews: {
        newsitems: [
          {
            gid: '9001',
            title: 'Starfall Tactics: The Void Expansion launches December 10',
            url: 'https://steamstore-a.akamaihd.net/news/externalpost/9001',
            contents: `[h2]The Void[/h2]${longText('the expansion')}`,
            feedname: 'steam_community_announcements',
            date: Math.floor(Date.parse('2026-12-07T09:00:00Z') / 1000),
          },
          {
            gid: '8000',
            title: 'Patch 1.0',
            url: 'https://steamstore-a.akamaihd.net/news/externalpost/8000',
            contents: 'Old patch notes.',
            feedname: 'steam_community_announcements',
            date: Math.floor(Date.parse('2026-10-01T09:00:00Z') / 1000),
          },
        ],
      },
    }),
  };
}

function fakeWeb(requests: string[]): Web {
  return {
    async get(url) {
      requests.push(url);
      if (url.startsWith(STEAM_NEWS_URL)) return steamResponse();
      return RESPONSES[url] ?? { status: 404, headers: new Headers(), text: '' };
    },
    async allowed() {
      return true;
    },
  };
}

interface StoryInput {
  n: number;
  headline: string;
}

/** A model that answers from the input alone. `copyTitle` makes every draft fail its checks. */
function fakeLlm(options: { copyTitle?: boolean } = {}) {
  const calls: string[] = [];
  const llm: LlmClient = {
    async complete() {
      throw new Error('not used');
    },
    async completeJson<T>(req: LlmJsonRequest<T>): Promise<LlmResult<T>> {
      calls.push(req.schemaName);
      const input = JSON.parse(req.user.split('\n\nYour previous draft')[0]!) as unknown;
      let value: unknown;
      if (req.schemaName === 'Stories') {
        const entries = input as StoryInput[];
        const neon = entries.filter((entry) => /neon harbor/i.test(entry.headline));
        const quiz = entries.filter((entry) => /quiz/i.test(entry.headline));
        const starfall = entries.filter((entry) => /starfall/i.test(entry.headline));
        value = {
          stories: [
            ...(neon.length
              ? [
                  {
                    items: neon.map((entry) => entry.n),
                    newsworthy: true,
                    importance: 4,
                    topic: 'renewal',
                    kinds: ['series'],
                    works: [
                      {
                        title: 'Neon Harbor',
                        kind: 'series',
                        year: null,
                        seasonNumber: null,
                        role: 'subject',
                      },
                    ],
                    reason: 'renewal',
                  },
                ]
              : []),
            ...(quiz.length
              ? [
                  {
                    items: quiz.map((e) => e.n),
                    newsworthy: false,
                    importance: 1,
                    topic: 'general',
                    kinds: [],
                    works: [],
                    reason: 'quiz',
                  },
                ]
              : []),
            ...(starfall.length
              ? [
                  {
                    items: starfall.map((e) => e.n),
                    newsworthy: true,
                    importance: 4,
                    topic: 'announcement',
                    kinds: ['game'],
                    works: [],
                    reason: 'expansion',
                  },
                ]
              : []),
          ],
        };
      } else {
        const story = input as { sources: { headline: string }[]; topic: string };
        value = {
          title: options.copyTitle
            ? story.sources[0]!.headline
            : `Fresh take on ${story.sources[0]!.headline.slice(0, 40)}`,
          dek: 'A short summary of what changed and when it happens.',
          body: Array.from(
            { length: 9 },
            () => 'The studio confirmed the news this week, according to the outlet.',
          ).join(' '),
          topic: story.topic,
          kinds: [],
        };
      }
      return {
        value: req.schema.parse(value),
        usage: { inputTokens: 10, outputTokens: 5 },
        model: 'fake',
      };
    },
  };
  return { llm, calls };
}

const CONFIG: RunConfig = {
  dryRun: false,
  maxStoriesPerRun: 10,
  minImportance: 4,
  maxItemAgeDays: 7,
  steamIntervalHours: 6,
  steamMinRatingCount: 500,
  steamFromYear: 2026,
};

const silent = { debug() {}, info() {}, warn() {}, error() {} };

async function setup(options: { config?: Partial<RunConfig>; copyTitle?: boolean } = {}) {
  const catalog = fakeCatalog();
  await catalog.admin.registerSource({
    name: 'Wire',
    feedUrl: 'https://wire.test/feed.xml',
    kinds: ['series'],
  });
  await catalog.admin.registerSource({
    name: 'Daily',
    feedUrl: 'https://daily.test/feed.xml',
    kinds: ['series'],
  });
  await catalog.admin.registerSource({ name: 'Steam', feedUrl: STEAM_NEWS_URL, kinds: ['game'] });
  const requests: string[] = [];
  const model = fakeLlm({ copyTitle: options.copyTitle });
  const traces: StepTrace[] = [];
  const ctx: RunContext = {
    config: { ...CONFIG, ...options.config },
    admin: catalog.admin,
    web: fakeWeb(requests),
    llm: model.llm,
    model: 'fake-model',
    prompts: createPromptSet([
      {
        step: 'cluster',
        id: 'default',
        models: ['*'],
        instruction: 'Sort.',
        demos: [],
        provenance: { kind: 'hand', createdAt: 'x' },
      },
      {
        step: 'write',
        id: 'default',
        models: ['*'],
        instruction: 'Write.',
        demos: [],
        provenance: { kind: 'hand', createdAt: 'x' },
      },
    ]),
    recorder: { record: async (trace) => void traces.push(trace) },
    log: silent,
    now: () => NOW,
    runId: 'test-run',
  };
  return { ctx, catalog, requests, calls: model.calls, traces };
}

describe('runOnce', () => {
  it('turns feed entries into drafts linked to catalog works', async () => {
    const { ctx, catalog, requests } = await setup();
    const summary = await runOnce(ctx);

    expect(summary).toMatchObject({
      ingested: 4,
      notNews: 1,
      stories: 2,
      filed: 2,
      rejected: 0,
      failed: 0,
    });
    const [neon, steam] = [...catalog.drafts].sort((a) => (a.topic === 'renewal' ? -1 : 1));

    expect(neon!.sources.map((source) => source.outlet).sort()).toEqual(['Daily', 'Wire']);
    expect(neon!.media).toEqual([{ id: SERIES_S2, role: 'subject' }]);
    expect(neon!.coverUrl).toBe('https://img.test/neon-s2.jpg');
    expect(neon!.kinds).toEqual(['series']);

    expect(steam!.media).toEqual([{ id: GAME, role: 'subject' }]);
    expect(steam!.sources[0]!.url).toBe('https://store.steampowered.com/news/app/4242/view/9001');
    expect(steam!.coverUrl).toBe('https://img.test/starfall.jpg');

    // The Wire entry is a teaser, so its page was read; the Daily entry was not.
    expect(requests).toContain('https://wire.test/neon-harbor-renewed');
    expect(requests).not.toContain('https://daily.test/neon-third-season');

    const statuses = Object.fromEntries(
      [...catalog.items.values()].map((item) => [item.title, item.status]),
    );
    expect(statuses).toEqual({
      'Neon Harbor Renewed For Season 3': 'used',
      'Quiz: Which Harbor Character Are You?': 'skipped',
      'Neon Harbor gets a third season': 'used',
      'Starfall Tactics: The Void Expansion launches December 10': 'used',
    });
    expect(catalog.sources[0]!.etag).toBe('"v1"');
  });

  it('writes nothing twice, and polls Steam only once per interval', async () => {
    const { ctx, catalog, requests } = await setup();
    await runOnce(ctx);
    const steamCalls = requests.filter((url) => url.startsWith(STEAM_NEWS_URL)).length;
    const second = await runOnce(ctx);
    expect(second).toMatchObject({ ingested: 0, pending: 0, filed: 0 });
    expect(catalog.drafts).toHaveLength(2);
    expect(requests.filter((url) => url.startsWith(STEAM_NEWS_URL))).toHaveLength(steamCalls);
  });

  it('files nothing and changes no entry in a dry run', async () => {
    const { ctx, catalog } = await setup({ config: { dryRun: true } });
    const summary = await runOnce(ctx);
    expect(summary.filed).toBe(2);
    expect(catalog.drafts).toEqual([]);
    expect([...catalog.items.values()].every((item) => item.status === 'pending')).toBe(true);
  });

  it('retries a draft that fails its checks once, then files nothing', async () => {
    const { ctx, catalog, calls, traces } = await setup({ copyTitle: true });
    const summary = await runOnce(ctx);
    expect(summary).toMatchObject({ filed: 0, rejected: 2 });
    expect(catalog.drafts).toEqual([]);
    expect(calls.filter((name) => name === 'Article')).toHaveLength(4);
    expect(
      traces
        .filter((trace) => trace.step === 'write')
        .every((trace) => trace.checks.some((check) => !check.ok)),
    ).toBe(true);
    expect([...catalog.items.values()].every((item) => item.status === 'skipped')).toBe(true);
  });

  it('leaves minor stories unwritten and files them as skipped', async () => {
    const { ctx, catalog } = await setup({ config: { minImportance: 5 } });
    const summary = await runOnce(ctx);
    expect(summary).toMatchObject({ minor: 2, stories: 0, filed: 0 });
    expect(catalog.drafts).toEqual([]);
  });

  it('files entries older than the age limit as skipped', async () => {
    const { ctx, catalog } = await setup({ config: { maxItemAgeDays: 0.5 } });
    const summary = await runOnce(ctx);
    expect(summary.ingested).toBe(0);
    expect(catalog.items.size).toBe(0);
  });
});
