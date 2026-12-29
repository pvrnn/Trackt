import { z } from 'zod';

/** Media types Trackt can track. Webtoons rely on user-created entries (PRD §3.5). */
export const MEDIA_KINDS = ['movie', 'series', 'anime', 'manga', 'webtoon', 'game'] as const;
export const MediaKindSchema = z.enum(MEDIA_KINDS);
export type MediaKind = z.infer<typeof MediaKindSchema>;
export const PreferredKindsSchema = z
  .array(MediaKindSchema)
  .min(1)
  .max(MEDIA_KINDS.length)
  .refine((kinds) => new Set(kinds).size === kinds.length, 'Choose each kind once');
export const WATCHABLE_KINDS: readonly MediaKind[] = ['movie', 'series', 'anime'];

/** Publication/airing status of a work. */
export const MEDIA_STATUSES = ['announced', 'airing', 'publishing', 'ended', 'cancelled'] as const;
export const MediaStatusSchema = z.enum(MEDIA_STATUSES);
export type MediaStatus = z.infer<typeof MediaStatusSchema>;

/**
 * Discover's status filter. `ongoing` is airing and publishing together: the
 * catalog stores running manga as `airing`, so a print-only value would miss them.
 */
export const STATUS_FILTERS = ['announced', 'ongoing', 'ended', 'cancelled'] as const;
export const StatusFilterSchema = z.enum(STATUS_FILTERS);
export type StatusFilter = z.infer<typeof StatusFilterSchema>;

export function mediaStatusesFor(filter: StatusFilter): MediaStatus[] {
  return filter === 'ongoing' ? ['airing', 'publishing'] : [filter];
}

/** Most genre suggestions one `?q=` lookup returns. */
export const GENRE_SUGGESTION_LIMIT = 12;

/** A genre lookup's text: matched anywhere in the tag, case-insensitively. */
export const GenreQuerySchema = z.string().trim().toLowerCase().pipe(z.string().min(1).max(64));

/** How many genres one search may require at once; each one narrows further. */
export const MAX_GENRE_FILTERS = 5;

/** Genres as a CSV (`?genres=action,comedy`). Genre tags are lowercase and comma-free. */
export const GenreListSchema = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean),
  )
  .pipe(z.array(z.string().min(1).max(64)).min(1).max(MAX_GENRE_FILTERS));

/** Where a catalog entry came from: an upstream metadata provider or a user. */
export const MEDIA_SOURCES = ['provider', 'user'] as const;
export const MediaSourceSchema = z.enum(MEDIA_SOURCES);
export type MediaSource = z.infer<typeof MediaSourceSchema>;

/** Moderation state for user-created entries (usable immediately, verified later). */
export const MODERATION_STATUSES = ['verified', 'unverified', 'rejected'] as const;
export const ModerationStatusSchema = z.enum(MODERATION_STATUSES);
export type ModerationStatus = z.infer<typeof ModerationStatusSchema>;

/** A user's tracking status for a work. */
export const LOG_STATUSES = ['planned', 'in_progress', 'completed', 'dropped', 'paused'] as const;
export const LogStatusSchema = z.enum(LOG_STATUSES);
export type LogStatus = z.infer<typeof LogStatusSchema>;

/** Structural units a user can check in; whole-work kinds such as movies and games have none. */
export const PART_KINDS = ['season', 'episode', 'volume', 'chapter'] as const;
export const PartKindSchema = z.enum(PART_KINDS);
export type PartKind = z.infer<typeof PartKindSchema>;

/** The part kind check-ins create per media kind; null = whole-work tracking. */
export const PART_KIND_BY_MEDIA: Record<
  MediaKind,
  Extract<PartKind, 'episode' | 'chapter'> | null
> = {
  movie: null,
  game: null,
  series: 'episode',
  anime: 'episode',
  manga: 'chapter',
  webtoon: 'chapter',
};

/** The user-facing verb for tracking a media kind. */
export type TrackingVerb = 'watch' | 'read' | 'play';

/**
 * The verb each media kind is tracked with. Exhaustive over MediaKind on
 * purpose: a newly added kind must pick a side here rather than fall through a
 * default and silently render "Watched" on a comic.
 */
export const TRACKING_VERB_BY_MEDIA: Record<MediaKind, TrackingVerb> = {
  movie: 'watch',
  game: 'play',
  series: 'watch',
  anime: 'watch',
  manga: 'read',
  webtoon: 'read',
};

const TRACKING_VERB_FORMS: Record<TrackingVerb, Record<'present' | 'past', string>> = {
  watch: { present: 'Watch', past: 'Watched' },
  read: { present: 'Read', past: 'Read' },
  play: { present: 'Play', past: 'Played' },
};

/**
 * The word a check-in reads as for a kind: 'Watch'/'Watched', 'Read', or
 * 'Play'/'Played'. Returned capitalised;
 * callers case it for their surface — `.toUpperCase()` on buttons,
 * `.toLowerCase()` mid-sentence.
 */
export function trackingVerbLabel(kind: MediaKind, tense: 'present' | 'past' = 'past'): string {
  return TRACKING_VERB_FORMS[TRACKING_VERB_BY_MEDIA[kind]][tense];
}

/**
 * How one work relates to another (ADR-0004). An edge is always stored in the
 * FORWARD direction: `A →sequel→ B` means B is A's sequel, `A →adaptation→ B`
 * means B adapts A, `A →spinoff→ B` means B spins off A, `A →remake→ B`
 * means B remakes A. `related` is symmetric and publishers emit it once. Reading
 * an edge backwards never produces one of these values — it produces a label
 * (see MEDIA_RELATION_LABELS).
 */
export const MEDIA_RELATION_TYPES = [
  'sequel',
  'adaptation',
  'spinoff',
  'related',
  'remake',
] as const;
export const MediaRelationTypeSchema = z.enum(MEDIA_RELATION_TYPES);
export type MediaRelationType = z.infer<typeof MediaRelationTypeSchema>;

/** Which way an edge was traversed to reach the work being displayed. */
export const RELATION_DIRECTIONS = ['forward', 'reverse'] as const;
export const RelationDirectionSchema = z.enum(RELATION_DIRECTIONS);
export type RelationDirection = z.infer<typeof RelationDirectionSchema>;

/**
 * The vocabulary a relation *renders* under: the stored types plus the
 * reverse readings. Deliberately a separate type from
 * MEDIA_RELATION_TYPES, which constrains database columns — `prequel` must
 * never reach one. Listed in display order; consumers group sections by it.
 */
export const MEDIA_RELATION_LABELS = [
  'prequel',
  'sequel',
  'source',
  'adaptation',
  'spinoff',
  'parent',
  'original',
  'remake',
  'related',
] as const;
export const MediaRelationLabelSchema = z.enum(MEDIA_RELATION_LABELS);
export type MediaRelationLabel = z.infer<typeof MediaRelationLabelSchema>;

/** How a stored type reads when the edge is traversed backwards. */
export const REVERSE_RELATION_LABEL: Record<MediaRelationType, MediaRelationLabel> = {
  sequel: 'prequel',
  adaptation: 'source',
  spinoff: 'parent',
  related: 'related',
  remake: 'original',
};

/**
 * The label an edge renders under, given the direction it was traversed. The
 * `forward` branch returning `type` unchanged is what makes every stored type a
 * valid label — the compiler enforces that superset relationship here, so it
 * needs no runtime assertion.
 */
export function relationLabel(
  type: MediaRelationType,
  direction: RelationDirection,
): MediaRelationLabel {
  return direction === 'forward' ? type : REVERSE_RELATION_LABEL[type];
}

/** Privacy levels, applied per profile section / list (PRD §3.4). */
export const VISIBILITIES = ['public', 'followers', 'private'] as const;
export const VisibilitySchema = z.enum(VISIBILITIES);
export type Visibility = z.infer<typeof VisibilitySchema>;

/** Per-instance roles (PRD §7). */
export const USER_ROLES = ['user', 'moderator', 'admin'] as const;
export const UserRoleSchema = z.enum(USER_ROLES);
export type UserRole = z.infer<typeof UserRoleSchema>;

/**
 * External provider IDs stored per media, e.g. {"tmdb": 123, "anilist": 456}.
 * Enables dedup, cross-import, and provider switching (PRD §4).
 */
export const ExternalIdsSchema = z.record(z.string(), z.union([z.string(), z.number()]));
export type ExternalIds = z.infer<typeof ExternalIdsSchema>;

export function metadataRuntimeMinutes(meta: Record<string, unknown>): number | undefined {
  // Each importer names it differently: AniList `duration`, TMDB movies `runtime`, TMDB series `episodeRuntime`.
  return [meta.duration, meta.runtime, meta.episodeRuntime].find(
    (value): value is number =>
      typeof value === 'number' && Number.isSafeInteger(value) && value > 0,
  );
}
