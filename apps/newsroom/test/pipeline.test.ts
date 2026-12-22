import { trace, context, propagation, type Attributes } from '@opentelemetry/api';
import { LlmError } from '@trackt/llm';
import { startTelemetry, modelFetch } from '../src/telemetry.js';
import { describe, expect, it, vi } from 'vitest';
import type { LlmClient, LlmJsonRequest, LlmResult } from '@trackt/llm';
import type {
  CatalogMediaFactsUpdate,
  CatalogSearchHit,
  NewsAdminArticle,
  NewsArticleUpdate,
  NewsDraft,
  NewsSource,
  NewsSourceItem,
  NewsSteamGame,
  NewsroomRun,
} from '@trackt/shared';
import type { CatalogAdmin } from '../src/catalog-admin-client.js';
import type { RunConfig, RunContext } from '../src/context.js';
import { PROMPT_STEPS, createPromptSet } from '../src/prompts.js';
import type { StepTrace } from '../src/record.js';
import { runOnce } from '../src/run.js';
import { STARTING_SOURCES } from '../src/sources/starting.js';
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
    runtimeMinutes: null,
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
  const articles: NewsAdminArticle[] = [];
  const patches: { id: string; patch: NewsArticleUpdate }[] = [];
  const facts: { id: string; facts: CatalogMediaFactsUpdate }[] = [];
  const runs: NewsroomRun[] = [];
  const key = (sourceId: string, guid: string) => `${sourceId}|${guid}`;
  const markUsed = (refs: { sourceId: string; guid: string }[], articleId: string) => {
    for (const ref of refs) {
      const item = items.get(key(ref.sourceId, ref.guid))!;
      item.status = 'used';
      item.articleId = articleId;
    }
  };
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
      const { sourceItemIds, media: links, ...fields } = draft;
      const article: NewsAdminArticle = {
        ...fields,
        id: crypto.randomUUID(),
        slug: `article-${articles.length + 1}`,
        media: links.map((link) => ({
          ...CATALOG.find((hit) => hit.id === link.id)!,
          role: link.role,
        })),
        status: 'draft',
        publishedAt: null,
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
      };
      articles.push(article);
      markUsed(sourceItemIds, article.id);
      return structuredClone(article);
    },
    async listArticles(status, limit) {
      return structuredClone(articles.filter((a) => a.status === status).slice(0, limit));
    },
    async updateArticle(id, patch) {
      patches.push({ id, patch });
      const article = articles.find((entry) => entry.id === id)!;
      const { sourceItemIds, media: links, status, ...fields } = patch;
      Object.assign(article, fields);
      if (links) {
        article.media = links.map((link) => ({
          ...CATALOG.find((hit) => hit.id === link.id)!,
          role: link.role,
        }));
      }
      if (status) {
        article.status = status;
        if (status === 'published') article.publishedAt ??= NOW.toISOString();
      }
      markUsed(sourceItemIds ?? [], id);
      return structuredClone(article);
    },
    async updateMediaFacts(id, update) {
      facts.push({ id, facts: update });
    },
    async startRun(input) {
      const run: NewsroomRun = {
        id: input.id ?? crypto.randomUUID(),
        status: 'running',
        model: input.model,
        dryRun: input.dryRun ?? false,
        summary: {},
        stories: [],
        error: null,
        startedAt: NOW.toISOString(),
        finishedAt: null,
      };
      runs.push(run);
      return run;
    },
    async finishRun(id, finish) {
      const run = runs.find((entry) => entry.id === id)!;
      Object.assign(run, finish, { finishedAt: NOW.toISOString() });
      return run;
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
  return { admin, sources, items, drafts, articles, patches, facts, runs };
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
        description: 'The drama returns. '.repeat(35),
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

function fakeWeb(requests: string[], responses: Record<string, WebResponse>): Web {
  return {
    async get(url) {
      requests.push(url);
      if (url.startsWith(STEAM_NEWS_URL)) return steamResponse();
      return responses[url] ?? { status: 404, headers: new Headers(), text: '' };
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

/** A sentence every long source text contains, so it passes as evidence. */
const EVIDENCE = 'the studio described production plans, the returning cast and the schedule';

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
        const simpsons = entries.filter((entry) => /simpsons/i.test(entry.headline));
        value = {
          stories: [
            // The film is not in the catalog, and each entry is its own story.
            ...simpsons.map((entry) => ({
              items: [entry.n],
              newsworthy: true,
              importance: 4,
              topic: 'announcement',
              kinds: ['movie', 'series'],
              works: [
                {
                  title: 'The Simpsons Movie 2',
                  kind: 'movie',
                  year: null,
                  seasonNumber: null,
                  role: 'subject',
                },
                {
                  title: 'Neon Harbor',
                  kind: 'series',
                  year: null,
                  seasonNumber: null,
                  role: 'mentioned',
                },
              ],
              reason: 'sequel',
            })),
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
      } else if (req.schemaName === 'FollowUp') {
        value = { article: 0, reason: 'same renewal' };
      } else if (req.schemaName === 'WorkUpdates') {
        const { works } = input as { works: { title: string }[] };
        value = {
          updates: works.map((work, n) =>
            work.title === 'Neon Harbor'
              ? { work: n, status: 'ended', startDate: null, evidence: EVIDENCE }
              : {
                  work: n,
                  status: 'cancelled',
                  startDate: null,
                  evidence: 'Made up by the model.',
                },
          ),
        };
      } else {
        const story = input as { sources: { headline: string }[]; topic: string };
        value = {
          title: options.copyTitle
            ? story.sources[0]!.headline
            : `Fresh take on ${story.sources[0]!.headline.slice(0, 40)}`,
          dek: 'A short summary of what changed and when it happens.',
          paragraphs: Array.from(
            { length: 9 },
            () => 'The studio confirmed the news this week, according to the outlet.',
          ),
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
  traceContent: false,
  dryRun: false,
  autoPublish: true,
  followUpDays: 3,
  updateWorks: true,
  maxStoriesPerRun: 10,
  minImportance: 4,
  maxItemAgeDays: 7,
  steamIntervalHours: 6,
  steamMinRatingCount: 500,
  steamFromYear: 2026,
};

const silent = { debug() {}, info() {}, warn() {}, error() {} };

async function registerTestSources(admin: CatalogAdmin) {
  await admin.registerSource({
    name: 'Wire',
    feedUrl: 'https://wire.test/feed.xml',
    kinds: ['series'],
  });
  await admin.registerSource({
    name: 'Daily',
    feedUrl: 'https://daily.test/feed.xml',
    kinds: ['series'],
  });
  await admin.registerSource({ name: 'Steam', feedUrl: STEAM_NEWS_URL, kinds: ['game'] });
}

async function setup(
  options: { config?: Partial<RunConfig>; copyTitle?: boolean; noSources?: boolean } = {},
) {
  const catalog = fakeCatalog();
  if (!options.noSources) await registerTestSources(catalog.admin);
  const requests: string[] = [];
  const responses = { ...RESPONSES };
  const model = fakeLlm({ copyTitle: options.copyTitle });
  const traces: StepTrace[] = [];
  const ctx: RunContext = {
    config: { ...CONFIG, ...options.config },
    admin: catalog.admin,
    web: fakeWeb(requests, responses),
    llm: model.llm,
    model: 'fake-model',
    prompts: createPromptSet(
      PROMPT_STEPS.map((step) => ({
        step,
        id: 'default',
        models: ['*'],
        instruction: `Do the ${step} step.`,
        demos: [],
        provenance: { kind: 'hand' as const, createdAt: 'x' },
      })),
    ),
    recorder: { record: async (trace) => void traces.push(trace) },
    log: silent,
    now: () => NOW,
    runId: '33333333-3333-4333-8333-333333333333',
  };
  return { ctx, catalog, requests, responses, calls: model.calls, traces };
}

describe('runOnce', () => {
  it('splits Nano clustering calls without losing entries at the batch boundary', async () => {
    const { ctx, responses, traces } = await setup();
    ctx.model = 'mistral-5-nano';
    responses['https://daily.test/feed.xml'] = {
      status: 200,
      headers: new Headers(),
      text: rss(
        Array.from({ length: 9 }, (_, n) => ({
          title: `Quiz ${n}`,
          link: `https://daily.test/quiz-${n}`,
          description: 'Quiz',
          date: 'Tue, 08 Dec 2026 08:00:00 +0000',
        })),
      ),
    };
    const { summary } = await runOnce(ctx);
    expect(traces.filter((t) => t.step === 'cluster')).toHaveLength(2);
    expect(summary.notNews).toBeGreaterThanOrEqual(9);
  });

  it('turns feed entries into drafts linked to catalog works', async () => {
    const { ctx, catalog, requests } = await setup();
    const { summary, stories } = await runOnce(ctx);

    expect(summary).toMatchObject({
      ingested: 4,
      notNews: 1,
      stories: 2,
      filed: 2,
      published: 2,
      rejected: 0,
      failed: 0,
    });
    expect(catalog.articles.every((article) => article.status === 'published')).toBe(true);
    expect(stories.map((story) => story.outcome)).toEqual(['filed', 'filed']);
    const [neon, steam] = [...catalog.drafts].sort((a) => (a.topic === 'renewal' ? -1 : 1));

    expect(neon!.sources.map((source) => source.outlet).sort()).toEqual(['Daily', 'Wire']);
    expect(neon!.media).toEqual([{ id: SERIES_S2, role: 'subject' }]);
    expect(neon!.coverUrl).toBe('https://img.test/neon-s2.jpg');
    expect(neon!.body.split('\n\n')).toHaveLength(9);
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
    const { summary: second } = await runOnce(ctx);
    expect(second).toMatchObject({ ingested: 0, pending: 0, filed: 0 });
    expect(catalog.drafts).toHaveLength(2);
    expect(requests.filter((url) => url.startsWith(STEAM_NEWS_URL))).toHaveLength(steamCalls);
  });

  it('registers the starting sources in a catalog that has none, and only then', async () => {
    const { ctx, catalog } = await setup({ noSources: true });
    await runOnce(ctx);
    expect(catalog.sources.map((source) => source.feedUrl)).toEqual(
      STARTING_SOURCES.map((source) => source.feedUrl),
    );

    await catalog.admin.updateSource(catalog.sources[0]!.id, { enabled: false });
    await runOnce(ctx);
    expect(catalog.sources).toHaveLength(STARTING_SOURCES.length);
    expect(catalog.sources[0]!.enabled).toBe(false);
  });

  it('registers no source in a dry run', async () => {
    const { ctx, catalog } = await setup({ noSources: true, config: { dryRun: true } });
    await runOnce(ctx);
    expect(catalog.sources).toEqual([]);
  });

  it('files nothing and changes no entry in a dry run', async () => {
    const { ctx, catalog } = await setup({ config: { dryRun: true } });
    const { summary } = await runOnce(ctx);
    expect(summary.filed).toBe(2);
    expect(catalog.drafts).toEqual([]);
    expect(catalog.facts).toEqual([]);
    expect(catalog.runs).toEqual([]);
    expect([...catalog.items.values()].every((item) => item.status === 'pending')).toBe(true);
  });

  it('retries a draft that fails its checks once, then files nothing', async () => {
    const { ctx, catalog, calls, traces } = await setup({ copyTitle: true });
    const { summary } = await runOnce(ctx);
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
    const { summary } = await runOnce(ctx);
    expect(summary).toMatchObject({ minor: 2, stories: 0, filed: 0 });
    expect(catalog.drafts).toEqual([]);
  });

  it('files entries older than the age limit as skipped', async () => {
    const { ctx, catalog } = await setup({ config: { maxItemAgeDays: 0.5 } });
    const { summary } = await runOnce(ctx);
    expect(summary.ingested).toBe(0);
    expect(catalog.items.size).toBe(0);
  });

  it('files drafts for review when auto-publish is off', async () => {
    const { ctx, catalog } = await setup({ config: { autoPublish: false } });
    const { summary } = await runOnce(ctx);
    expect(summary).toMatchObject({ filed: 2, published: 0 });
    expect(catalog.articles.every((article) => article.status === 'draft')).toBe(true);
  });

  it('updates the earlier article when a later story is a follow-up', async () => {
    const { ctx, catalog, responses } = await setup();
    await runOnce(ctx);
    const first = catalog.articles.find((article) => article.topic === 'renewal')!;

    responses['https://daily.test/feed.xml'] = {
      status: 200,
      headers: new Headers(),
      text: rss([
        {
          title: 'Neon Harbor season 3 sets its premiere',
          link: 'https://daily.test/neon-premiere',
          description: longText('the premiere'),
          date: 'Tue, 08 Dec 2026 09:00:00 +0000',
        },
      ]),
    };
    const { summary, stories } = await runOnce(ctx);

    expect(summary).toMatchObject({ filed: 0, updated: 1 });
    expect(stories[0]).toMatchObject({ outcome: 'updated', articleId: first.id, published: true });
    expect(catalog.articles).toHaveLength(2);
    const updated = catalog.articles.find((article) => article.id === first.id)!;
    expect(updated.sources.map((source) => source.url)).toEqual([
      'https://wire.test/neon-harbor-renewed',
      'https://daily.test/neon-third-season',
      'https://daily.test/neon-premiere',
    ]);
    expect(updated.title).toContain('Neon Harbor season 3 sets');
    const premiere = [...catalog.items.values()].find((item) =>
      item.url.endsWith('neon-premiere'),
    )!;
    expect(premiere).toMatchObject({ status: 'used', articleId: first.id });
  });

  it('folds a second story about an uncatalogued work into the one filed earlier in the run', async () => {
    const { ctx, catalog, responses } = await setup({ config: { updateWorks: false } });
    responses['https://wire.test/feed.xml'] = {
      status: 200,
      headers: new Headers(),
      text: rss([]),
    };
    responses['https://daily.test/feed.xml'] = {
      status: 200,
      headers: new Headers(),
      text: rss([
        {
          title: 'Simpsons Movie Sequel Gets New Title',
          link: 'https://daily.test/simpsons-title',
          description: longText('the sequel title'),
          date: 'Tue, 08 Dec 2026 08:00:00 +0000',
        },
        {
          title: 'The Simpsons vs. The Future Gets a Teaser',
          link: 'https://daily.test/simpsons-teaser',
          description: longText('the sequel teaser'),
          date: 'Tue, 08 Dec 2026 07:00:00 +0000',
        },
      ]),
    };
    const { summary } = await runOnce(ctx);

    expect(summary).toMatchObject({ filed: 2, updated: 1 });
    const simpsons = catalog.articles.filter((article) =>
      article.sources.some((source) => source.url.includes('simpsons')),
    );
    expect(simpsons).toHaveLength(1);
    expect(simpsons[0]!.sources.map((source) => source.url)).toEqual([
      'https://daily.test/simpsons-title',
      'https://daily.test/simpsons-teaser',
    ]);
    // A movie story that mentions a series is still only a movie story.
    expect(simpsons[0]!.kinds).toEqual(['movie']);
  });

  it('applies only the work updates its sources back up', async () => {
    const { ctx, catalog } = await setup();
    const { summary, stories } = await runOnce(ctx);
    // Neon Harbor's change quotes the sources; Starfall's evidence was invented.
    expect(catalog.facts).toEqual([{ id: SERIES_S2, facts: { status: 'ended' } }]);
    expect(summary.worksUpdated).toBe(1);
    const neon = stories.find((story) => story.topic === 'renewal')!;
    expect(neon.workUpdates).toMatchObject([{ mediaId: SERIES_S2, status: 'ended' }]);
  });

  it('records the run in the catalog history', async () => {
    const { ctx, catalog } = await setup();
    await runOnce(ctx);
    expect(catalog.runs).toHaveLength(1);
    expect(catalog.runs[0]).toMatchObject({
      id: ctx.runId,
      status: 'succeeded',
      model: 'fake-model',
      summary: expect.objectContaining({ filed: 2, published: 2 }),
    });
    expect(catalog.runs[0]!.stories).toHaveLength(2);
  });

  it('records a failed run, then rethrows', async () => {
    const { ctx, catalog } = await setup();
    ctx.admin.listItems = async () => {
      throw new Error('catalog down');
    };
    await expect(runOnce(ctx)).rejects.toThrow('catalog down');
    expect(catalog.runs[0]).toMatchObject({ status: 'failed', error: 'Error: catalog down' });
  });
});

describe('newsroom telemetry', () => {
  it('correlates sources, editorial retries and failures without exporting article content', async () => {
    const { ctx } = await setup({ copyTitle: true });
    const rows: Array<Record<string, unknown>> = [];
    const capture = (row: object) => {
      rows.push({ ...row });
    };
    vi.stubEnv('OTEL_SDK_DISABLED', 'false');
    vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', undefined);
    vi.stubEnv('OTEL_EXPORTER_OTLP_TRACES_ENDPOINT', undefined);
    const provider = startTelemetry({ ...silent, info: capture, warn: capture });
    try {
      await runOnce(ctx);
      const root = rows.find((row) => row.operation === 'newsroom.run')!;
      expect(root).toMatchObject({
        runId: ctx.runId,
        attributes: { 'newsroom.count.rejected': 2 },
      });
      expect(root.traceId).toMatch(/^[a-f0-9]{32}$/);
      expect(rows.every((row) => row.traceId === root.traceId)).toBe(true);
      expect(rows.filter((row) => row.operation === 'newsroom.source')).toHaveLength(3);
      const stories = rows.filter((row) => row.operation === 'newsroom.story');
      expect(stories).toHaveLength(2);
      for (const story of stories) {
        expect(story.attributes).toMatchObject({
          'newsroom.outcome': 'rejected',
          'newsroom.rejection': 'checks',
        });
        const writes = rows.filter(
          (row) => row.parentSpanId === story.spanId && row.operation === 'chat fake-model',
        );
        expect(writes).toHaveLength(2);
        expect(writes[1]!.attributes).toMatchObject({
          'newsroom.step': 'write',
          'newsroom.retry': true,
          'gen_ai.usage.input_tokens': expect.any(Number),
          'newsroom.failed_checks': expect.any(Array),
        });
      }
      const { ctx: failing } = await setup();
      failing.llm.completeJson = async () => {
        throw new LlmError('fake', 'sensitive response', 429);
      };
      await expect(runOnce(failing)).rejects.toThrow('sensitive response');
      expect(rows.at(-1)?.traceId).not.toEqual(root.traceId);
      expect(rows.at(-1)?.attributes).toMatchObject({ 'error.type': 'LlmError' });
      expect(
        rows.some((row) => (row.attributes as Attributes)['http.response.status_code'] === 429),
      ).toBe(true);
      vi.stubGlobal('fetch', async () => new Response('sensitive response', { status: 503 }));
      const response = await modelFetch(ctx.runId)('https://wire.test/secret');
      expect(response.status).toBe(503);
      expect(rows.at(-1)).toMatchObject({
        operation: 'newsroom.model.request',
        attributes: { 'http.response.status_code': 503 },
      });
      expect(JSON.stringify(rows)).not.toMatch(
        /sensitive response|Neon Harbor|Your previous draft|wire\.test/i,
      );
    } finally {
      await provider?.shutdown();
      trace.disable();
      context.disable();
      propagation.disable();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});
