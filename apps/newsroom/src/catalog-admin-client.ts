import type { z } from 'zod';
import {
  CatalogMediaFactsResponseSchema,
  CatalogSearchResponseSchema,
  NewsAdminArticleSchema,
  NewsAdminListResponseSchema,
  NewsItemsResponseSchema,
  NewsSourceItemsResponseSchema,
  NewsSourceItemsStatusResponseSchema,
  NewsSourceSchema,
  NewsSourcesResponseSchema,
  NewsSteamGamesResponseSchema,
  NewsroomRunSchema,
  type CatalogMediaFactsUpdate,
  type CatalogSearchHit,
  type MediaKind,
  type NewsAdminArticle,
  type NewsArticleUpdate,
  type NewsDraft,
  type NewsItemStatus,
  type NewsSource,
  type NewsSourceInput,
  type NewsSourceItem,
  type NewsSourceItemInput,
  type NewsSourceItemRef,
  type NewsSourceUpdate,
  type NewsStatus,
  type NewsSteamGame,
  type NewsroomRun,
  type NewsroomRunFinish,
  type NewsroomRunStart,
} from '@trackt/shared';

/**
 * Every call the newsroom makes to the central catalog. The pipeline depends on
 * this interface, never on HTTP, so tests swap in an in-memory catalog.
 */
export interface CatalogAdmin {
  listSources(): Promise<NewsSource[]>;
  registerSource(
    input: Partial<NewsSourceInput> & Pick<NewsSourceInput, 'name' | 'feedUrl'>,
  ): Promise<NewsSource>;
  updateSource(id: string, patch: NewsSourceUpdate): Promise<NewsSource>;
  addItems(items: NewsSourceItemInput[]): Promise<NewsSourceItem[]>;
  listItems(status: NewsItemStatus, limit: number): Promise<NewsSourceItem[]>;
  setItemStatus(items: NewsSourceItemRef[], status: 'pending' | 'skipped'): Promise<number>;
  createDraft(draft: NewsDraft): Promise<NewsAdminArticle>;
  listArticles(status: NewsStatus, limit: number): Promise<NewsAdminArticle[]>;
  updateArticle(id: string, patch: NewsArticleUpdate): Promise<NewsAdminArticle>;
  updateMediaFacts(id: string, facts: CatalogMediaFactsUpdate): Promise<void>;
  startRun(run: Partial<NewsroomRunStart> & Pick<NewsroomRunStart, 'model'>): Promise<NewsroomRun>;
  finishRun(id: string, finish: NewsroomRunFinish): Promise<NewsroomRun>;
  steamGames(query: { minRatingCount: number; fromYear: number }): Promise<NewsSteamGame[]>;
  search(query: { q: string; kind: MediaKind; limit?: number }): Promise<CatalogSearchHit[]>;
}

export class CatalogAdminError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'CatalogAdminError';
  }
}

const ITEM_BATCH = 200;
const RETRIES = 3;

export interface HttpCatalogAdminOptions {
  baseUrl: string;
  token: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function createCatalogAdmin(options: HttpCatalogAdminOptions): CatalogAdmin {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 30_000;

  async function call<T>(
    method: string,
    path: string,
    schema: z.ZodType<T>,
    body?: unknown,
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await fetchImpl(`${options.baseUrl}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${options.token}`,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        if (attempt < RETRIES - 1) {
          await sleep(500 * 2 ** attempt);
          continue;
        }
        throw new CatalogAdminError(`${method} ${path} failed: ${String(error)}`);
      }
      if (response.status >= 500 && attempt < RETRIES - 1) {
        await sleep(500 * 2 ** attempt);
        continue;
      }
      const text = await response.text();
      if (!response.ok) {
        throw new CatalogAdminError(
          `${method} ${path} → ${response.status}: ${text.slice(0, 300)}`,
          response.status,
        );
      }
      const parsed = schema.safeParse(text ? JSON.parse(text) : null);
      if (!parsed.success) {
        throw new CatalogAdminError(
          `${method} ${path}: unexpected response: ${parsed.error.message}`,
        );
      }
      return parsed.data;
    }
  }

  return {
    async listSources() {
      return (await call('GET', '/v1/admin/news/sources', NewsSourcesResponseSchema)).sources;
    },
    registerSource(input) {
      return call('POST', '/v1/admin/news/sources', NewsSourceSchema, input);
    },
    updateSource(id, patch) {
      return call('PATCH', `/v1/admin/news/sources/${id}`, NewsSourceSchema, patch);
    },
    async addItems(items) {
      const created: NewsSourceItem[] = [];
      for (let start = 0; start < items.length; start += ITEM_BATCH) {
        const batch = items.slice(start, start + ITEM_BATCH);
        const response = await call('POST', '/v1/admin/news/items', NewsSourceItemsResponseSchema, {
          items: batch,
        });
        created.push(...response.created);
      }
      return created;
    },
    async listItems(status, limit) {
      const query = new URLSearchParams({ status, limit: String(limit) });
      return (await call('GET', `/v1/admin/news/items?${query}`, NewsItemsResponseSchema)).items;
    },
    async setItemStatus(items, status) {
      let updated = 0;
      for (let start = 0; start < items.length; start += ITEM_BATCH) {
        const response = await call(
          'PATCH',
          '/v1/admin/news/items',
          NewsSourceItemsStatusResponseSchema,
          {
            items: items.slice(start, start + ITEM_BATCH),
            status,
          },
        );
        updated += response.updated;
      }
      return updated;
    },
    createDraft(draft) {
      return call('POST', '/v1/admin/news', NewsAdminArticleSchema, draft);
    },
    async listArticles(status, limit) {
      const query = new URLSearchParams({ status, limit: String(limit) });
      return (await call('GET', `/v1/admin/news?${query}`, NewsAdminListResponseSchema)).articles;
    },
    updateArticle(id, patch) {
      return call('PATCH', `/v1/admin/news/${id}`, NewsAdminArticleSchema, patch);
    },
    async updateMediaFacts(id, facts) {
      await call('PATCH', `/v1/admin/media/${id}`, CatalogMediaFactsResponseSchema, facts);
    },
    startRun(run) {
      return call('POST', '/v1/admin/newsroom/runs', NewsroomRunSchema, run);
    },
    finishRun(id, finish) {
      return call('PATCH', `/v1/admin/newsroom/runs/${id}`, NewsroomRunSchema, finish);
    },
    async steamGames({ minRatingCount, fromYear }) {
      const query = new URLSearchParams({
        minRatingCount: String(minRatingCount),
        fromYear: String(fromYear),
      });
      return (
        await call('GET', `/v1/admin/news/steam-games?${query}`, NewsSteamGamesResponseSchema)
      ).games;
    },
    async search({ q, kind, limit = 10 }) {
      const query = new URLSearchParams({ q, kind, limit: String(limit) });
      return (await call('GET', `/v1/catalog/search?${query}`, CatalogSearchResponseSchema))
        .results;
    },
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
