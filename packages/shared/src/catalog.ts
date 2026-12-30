import { PrerequisiteGraphSchema } from './prerequisites.js';
import { z } from 'zod';
import {
  ExternalIdsSchema,
  GenreListSchema,
  GenreQuerySchema,
  MediaKindSchema,
  PreferredKindsSchema,
  MediaRelationTypeSchema,
  MediaStatusSchema,
  RelationDirectionSchema,
  StatusFilterSchema,
} from './media.js';
import { SHOWCASE_LIMIT, SHOWCASE_MAX_OFFSET } from './api.js';
import { SEARCH_SORTS } from './search-rank.js';

/** Free-form lowercase genre tags — deliberately not an enum, sources disagree too much. */
export const GenreSchema = z.string().min(1).max(64);

/**
 * The slim media contract shared by the central catalog service and every instance
 * (ADR-0001): only redistributable facts. `description`/`coverUrl`/`bannerUrl`
 * are enrichment fields and stay nullable in the catalog.
 */
export const SlimMediaSchema = z.object({
  /** Canonical uuidv5 for provider-identified works; random for user-created ones. */
  id: z.uuid(),
  kind: MediaKindSchema,
  title: z.string().min(1),
  /** Alternative titles (original language, romanizations, common aliases). */
  synonyms: z.array(z.string()),
  year: z.number().int().nullable(),
  status: MediaStatusSchema.nullable(),
  genres: z.array(GenreSchema),
  /**
   * Episodes (series/anime season) or chapters (manga/webtoon); null for movies and games.
   * The part kind is derived from `kind` (PART_KIND_BY_MEDIA) — one count, not four (ADR-0003).
   */
  partCount: z.number().int().nullable(),
  /** Which season this row is, for series/anime split per season (ADR-0003); null otherwise. */
  seasonNumber: z.number().int().nullable(),
  externalIds: ExternalIdsSchema,
  /**
   * Provider facts that are not part of the slim contract's fixed columns, keyed
   * by the importer: `providerScore` (0–100, AniList's `averageScore`),
   * `ratingMean` (unweighted mean when reported), `ratingCount` (votes), `format`
   * (the source's own vocabulary — `tv`, `ova`, `special`…), and from AniList
   * `startDate`/`endDate` (partial, `YYYY`/`YYYY-MM`/`YYYY-MM-DD`), `duration`,
   * `volumes`, `studios`, `credits` (`[{role, name, character?}]` in billing order), `source`
   * (what the story was adapted from), `country`, `tags` (strongest first) and
   * `recommendations` (canonical ids, most votes first; a target may not exist).
   * `similarIds` is the ordered catalog top six, independent of provider recommendations.
   * Season rows inherit series facts under the same keys. Copied into the
   * instance's own `media.metadata` when a hit is materialized.
   */
  metadata: z.record(z.string(), z.unknown()).default({}),
  description: z.string().nullable(),
  coverUrl: z.string().nullable(),
  /**
   * Wide artwork for a detail-page header (AniList's `bannerImage`). Only some
   * providers publish one, so it is null far more often than `coverUrl` — a
   * header must fall back to the cover.
   */
  bannerUrl: z.string().nullable().default(null),
  /**
   * A movie's runtime, or a season's typical episode runtime; null for print
   * and when unknown. Defaulted so a catalog or publisher that predates the
   * field still parses (ADR-0012).
   */
  runtimeMinutes: z.number().int().positive().nullable().default(null),
});
export type SlimMedia = z.infer<typeof SlimMediaSchema>;

/**
 * One episode or chapter of a work, as the catalog publishes it (ADR-0012).
 * Parts stay flat and numbered per ADR-0003; this only adds what the catalog
 * knows about each number.
 */
export const CatalogPartSchema = z.object({
  /** Numeric to support chapter 10.5. */
  number: z.number().positive(),
  title: z.string().min(1).max(300).nullable(),
  runtimeMinutes: z.number().int().positive().nullable(),
  airDate: z.iso.date().nullable(),
});
export type CatalogPart = z.infer<typeof CatalogPartSchema>;

/** Most parts one work may publish — long-running manga reach the low thousands. */
export const CATALOG_PARTS_MAX = 5000;

/** Body for `PUT /v1/admin/media/:id/parts`: the complete list, replacing what was there. */
export const CatalogPublishPartsSchema = z.object({
  parts: z
    .array(CatalogPartSchema)
    .max(CATALOG_PARTS_MAX)
    .refine((parts) => new Set(parts.map((part) => part.number)).size === parts.length, {
      message: 'part numbers must be unique',
    }),
});
export type CatalogPublishParts = z.infer<typeof CatalogPublishPartsSchema>;

export const CatalogPublishPartsResponseSchema = z.object({
  count: z.number().int().nonnegative(),
});
export type CatalogPublishPartsResponse = z.infer<typeof CatalogPublishPartsResponseSchema>;

/** `GET /v1/catalog/media/:id/parts`, ordered by number. */
export const CatalogPartsResponseSchema = z.object({
  mediaId: z.uuid(),
  parts: z.array(CatalogPartSchema),
});
export type CatalogPartsResponse = z.infer<typeof CatalogPartsResponseSchema>;

export const CatalogVersionSchema = z.object({
  /** Monotonic change cursor (max seq); 0 for an empty catalog. */
  version: z.number().int().nonnegative(),
  mediaCount: z.number().int().nonnegative(),
  generatedAt: z.iso.datetime(),
});
export type CatalogVersion = z.infer<typeof CatalogVersionSchema>;

/**
 * Query for `GET /v1/catalog/search` — the live federated-search surface
 * (ADR-0002). Deliberately mirrors `SearchQuerySchema` in api.ts; kept as a
 * separate schema because it's a distinct service's contract.
 */
export const CatalogSearchQuerySchema = z.object({
  watchable: z.literal('true').optional(),
  q: z.string().min(1).max(200),
  kind: MediaKindSchema.optional(),
  /** Optional release-year filter, mirroring the instance-side query. */
  year: z.coerce.number().int().min(1800).max(2200).optional(),
  genres: GenreListSchema.optional(),
  status: StatusFilterSchema.optional(),
  sort: z.enum(SEARCH_SORTS).default('relevance'),
  // Instances may request the ranked prefix needed to page across their local
  // and central catalogs before merging the two result streams.
  limit: z.coerce.number().int().min(1).max(1051).default(20),
});
export type CatalogSearchQuery = z.infer<typeof CatalogSearchQuerySchema>;

/** `GET /v1/catalog/search/kinds`: per-kind hit counts for the same match. */
export const CatalogSearchKindsQuerySchema = CatalogSearchQuerySchema.pick({
  q: true,
  year: true,
  sort: true,
  genres: true,
  status: true,
});
export type CatalogSearchKindsQuery = z.infer<typeof CatalogSearchKindsQuerySchema>;

/** Keyed by plain string: a newer catalog may count a kind this build has never heard of. */
export const CatalogSearchKindsResponseSchema = z.object({
  kinds: z.record(z.string(), z.number().int().nonnegative()),
});
export type CatalogSearchKindsResponse = z.infer<typeof CatalogSearchKindsResponseSchema>;

/** `GET /v1/catalog/genres`: every genre tag in use, with how many works carry it. */
export const CatalogGenresQuerySchema = z.object({
  kind: MediaKindSchema.optional(),
  q: GenreQuerySchema.optional(),
});
export type CatalogGenresQuery = z.infer<typeof CatalogGenresQuerySchema>;

export const CatalogGenresResponseSchema = z.object({
  genres: z.array(z.object({ genre: GenreSchema, count: z.number().int().nonnegative() })),
});
export type CatalogGenresResponse = z.infer<typeof CatalogGenresResponseSchema>;

/** A central-catalog search hit; `rank` lets callers merge-sort against local results. */
/** A partial date as providers give it: `YYYY`, `YYYY-MM` or `YYYY-MM-DD`. */
export const PartialDateSchema = z
  .string()
  .regex(/^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/);

/**
 * `PATCH /v1/admin/media/:id`: the two facts the newsroom may correct from the
 * news it reports — a status change and a (new) release date, which lands in
 * `metadata.startDate` and sets `year`. Everything else stays the importer's.
 */
export const CatalogMediaFactsUpdateSchema = z
  .object({
    status: MediaStatusSchema.optional(),
    startDate: PartialDateSchema.optional(),
  })
  .refine((value) => value.status !== undefined || value.startDate !== undefined, {
    message: 'nothing to update',
  });
export type CatalogMediaFactsUpdate = z.infer<typeof CatalogMediaFactsUpdateSchema>;

export const CatalogMediaFactsResponseSchema = z.object({ id: z.uuid(), seq: z.number().int() });

export const CatalogSearchHitSchema = SlimMediaSchema.extend({
  rank: z.number(),
});
export type CatalogSearchHit = z.infer<typeof CatalogSearchHitSchema>;

export const CatalogSearchResponseSchema = z.object({
  results: z.array(CatalogSearchHitSchema),
});
export type CatalogSearchResponse = z.infer<typeof CatalogSearchResponseSchema>;

/**
 * `GET /v1/catalog/showcase`: the browse shelf an instance shows before anything
 * is typed — the catalog's most-followed works, kinds round-robined, paged by
 * `offset` under the same ceiling as the instance route that relays it.
 */
export const CatalogShowcaseQuerySchema = z.object({
  kinds: z
    .string()
    .transform((value) => value.split(','))
    .pipe(PreferredKindsSchema)
    .optional(),
  kind: MediaKindSchema.optional(),
  year: z.coerce.number().int().min(1800).max(2200).optional(),
  genres: GenreListSchema.optional(),
  status: StatusFilterSchema.optional(),
  offset: z.coerce.number().int().min(0).max(SHOWCASE_MAX_OFFSET).default(0),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(SHOWCASE_LIMIT + 1)
    .default(SHOWCASE_LIMIT),
});
export type CatalogShowcaseQuery = z.infer<typeof CatalogShowcaseQuerySchema>;

export const CatalogShowcaseResponseSchema = z.object({
  results: z.array(SlimMediaSchema),
});
export type CatalogShowcaseResponse = z.infer<typeof CatalogShowcaseResponseSchema>;

/** Params for `GET /v1/catalog/media/:id` — one work, for a permalink to a work not yet materialized. */
export const CatalogMediaParamsSchema = z.object({ id: z.uuid() });

/** Query for `GET /v1/catalog/relations` — edges touching one work (ADR-0004). */
export const CatalogRelationsQuerySchema = z.object({
  id: z.uuid(),
  limit: z.coerce.number().int().min(1).max(50).default(24),
});
export type CatalogRelationsQuery = z.infer<typeof CatalogRelationsQuerySchema>;

/**
 * One edge as served: the *target* work in slim form, plus the stored type and
 * which way the edge was traversed to reach it. Deliberately not a display
 * label — turning `{sequel, reverse}` into "prequel" is the consumer's job
 * (`relationLabel` in media.ts), so the display vocabulary lives in one place
 * and this service stays a data service. Extending SlimMediaSchema is also what
 * lets `buildProviderMediaRow` materialize a target with no adapter.
 */
export const CatalogRelationEdgeSchema = SlimMediaSchema.extend({
  type: MediaRelationTypeSchema,
  direction: RelationDirectionSchema,
});
export type CatalogRelationEdge = z.infer<typeof CatalogRelationEdgeSchema>;

export const CatalogRelationsResponseSchema = z.object({
  relations: z.array(CatalogRelationEdgeSchema),
});
export type CatalogRelationsResponse = z.infer<typeof CatalogRelationsResponseSchema>;

/** Query for `GET /v1/catalog/recommendations`: provider users' suggestions, not edges. */
export const CatalogRecommendationsQuerySchema = z.object({
  id: z.uuid(),
  mode: z.enum(['provider', 'hybrid', 'similar']).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(12),
});
export type CatalogRecommendationsQuery = z.infer<typeof CatalogRecommendationsQuerySchema>;

export const RecommendationFeaturesSchema = z.object({
  genres: z.array(z.string()),
  metadata: z.record(z.string(), z.unknown()),
});
export type RecommendationFeatures = z.infer<typeof RecommendationFeaturesSchema>;

export const CatalogRecommendationsResponseSchema = z.object({
  source: RecommendationFeaturesSchema.optional(),
  results: z.array(SlimMediaSchema),
});
export type CatalogRecommendationsResponse = z.infer<typeof CatalogRecommendationsResponseSchema>;

/**
 * Result of `POST /v1/admin/media`. Publishing is an upsert keyed on the
 * canonical id, so a re-send is a success with `created: false` rather than a
 * conflict — importers can replay a batch without special-casing what they
 * already sent. `seq` is the cursor the write landed at, echoed back so a
 * publisher can confirm the row actually changed.
 */
export const CatalogPublishMediaResponseSchema = z.object({
  id: z.uuid(),
  seq: z.number().int().nonnegative(),
  created: z.boolean(),
});
export type CatalogPublishMediaResponse = z.infer<typeof CatalogPublishMediaResponseSchema>;

/**
 * Body for `POST /v1/admin/relations`. Always the FORWARD direction (ADR-0004):
 * `{fromId: manga, toId: anime, type: 'adaptation'}` means the anime adapts the
 * manga. There is no way to publish a `prequel`/`source`/`parent` edge because
 * those are read-time labels, never rows — publish the forward edge instead.
 */
export const CatalogPublishRelationSchema = z.object({
  fromId: z.uuid(),
  toId: z.uuid(),
  type: MediaRelationTypeSchema,
});
export type CatalogPublishRelation = z.infer<typeof CatalogPublishRelationSchema>;

/** `created: false` means the edge was already published, not that it failed. */
export const CatalogPublishRelationResponseSchema = z.object({
  created: z.boolean(),
});
export type CatalogPublishRelationResponse = z.infer<typeof CatalogPublishRelationResponseSchema>;

export const CatalogPicksQuerySchema = z.strictObject({
  kind: MediaKindSchema,
  genres: z.array(GenreSchema).max(8),
  sources: z.array(z.uuid()).max(20),
});
export type CatalogPicksQuery = z.infer<typeof CatalogPicksQuerySchema>;

const CatalogPickFactsSchema = RecommendationFeaturesSchema.extend({ id: z.uuid() });
export const CatalogPicksSchema = z.object({
  graph: PrerequisiteGraphSchema,
  sources: z.array(CatalogPickFactsSchema.extend({ targets: z.array(z.uuid()) })).max(20),
  candidates: z
    .array(
      CatalogPickFactsSchema.extend({
        title: z.string().min(1),
        year: z.number().int().nullable(),
        status: MediaStatusSchema.nullable(),
        coverUrl: z.string().nullable(),
        seasonNumber: z.number().int().nullable(),
        quality: z.number().min(0).max(1),
        abovePrior: z.boolean(),
        popularity: z.number().min(0).max(1),
        semantic: z.number().nullable(),
      }),
    )
    .max(800),
});
export type CatalogPicks = z.infer<typeof CatalogPicksSchema>;
export const CatalogPickItemsQuerySchema = z.object({ ids: z.array(z.uuid()).min(1).max(300) });
export const CatalogPickItemsSchema = z.array(SlimMediaSchema).max(300);
