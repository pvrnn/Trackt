import { z } from 'zod';
import {
  GenreListSchema,
  GenreQuerySchema,
  MediaKindSchema,
  MediaRelationLabelSchema,
  MediaStatusSchema,
  StatusFilterSchema,
} from './media.js';
import { SEARCH_SORTS } from './search-rank.js';

export const APP_VERSION = '0.1.0';

export const HealthResponseSchema = z.object({
  status: z.literal('ok'),
  version: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

/** What a sign-up form must send besides the account: null when the instance asks for no captcha. */
export const CaptchaConfigSchema = z.object({
  turnstileSiteKey: z.string().nullable(),
});
export type CaptchaConfig = z.infer<typeof CaptchaConfigSchema>;

export const ReadyCheckSchema = z.enum(['ok', 'error', 'skipped']);
export const ReadyResponseSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  checks: z.record(z.string(), ReadyCheckSchema),
});
export type ReadyResponse = z.infer<typeof ReadyResponseSchema>;

export const SearchQuerySchema = z.object({
  view: z.literal('card').optional(),
  watchable: z.literal('true').optional(),
  q: z.string().min(1).max(200),
  /** Optional filter — search is cross-kind by default. */
  kind: MediaKindSchema.optional(),
  /** Optional release-year filter; a hit with no year never matches one. */
  year: z.coerce.number().int().min(1800).max(2200).optional(),
  /** Every listed genre must be on the work. */
  genres: GenreListSchema.optional(),
  status: StatusFilterSchema.optional(),
  sort: z.enum(SEARCH_SORTS).default('relevance'),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  /** Number of ranked results to skip; bounded to keep federated prefix scans finite. */
  offset: z.coerce.number().int().min(0).max(1000).default(0),
});
export type SearchQuery = z.infer<typeof SearchQuerySchema>;

/** `GET /v1/search/kinds`: how many hits each kind holds for a query and year. */
export const SearchKindsQuerySchema = SearchQuerySchema.pick({
  q: true,
  year: true,
  sort: true,
  genres: true,
  status: true,
});
export type SearchKindsQuery = z.infer<typeof SearchKindsQuerySchema>;

export const SearchKindCountsSchema = z.object({
  kinds: z.partialRecord(MediaKindSchema, z.number().int().nonnegative()),
});
export type SearchKindCounts = z.infer<typeof SearchKindCountsSchema>;

/** `GET /v1/search/genres`: the genre tags Discover's filter panel offers, commonest first. */
export const SearchGenresQuerySchema = z.object({
  kind: MediaKindSchema.optional(),
  /** Genres containing this text, at most `GENRE_SUGGESTION_LIMIT`; absent lists them all. */
  q: GenreQuerySchema.optional(),
});
export type SearchGenresQuery = z.infer<typeof SearchGenresQuerySchema>;

export const SearchGenresSchema = z.object({ genres: z.array(z.string()) });
export type SearchGenres = z.infer<typeof SearchGenresSchema>;

/** A search hit from the instance's local catalog (ADR-0001). */
export const SearchResultSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  kind: MediaKindSchema,
  title: z.string(),
  year: z.number().int().nullable(),
  status: MediaStatusSchema.nullable(),
  /** Season number for series/anime split per season (ADR-0003); null otherwise — lets cards label "Season N". */
  seasonNumber: z.number().int().nullable(),
  coverUrl: z.string().nullable(),
  description: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});
export type SearchResult = z.infer<typeof SearchResultSchema>;

/**
 * How many titles a `GET /v1/media/showcase` batch carries: this instance's own
 * catalog, for the landing page's cover band and Discover's browse shelf. Enough
 * to fill a wide viewport twice over (the band duplicates its contents to loop
 * seamlessly) without making an anonymous endpoint worth hammering — and small
 * enough that scrolling the shelf one batch at a time stays cheap.
 */
export const SHOWCASE_LIMIT = 24;

/**
 * Farthest `offset` the shelf may page to. Like search, a browse surface is a
 * suggestion, not an exhaustive listing: past ~40 batches the caller has seen
 * everything a shelf is for, and the bound keeps an anonymous walk of the whole
 * catalog off the table. Mirrored by `useShowcase`'s stop condition.
 */
export const SHOWCASE_MAX_OFFSET = 1000;

/**
 * A work linked to another by a typed relation (ADR-0004), with the direction
 * already resolved into the label it renders under — a reverse-traversed
 * `sequel` edge arrives as `prequel`, so clients never reimplement the flip.
 */
export const RelatedWorkSchema = SearchResultSchema.extend({
  relation: MediaRelationLabelSchema,
});
export type RelatedWork = z.infer<typeof RelatedWorkSchema>;

export const ApiErrorSchema = z.object({
  error: z.string(),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

export const PicksSchema = z.object({
  preview: z.array(SearchResultSchema).max(4).optional(),
  chatEnabled: z.boolean(),
  shelves: z.array(
    z.object({
      kind: MediaKindSchema,
      genre: z.string().nullable(),
      type: z.enum(['top', 'because', 'gems', 'popular', 'genre', 'explore']).optional(),
      sourceTitle: z.string().optional(),
      items: z.array(SearchResultSchema),
    }),
  ),
});
export type Picks = z.infer<typeof PicksSchema>;

export const PicksChatSchema = z.object({
  messages: z.array(z.string().trim().min(1).max(600)).min(1).max(6),
});
export const PicksAnswerSchema = z.array(SearchResultSchema.extend({ reason: z.string() }));
