import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';
import {
  FEEDBACK_CATEGORIES,
  MEDIA_KINDS,
  MEDIA_RELATION_TYPES,
  MEDIA_STATUSES,
  NEWS_ITEM_STATUSES,
  NEWS_MEDIA_ROLES,
  NEWS_STATUSES,
  NEWS_TOPICS,
  NEWSROOM_RUN_STATUSES,
  type ExternalIds,
  type NewsroomStoryOutcome,
} from '@trackt/shared';

/**
 * The central slim catalog (ADR-0001): one row per work, only redistributable facts.
 * This schema belongs to the catalog service alone — instances share the zod contract
 * in @trackt/shared, not these tables. kind/status are text (not pgEnum) to keep the
 * two databases decoupled.
 */
export const catalogMedia = pgTable(
  'catalog_media',
  {
    /** Canonical uuidv5 assigned by the publisher — never generated here. */
    id: uuid('id').primaryKey(),
    kind: text('kind', { enum: MEDIA_KINDS }).notNull(),
    title: text('title').notNull(),
    synonyms: text('synonyms').array().notNull().default([]),
    year: integer('year'),
    status: text('status', { enum: MEDIA_STATUSES }),
    genres: text('genres').array().notNull().default([]),
    /** Episodes (series/anime season) or chapters (manga/webtoon); null for movies (ADR-0003). */
    partCount: integer('part_count'),
    /** Which season this row is, for series/anime split per season (ADR-0003); null otherwise. */
    seasonNumber: integer('season_number'),
    externalIds: jsonb('external_ids').$type<ExternalIds>().notNull().default({}),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    tags: text('tags')
      .array()
      .generatedAlwaysAs(sql`trackt_metadata_terms(metadata->'tags')`),
    moods: text('moods')
      .array()
      .generatedAlwaysAs(sql`trackt_metadata_terms(metadata->'moods')`),
    settings: text('settings')
      .array()
      .generatedAlwaysAs(sql`trackt_metadata_terms(metadata->'settings')`),
    universeTypes: text('universe_types')
      .array()
      .generatedAlwaysAs(sql`trackt_metadata_terms(metadata->'universeTypes')`),
    universes: text('universes')
      .array()
      .generatedAlwaysAs(sql`trackt_metadata_terms(metadata->'universes')`),
    // Ranking every candidate must not decompress the full provider payload.
    searchFormat: text('search_format').generatedAlwaysAs(sql`metadata->>'format'`),
    searchScore: text('search_score').generatedAlwaysAs(sql`metadata->>'providerScore'`),
    searchPopularity: text('search_popularity').generatedAlwaysAs(
      sql`metadata->>'providerPopularity'`,
    ),
    searchRatingCount: text('search_rating_count').generatedAlwaysAs(sql`metadata->>'ratingCount'`),
    description: text('description'),
    coverUrl: text('cover_url'),
    /** Wide header artwork (AniList `bannerImage`); enrichment, usually null. */
    bannerUrl: text('banner_url'),
    /** Movie runtime, or a season's typical episode runtime (ADR-0012). */
    runtimeMinutes: integer('runtime_minutes'),
    /**
     * Monotonic change cursor, bumped by trigger on every insert/update (see the
     * custom migration). Catalog version = max(seq). Requires a single-writer
     * publish path: concurrent writers can commit seq values out of order.
     */
    seq: bigint('seq', { mode: 'number' }).notNull().default(0),
    /**
     * Tombstone. The `/v1/catalog/changes` feed it was built to propagate
     * through is gone (ADR-0002); it now only hides a row from search and
     * relation reads, and blocks it as a relation endpoint. Republishing the
     * same canonical id clears it.
     */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index('catalog_media_seq_idx').on(t.seq),
    index('catalog_media_kind_idx').on(t.kind),
    index('catalog_media_year_idx').on(t.year),
    index('catalog_media_genres_gin_idx').using('gin', t.genres),
    index('catalog_media_tags_gin_idx').using('gin', t.tags),
    index('catalog_media_moods_gin_idx').using('gin', t.moods),
    index('catalog_media_settings_gin_idx').using('gin', t.settings),
    index('catalog_media_universe_types_gin_idx').using('gin', t.universeTypes),
    index('catalog_media_universes_gin_idx').using('gin', t.universes),
    // Typo-tolerant search indexes sit on the unaccented, lowercased expressions
    // rather than on the raw columns, in hand-written migrations 0009 and 0011:
    // drizzle-kit cannot express `immutable_unaccent(lower(...))` in a table
    // definition.
  ],
);

export const catalogMediaEmbedding = pgTable(
  'catalog_media_embedding',
  {
    mediaId: uuid('media_id')
      .primaryKey()
      .references(() => catalogMedia.id, { onDelete: 'cascade' }),
    model: text('model').notNull(),
    contentHash: text('content_hash').notNull(),
    embedding: vector('embedding', { dimensions: 384 }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('catalog_media_embedding_cosine_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
  ],
);

export const catalogMediaNeighbor = pgTable(
  'catalog_media_neighbor',
  {
    sourceId: uuid('source_id')
      .notNull()
      .references(() => catalogMediaEmbedding.mediaId, { onDelete: 'cascade' }),
    targetId: uuid('target_id')
      .notNull()
      .references(() => catalogMediaEmbedding.mediaId, { onDelete: 'cascade' }),
    similarity: real('similarity').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.sourceId, t.targetId] }),
    index('catalog_media_neighbor_target_idx').on(t.targetId),
    check('catalog_media_neighbor_no_self', sql`${t.sourceId} <> ${t.targetId}`),
  ],
);

// Rank is the array position. One indexed read returns the whole reserve list.
export const catalogMediaRecommendation = pgTable(
  'catalog_media_recommendation',
  {
    sourceId: uuid('source_id')
      .primaryKey()
      .references(() => catalogMedia.id, { onDelete: 'cascade' }),
    sourceSeq: bigint('source_seq', { mode: 'number' }).notNull(),
    version: integer('version').notNull(),
    popularity: real('popularity').notNull(),
    quality: real('quality').notNull(),
    targets: uuid('targets').array().notNull(),
    scores: real('scores').array().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'recommendation_scores_range',
      sql`${t.popularity} between 0 and 1 and ${t.quality} between 0 and 1`,
    ),
    check(
      'recommendation_targets',
      sql`cardinality(${t.targets}) = cardinality(${t.scores}) and cardinality(${t.targets}) <= 50 and not ${t.sourceId} = any(${t.targets})`,
    ),
  ],
);

/** Visible candidates, maintained by the catalog_media trigger in migration 0017. */
export const catalogShowcase = pgTable(
  'catalog_showcase',
  {
    id: uuid('id')
      .primaryKey()
      .references(() => catalogMedia.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: MEDIA_KINDS }).notNull(),
    title: text('title').notNull(),
    year: integer('year'),
    genres: text('genres').array().notNull(),
    status: text('status', { enum: MEDIA_STATUSES }),
    seasonNumber: integer('season_number'),
    hasCover: boolean('has_cover').notNull(),
    mainFormat: boolean('main_format').notNull(),
    audience: bigint('audience', { mode: 'bigint' }).notNull(),
  },
  (t) => [
    index('catalog_showcase_order_idx').on(
      t.kind,
      t.hasCover.desc(),
      t.mainFormat.desc(),
      t.audience.desc(),
      t.id,
    ),
    index('catalog_showcase_title_idx').on(
      t.kind,
      t.title,
      t.hasCover.desc(),
      t.seasonNumber.asc().nullsFirst(),
      t.id,
    ),
  ],
);

/**
 * Per-part facts for a work (ADR-0012): episode titles, runtimes and air dates.
 * Replaced wholesale by `PUT /v1/admin/media/:id/parts`; a work with no rows
 * here simply has no published part metadata.
 */
export const catalogMediaPart = pgTable(
  'catalog_media_part',
  {
    mediaId: uuid('media_id')
      .notNull()
      .references(() => catalogMedia.id, { onDelete: 'cascade' }),
    number: numeric('number', { precision: 8, scale: 2, mode: 'number' }).notNull(),
    title: text('title'),
    runtimeMinutes: integer('runtime_minutes'),
    airDate: date('air_date', { mode: 'string' }),
  },
  (t) => [primaryKey({ columns: [t.mediaId, t.number] })],
);

/**
 * Typed, directed edges between catalog works (ADR-0004) — the navigation layer
 * over ADR-0003's flat per-season rows. Stored in ONE direction only
 * (`from_id →type→ to_id`); the inverse reading (prequel/source/parent) is
 * derived by consumers via `relationLabel` in @trackt/shared, never stored.
 * `type` is text rather than a pgEnum for the same reason kind/status are: the
 * two databases stay decoupled.
 *
 * No `seq` and no `deleted_at`. The pull feed both would have served was removed
 * in ADR-0002, catalog version stays defined as max(catalog_media.seq), and an
 * edge has no lifecycle worth tombstoning — a bad one is a hard DELETE, and a
 * tombstoned endpoint already drops its edges via the read route's join.
 */
export const catalogMediaRelation = pgTable(
  'catalog_media_relation',
  {
    fromId: uuid('from_id')
      .notNull()
      .references(() => catalogMedia.id, { onDelete: 'cascade' }),
    toId: uuid('to_id')
      .notNull()
      .references(() => catalogMedia.id, { onDelete: 'cascade' }),
    type: text('type', { enum: MEDIA_RELATION_TYPES }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Type-inclusive so one pair can carry two true edges (a manga that is both
    // an anime's source and related to it), and so publishing is idempotent.
    primaryKey({ columns: [t.fromId, t.toId, t.type] }),
    // Reverse half of the bidirectional lookup (the `to_id = $1` branch).
    index('catalog_media_relation_to_idx').on(t.toId),
    // Load-bearing, not hygiene: with no self-edges possible, the read route's
    // two branches are provably disjoint and can UNION ALL without a dedup sort.
    check('catalog_media_relation_no_self', sql`${t.fromId} <> ${t.toId}`),
  ],
);

/* ------------------------------------------------------------------ *
 * News (ADR-0005). Central-only: instances read these through
 * `GET /v1/news`, exactly as they read media through federated search
 * (ADR-0002). No instance mirrors them, so — like
 * `catalog_media_relation` and for the same reason — none of these
 * tables carries `seq` or `deleted_at`. Catalog version stays defined
 * as max(catalog_media.seq).
 * ------------------------------------------------------------------ */

/**
 * The registry of RSS/Atom feeds the project operator has registered. Sources
 * are data, not code: adding one is an API call, not a redeploy, and disabling
 * one stops the agent reading it immediately (ADR-0005).
 */
export const newsSource = pgTable(
  'news_source',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    feedUrl: text('feed_url').notNull().unique(),
    homepageUrl: text('homepage_url'),
    /** Which kinds this outlet covers; advisory, steers the agent's attention. */
    kinds: text('kinds', { enum: MEDIA_KINDS }).array().notNull().default([]),
    enabled: boolean('enabled').notNull().default(true),
    /** Conditional-GET state, so a poll of an unchanged feed costs one 304. */
    etag: text('etag'),
    lastModified: text('last_modified'),
    lastPolledAt: timestamp('last_polled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [index('news_source_enabled_idx').on(t.enabled)],
);

/**
 * The dedup ledger: every feed entry ever seen. This is what stops the agent
 * rewriting the same story on the next run — enforced by the composite primary
 * key, not by asking a model to remember.
 *
 * `(source_id, guid)` rather than the URL alone, because feeds disagree about
 * canonical URLs (tracking parameters, http/https) while the guid is stable
 * within a feed by definition.
 */
export const newsSourceItem = pgTable(
  'news_source_item',
  {
    sourceId: uuid('source_id')
      .notNull()
      .references(() => newsSource.id, { onDelete: 'cascade' }),
    guid: text('guid').notNull(),
    url: text('url').notNull(),
    title: text('title').notNull(),
    /**
     * The entry's text as the feed carried it, plain and truncated, so a later run
     * can still write the story after the entry has scrolled off the feed.
     * Admin-only: never served publicly, and never shown as our own prose.
     */
    content: text('content'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    seenAt: timestamp('seen_at', { withTimezone: true }).notNull().defaultNow(),
    status: text('status', { enum: NEWS_ITEM_STATUSES }).notNull().default('pending'),
    /**
     * The article written from this item. `set null` rather than `cascade`: a
     * deleted article must not take the ledger row with it, or the next run
     * would treat the entry as unseen and write the story again.
     */
    articleId: uuid('article_id').references(() => newsArticle.id, { onDelete: 'set null' }),
  },
  (t) => [
    primaryKey({ columns: [t.sourceId, t.guid] }),
    // The agent's ingest step reads exactly this: what is still unwritten.
    index('news_source_item_status_idx').on(t.status, t.seenAt),
  ],
);

/**
 * An article. Created `draft` by whoever writes it (an operator by hand today,
 * the newsroom agent in Phase 4) and made public only by an explicit PATCH to
 * `published` — publication is human-gated by design (ADR-0005).
 *
 * `body` is markdown and, once the agent lands, model-authored: consumers must
 * render it through an allow-listed renderer, never as raw HTML.
 */
export const newsArticle = pgTable(
  'news_article',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: text('slug').notNull().unique(),
    title: text('title').notNull(),
    dek: text('dek'),
    body: text('body').notNull(),
    topic: text('topic', { enum: NEWS_TOPICS }).notNull(),
    kinds: text('kinds', { enum: MEDIA_KINDS }).array().notNull().default([]),
    coverUrl: text('cover_url'),
    status: text('status', { enum: NEWS_STATUSES }).notNull().default('draft'),
    /** Null until published; stamped by the publish transition, never by the client. */
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    // Serves the public feed's keyset scan whole: the WHERE on status, then the
    // (published_at DESC, id DESC) ordering the cursor pages through.
    index('news_article_feed_idx').on(t.status, t.publishedAt.desc(), t.id.desc()),
    // Array containment for the ?kind= filter.
    index('news_article_kinds_idx').using('gin', t.kinds),
    index('news_article_topic_idx').on(t.topic),
  ],
);

/** Attribution rows. PK on `(article_id, url)` makes re-submitting a source idempotent. */
export const newsArticleSource = pgTable(
  'news_article_source',
  {
    articleId: uuid('article_id')
      .notNull()
      .references(() => newsArticle.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    outlet: text('outlet').notNull(),
    title: text('title').notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.articleId, t.url] })],
);

/**
 * Which works a story is about. The FK to `catalog_media` is what keeps the link
 * honest: an article can only point at a work the catalog actually has, so no
 * model can invent a canonical id by writing one here (ADR-0001, ADR-0005).
 */
export const newsArticleMedia = pgTable(
  'news_article_media',
  {
    articleId: uuid('article_id')
      .notNull()
      .references(() => newsArticle.id, { onDelete: 'cascade' }),
    mediaId: uuid('media_id')
      .notNull()
      .references(() => catalogMedia.id, { onDelete: 'cascade' }),
    role: text('role', { enum: NEWS_MEDIA_ROLES }).notNull(),
  },
  (t) => [
    // Role-inclusive so the PK can't silently collapse two different readings.
    primaryKey({ columns: [t.articleId, t.mediaId, t.role] }),
    // Serves /v1/news/by-media — the media detail page's "In the news" block.
    index('news_article_media_media_idx').on(t.mediaId),
  ],
);

/**
 * One newsroom agent run: started when it begins, finished with its counts and
 * one outcome per story it took on. A run that dies stays `running`.
 */
export const newsroomRun = pgTable(
  'newsroom_run',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    status: text('status', { enum: NEWSROOM_RUN_STATUSES }).notNull().default('running'),
    model: text('model').notNull(),
    dryRun: boolean('dry_run').notNull().default(false),
    summary: jsonb('summary').$type<Record<string, unknown>>().notNull().default({}),
    stories: jsonb('stories').$type<NewsroomStoryOutcome[]>().notNull().default([]),
    error: text('error'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('newsroom_run_started_at_idx').on(t.startedAt.desc())],
);

/* ------------------------------------------------------------------ *
 * Feedback. One row per report filed from any instance's profile or media page.
 *
 * No `seq` and no `deleted_at`, for the same reason the news tables have
 * none: catalog version is max(catalog_media.seq), and a feedback report
 * is not catalog content — bumping the cursor for one would make every
 * instance resync its media because someone typed a bug report.
 * ------------------------------------------------------------------ */

export const feedback = pgTable(
  'feedback',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    category: text('category', { enum: FEEDBACK_CATEGORIES }).notNull(),
    message: text('message').notNull(),
    /** The page the report was filed from, as the client saw it. */
    route: text('route'),
    /**
     * The work a media-page report is about. Canonical, so it is the catalog's
     * own id when the work came from here — but deliberately not an FK: an
     * instance can report on a row this catalog never published, and an inbox
     * entry must survive the row it points at.
     */
    mediaId: uuid('media_id'),
    /** The title as the reporter saw it: the inbox reads without a lookup. */
    mediaTitle: text('media_title'),
    /** Which deployment it came from — added by the instance API, not the browser. */
    instanceUrl: text('instance_url'),
    appVersion: text('app_version'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // The only read this table has: newest first, for the operator's admin list.
  (t) => [index('feedback_created_at_idx').on(t.createdAt.desc())],
);
