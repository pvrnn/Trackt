import { useState } from 'react';
import { usePreferredKinds } from './profile.js';
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  type QueryClient,
} from '@tanstack/react-query';
import {
  LOG_DATE_FLOOR,
  MEDIA_KINDS,
  LogDatesSchema,
  MediaDetailSchema,
  metadataRuntimeMinutes,
  SHOWCASE_LIMIT,
  SHOWCASE_MAX_OFFSET,
  SearchResultSchema,
  type LogDates,
  type LogDatesBody,
  type LogStatus,
  type MediaDetail,
  type MediaKind,
  type SearchResult,
} from '@trackt/shared';
import { toError } from './http.js';
import { discoverFilterParams, type DiscoverFilters } from './search.js';
import { http, useIsAuthed } from './runtime.js';

/**
 * Fetch helpers for the media detail page. Mutations return nothing — the page
 * applies optimistic cache updates and re-syncs by invalidating the query.
 */

export async function fetchMediaDetail(idOrSlug: string): Promise<MediaDetail | null> {
  const response = await http().get(`media/${encodeURIComponent(idOrSlug)}`, {
    throwHttpErrors: false,
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`media responded ${response.status}`);
  return MediaDetailSchema.parse(await response.json());
}

/**
 * Media detail query — gated on session. `data === null` means a real 404
 * (the page shows "Not found"); a thrown error surfaces as `isError`.
 */
export function useMediaDetail(slug: string) {
  const isAuthed = useIsAuthed();
  return useQuery({
    queryKey: ['media', slug],
    queryFn: () => fetchMediaDetail(slug),
    enabled: isAuthed,
  });
}

/** One `GET /media/showcase` batch, plus the offset it was asked for. */
export interface ShowcasePage {
  offset: number;
  rows: SearchResult[];
  hasMore: boolean;
}

function showcaseKey(
  kind?: MediaKind | MediaKind[],
  year?: number,
  filters?: DiscoverFilters,
): unknown[] {
  return ['showcase', kind ?? 'all', year ?? 'all', ...discoverFilterParams(filters).key];
}

export async function fetchShowcasePage(
  offset: number,
  {
    kind,
    kinds,
    year,
    filters,
    signal,
  }: {
    kind?: MediaKind;
    kinds?: MediaKind[];
    year?: number;
    filters?: DiscoverFilters;
    signal?: AbortSignal;
  } = {},
): Promise<ShowcasePage> {
  const searchParams: Record<string, string> = {
    offset: String(offset),
    ...discoverFilterParams(filters).params,
  };
  if (kind) searchParams.kind = kind;
  else if (kinds) searchParams.kinds = kinds.join(',');
  if (year) searchParams.year = String(year);
  const response = await http().get('media/showcase', { signal, searchParams });
  const rows = SearchResultSchema.array().parse(await response.json());
  return { offset, rows, hasMore: response.headers.get('x-has-more') === 'true' };
}

/**
 * Puts a server-fetched first batch of the unfiltered shelf in the cache, so the
 * server render and the hydration render both draw the covers instead of an
 * empty wall. A no-op once the shelf is cached.
 */
export function seedShowcase(queryClient: QueryClient, page: ShowcasePage): void {
  const key = showcaseKey();
  if (queryClient.getQueryData(key)) return;
  queryClient.setQueryData(key, { pages: [page], pageParams: [0] });
}

export function useDiscoverShelf(
  kind?: MediaKind,
  year?: number,
  filters?: DiscoverFilters,
  browsing = true,
) {
  const { data: saved, isPending, isPaused } = usePreferredKinds();
  const [override, setOverride] = useState<string>();
  const showAll = !!saved && override === saved.join(',');
  const setShowAll = (all: boolean) => setOverride(all ? saved?.join(',') : undefined);
  const preferred =
    browsing && !kind && saved && saved.length < MEDIA_KINDS.length ? saved : undefined;
  const kinds = showAll ? undefined : preferred;
  const waiting = !kind && isPending && !isPaused;
  const shelf = useShowcase(
    kind ?? (kinds?.length === 1 ? kinds[0] : undefined),
    year,
    filters,
    browsing && !waiting,
    kinds && kinds.length > 1 ? kinds : undefined,
  );
  const hidePrevious = waiting || (!!kinds && shelf.isPlaceholder);
  return {
    ...shelf,
    data: hidePrevious ? [] : shelf.data,
    isPending: hidePrevious || shelf.isPending,
    preferred,
    showAll,
    setShowAll,
  };
}

export interface ShowcaseState {
  /** Every batch loaded so far, in shelf order. The band only ever reads the first. */
  data: SearchResult[];
  isPending: boolean;
  /**
   * The rows on screen belong to a previously selected kind/year while this
   * one loads (`keepPreviousData`). False for a background refetch of the key
   * already shown, which is why a shelf that is merely stale keeps its covers.
   */
  isPlaceholder: boolean;
  /** Whether the endpoint holds another batch past the ones loaded. */
  hasMore: boolean;
  /** Appends the next batch; a no-op once `hasMore` is false or one is in flight. */
  loadMore: () => void;
  /** True only while a `loadMore` is in flight, never during the first batch. */
  loadingMore: boolean;
}

/**
 * What this instance carries: the landing page's cover band, and Discover's
 * shelf for the state where nothing has been typed yet. Public — the endpoint
 * serves `verified` rows only and reads no session.
 *
 * `kind` narrows the sample to one kind (the shelf follows the filter chips);
 * the unfiltered call is the same one the band makes. `year` narrows it to one
 * release year, so Discover's year filter applies to the shelf as well as to
 * results.
 *
 * Batches accumulate so the shelf can be scrolled rather than paged: the endpoint
 * pages the same round-robin order by `offset` and answers `x-has-more`, and the
 * ceiling `SHOWCASE_MAX_OFFSET` is where `hasMore` stops exactly as search's does.
 * `keepPreviousData` holds the shelf a currently selected chip or year is
 * replacing, so the grid doesn't blank on every filter change.
 *
 * A failure is not worth surfacing here: a band is decoration above the fold
 * on a marketing page, and a browse shelf is a suggestion. `data` is `[]` for
 * both "failed" and "this instance has an empty catalog", which is the one state
 * callers have a fallback for.
 */
export function useShowcase(
  kind?: MediaKind,
  year?: number,
  filters?: DiscoverFilters,
  enabled = true,
  kinds?: MediaKind[],
): ShowcaseState {
  const result = useInfiniteQuery({
    enabled,
    queryKey: showcaseKey(kind ?? kinds, year, filters),
    placeholderData: keepPreviousData,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      fetchShowcasePage(pageParam, { kind, kinds, year, filters, signal }),
    getNextPageParam: (last): number | undefined => {
      if (!last.hasMore) return undefined;
      const next = last.offset + SHOWCASE_LIMIT;
      return next > SHOWCASE_MAX_OFFSET ? undefined : next;
    },
    // It changes when the catalog is populated, not between page views.
    staleTime: 5 * 60_000,
    retry: false,
  });

  const { fetchNextPage, hasNextPage, isFetchingNextPage } = result;
  const loadMore = () => {
    if (!hasNextPage || isFetchingNextPage) return;
    void fetchNextPage();
  };

  return {
    data: (result.data?.pages ?? []).flatMap((page) => page.rows),
    isPending: result.isPending,
    isPlaceholder: result.isPlaceholderData,
    hasMore: hasNextPage,
    loadMore,
    loadingMore: isFetchingNextPage,
  };
}

/**
 * The lowest 1..limit part not yet ticked off, or null when they all are —
 * what the media page's "✓ WATCH E13" button offers next.
 *
 * A scan rather than a materialised range: the array version allocated one
 * element per part on every render, and a manga carries hundreds of chapters.
 */
export function firstUnwatched(watched: ReadonlySet<number>, limit: number): number | null {
  for (let n = 1; n <= limit; n++) if (!watched.has(n)) return n;
  return null;
}

/**
 * The viewer's *position*: the highest N with every part 1..N checked in.
 *
 * Not `watched.size`, and the difference is the whole reason this exists.
 * Progress can be sparse — someone who ticked episodes 1, 2 and 9 has a count
 * of three and a position of two — and a slider showing three would claim they
 * had seen episode 3. The count still has a place (it is what "X of N" means);
 * the position is what a control that sets a range may honestly show.
 */
export function progressUpTo(watched: ReadonlySet<number>): number {
  let n = 0;
  while (watched.has(n + 1)) n++;
  return n;
}

/**
 * How many parts one block covers when the work has no volume count of its
 * own (`Mobile Media.dc.html`, "VOLUMES, NOT CHAPTERS"): 312 chapters becomes 8
 * rows of 40, each with its own count and bar, so where you are in the whole
 * work fits on one screen. A block of forty is not a volume — see
 * `volumeBlocks` for the print works that have one.
 */
export const PART_BLOCK_SIZE = 40;

/**
 * The published volume count a provider stated, or null.
 *
 * AniList fills it for print works and nothing else does; the seed carries the
 * total only, which is why a volume's chapter span is derived below.
 */
export function volumeCount(metadata: Record<string, unknown>): number | null {
  const value = metadata.volumes;
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

/**
 * How many parts to list: the final count, or for a print work still publishing
 * the catalog's `metadata.latestChapter` — a running count that can lag, so
 * never fewer than the highest part checked in. Null when neither is known.
 */
export function listedPartCount(
  detail: Pick<MediaDetail, 'kind' | 'partCount' | 'metadata'>,
  watched: Iterable<number>,
): number | null {
  if (detail.partCount !== null) return detail.partCount;
  if (detail.kind !== 'manga' && detail.kind !== 'webtoon') return null;
  const latest = detail.metadata.latestChapter;
  if (typeof latest !== 'number' || !Number.isInteger(latest) || latest <= 0) return null;
  let listed = latest;
  for (const number of watched) if (number > listed) listed = number;
  return listed;
}

export type MediaFact =
  | { key: 'status'; value: string; airing: boolean }
  | { key: 'released' | 'ended'; value: string }
  | { key: 'studio' | 'createdBy' | 'platforms' | 'genres' | 'alsoKnownAs'; value: string[] }
  | { key: 'runtime' | 'volumes'; value: number };

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v !== '') : [];

const creativeRoles = new Set([
  'Creator',
  'Original Creator',
  'Director',
  'Author',
  'Story',
  'Story & Art',
  'Art',
  'Original Story',
  'Writer',
  'Screenplay',
  'Script',
  'Series Composition',
  'Developer',
]);

export function principalCreators(meta: Record<string, unknown>): string[] {
  const names = new Set<string>();
  for (const field of ['creators', 'directors', 'authors', 'writers', 'developers']) {
    for (const name of strings(meta[field])) {
      if (name.trim()) names.add(name.trim());
      if (names.size === 2) return [...names];
    }
  }
  for (const credit of Array.isArray(meta.credits) ? meta.credits : []) {
    if (!credit || typeof credit !== 'object') continue;
    const { role, name } = credit;
    if (creativeRoles.has(role) && typeof name === 'string' && name.trim()) names.add(name.trim());
    if (names.size === 2) break;
  }
  return [...names];
}

/**
 * The FACTS strip: what the catalog states about a work, in display order. A
 * fact the provider did not publish is left out, never filled with a dash.
 * Dates are returned as given (`2024-02-02`, or partial like `2024`).
 */
export function mediaFacts(media: MediaDetail): MediaFact[] {
  const meta = media.metadata;
  const facts: MediaFact[] = [];
  const status =
    media.status?.toUpperCase() ??
    (typeof meta.igdbStatus === 'string' ? meta.igdbStatus.toUpperCase() : null);
  if (status) {
    facts.push({
      key: 'status',
      value: status,
      airing: media.status === 'airing' || media.status === 'publishing',
    });
  }
  const released =
    media.releaseDate ??
    (typeof meta.startDate === 'string' ? meta.startDate : null) ??
    (media.year !== null ? String(media.year) : null);
  if (released) facts.push({ key: 'released', value: released });
  if (media.status === 'ended' && typeof meta.endDate === 'string' && meta.endDate !== '') {
    facts.push({ key: 'ended', value: meta.endDate });
  }
  const studios = strings(meta.studios);
  if (studios.length > 0) facts.push({ key: 'studio', value: studios.slice(0, 2) });
  const creators = principalCreators(meta);
  if (creators.length > 0) facts.push({ key: 'createdBy', value: creators });
  const platforms = strings(meta.platforms);
  if (platforms.length > 0) facts.push({ key: 'platforms', value: platforms });
  const runtime = metadataRuntimeMinutes(meta);
  if (runtime !== undefined) facts.push({ key: 'runtime', value: runtime });
  const volumes = volumeCount(meta);
  if (volumes !== null) facts.push({ key: 'volumes', value: volumes });
  if (media.genres.length > 0) facts.push({ key: 'genres', value: media.genres });
  if (media.synonyms.length > 0) facts.push({ key: 'alsoKnownAs', value: media.synonyms });
  return facts;
}

/** One block of parts, with the viewer's position folded in. */
export interface PartBlock {
  /** 1-based; `Volume 3`, `Episodes 41–80`. */
  index: number;
  from: number;
  to: number;
  size: number;
  /** Parts of this block at or below the position — 0..size. */
  done: number;
  complete: boolean;
  /** Started but not finished: what earns the pink half-state. */
  partial: boolean;
}

/** A 1-based run of parts: one block's or one volume's chapters. */
export interface PartSpan {
  from: number;
  to: number;
}

/** Fold the viewer's position into spans: what each block has done, and its state. */
function foldBlocks(spans: PartSpan[], position: number): PartBlock[] {
  return spans.map(({ from, to }, offset) => {
    const span = to - from + 1;
    const done = Math.min(Math.max(position - from + 1, 0), span);
    return {
      index: offset + 1,
      from,
      to,
      size: span,
      done,
      complete: done >= span,
      partial: done > 0 && done < span,
    };
  });
}

/**
 * Chop a work into blocks, or return none when it is short enough to list part
 * by part. The threshold is the block size itself: a 26-episode season is 26
 * rows, which is a list; a 312-chapter manga is 8 rows, which is a map.
 */
export function partBlocks(total: number, position: number, size = PART_BLOCK_SIZE): PartBlock[] {
  if (total <= size) return [];
  const spans: PartSpan[] = [];
  for (let from = 1; from <= total; from += size) {
    spans.push({ from, to: Math.min(total, from + size - 1) });
  }
  return foldBlocks(spans, position);
}

/**
 * The chapter span of each published volume.
 *
 * No provider publishes per-volume chapter counts — AniList carries the two
 * totals and nothing between them — so a volume's chapters are the total spread
 * as evenly as it divides: the count and the volume are real, a boundary may be
 * off by a chapter. Null when the two totals cannot describe volumes at all
 * (more volumes than chapters, or a single volume, which needs no map).
 */
export function volumeBounds(chapters: number, volumes: number): PartSpan[] | null {
  if (volumes < 2 || chapters < volumes) return null;
  const base = Math.floor(chapters / volumes);
  const remainder = chapters % volumes;
  const spans: PartSpan[] = [];
  let from = 1;
  for (let index = 0; index < volumes; index++) {
    const to = from + base + (index < remainder ? 1 : 0) - 1;
    spans.push({ from, to });
    from = to + 1;
  }
  return spans;
}

/** The volumes of a print work as blocks, with the viewer's position folded in. */
export function volumeBlocks(chapters: number, volumes: number, position: number): PartBlock[] {
  const bounds = volumeBounds(chapters, volumes);
  return bounds ? foldBlocks(bounds, position) : [];
}

/** How the parts of one work are grouped, and what to call the groups. */
export interface PartLayout {
  /** The volume count when the section is split by volume; null when it is not. */
  volumes: number | null;
  blocks: PartBlock[];
}

/**
 * Group a work's parts the way the work is actually published: by volume when
 * the catalog states a count, otherwise in blocks of forty. `volumes` doubles
 * as the label switch — a null there means these blocks are not volumes and
 * must not be named as one.
 */
export function partLayout(
  detail: Pick<MediaDetail, 'kind' | 'metadata'>,
  total: number | null,
  position: number,
): PartLayout {
  const print = detail.kind === 'manga' || detail.kind === 'webtoon';
  const volumes = print && total !== null ? volumeCount(detail.metadata) : null;
  if (volumes !== null && total !== null) {
    const blocks = volumeBlocks(total, volumes, position);
    if (blocks.length > 0) return { volumes, blocks };
  }
  return { volumes: null, blocks: total !== null ? partBlocks(total, position) : [] };
}

/**
 * The rows an opened block actually renders: a window around where you are
 * (`Mobile Media.dc.html`, "ROWS LOAD IN A WINDOW") — two behind, the next one,
 * three ahead. Never the whole block, never the whole work; travelling further
 * than that is the slider's job, not scrolling's.
 *
 * When the position is outside the block the window starts at its beginning,
 * which is what makes an untouched volume open on its first chapter.
 */
export function partWindow(from: number, to: number, position: number, span = 6): number[] {
  const anchor = position >= from && position <= to ? position : from - 1;
  const start = Math.max(from, anchor - 2);
  const end = Math.min(to, start + span - 1);
  const rows: number[] = [];
  for (let n = start; n <= end; n++) rows.push(n);
  return rows;
}

/** `[1, 2, …, upTo]` — the watched list a position implies, for optimistic patches. */
export function partsUpTo(upTo: number): number[] {
  return Array.from({ length: Math.max(0, upTo) }, (_, i) => i + 1);
}

/**
 * What a status change does to the log's dates, mirroring the server's rules
 * (ADR-0007) so the stamped value shows the instant the status pill changes
 * instead of a request later. The server is still the authority — this feeds
 * the optimistic patch, which the following invalidation overwrites.
 */
export function stampedDates(status: LogStatus | null, current: LogDates, today: string): LogDates {
  if (status === null || status === 'planned') return { startedAt: null, finishedAt: null };
  const startedAt = current.startedAt ?? today;
  if (status === 'completed') return { startedAt, finishedAt: current.finishedAt ?? today };
  if (status === 'in_progress') return { startedAt, finishedAt: null };
  // paused / dropped: neither finishes the work, so the finish date stands.
  return { startedAt, finishedAt: current.finishedAt };
}

/**
 * The three checks the log-date form runs before it sends anything, mirroring
 * the server's exactly so the common typo never round-trips. The server keeps
 * them too — a client is not a validator — but a "dates can't be in the future"
 * that arrives as a 400 half a second later reads as a bug in the picker.
 *
 * Returns the problem as display copy, or null when the pair is sound. Both
 * clients call it: web's two `YYYY-MM-DD` fields and the app's native date
 * pickers can produce different mistakes, and neither may accept what the other
 * rejects.
 */
export function validateLogDates(dates: LogDates, today: string): string | null {
  const { startedAt, finishedAt } = dates;
  for (const value of [startedAt, finishedAt]) {
    if (value === null) continue;
    if (value < LOG_DATE_FLOOR) return `Dates start at ${LOG_DATE_FLOOR} — check the year.`;
    if (value > today) return 'Dates can’t be in the future.';
  }
  if (startedAt !== null && finishedAt !== null && finishedAt < startedAt) {
    return 'The finish date is before the start date.';
  }
  return null;
}

/**
 * Every cached view derived from tracking data. One check-in changes the media
 * detail, the home dashboard (up next, in progress, stats) *and* the profile
 * activity feed — so a mutation that invalidates only its own page leaves the
 * others serving stale cache. That cache survives client-side navigation, so
 * the staleness lasted until a hard reload built a fresh QueryClient.
 *
 * `['media']` is a prefix: it matches every `['media', slug]` entry.
 */
const TRACKING_KEYS = [['media'], ['home'], ['profile'], ['history'], ['trophies']] as const;

export async function invalidateTracking(queryClient: QueryClient): Promise<void> {
  await Promise.all(TRACKING_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}

async function mutate(
  path: string,
  method: 'PUT' | 'PATCH' | 'DELETE',
  body?: unknown,
): Promise<void> {
  const api = http();
  try {
    await api(path, { method, ...(body !== undefined ? { json: body } : {}) });
  } catch (error) {
    throw await toError(error, `${method} ${path}`);
  }
}

export const trackingApi = {
  setStatus: (id: string, status: LogStatus) => mutate(`media/${id}/log`, 'PUT', { status }),
  clearStatus: (id: string) => mutate(`media/${id}/log`, 'DELETE'),
  setScore: (id: string, score: number) => mutate(`media/${id}/rating`, 'PUT', { score }),
  clearScore: (id: string) => mutate(`media/${id}/rating`, 'DELETE'),
  checkIn: (id: string, number: number) => mutate(`media/${id}/progress/${number}`, 'PUT'),
  /**
   * "I am at part N": marks 1..upTo seen and clears anything past it, in one
   * request. `0` clears the work's progress.
   */
  setProgress: (id: string, upTo: number) => mutate(`media/${id}/progress`, 'PUT', { upTo }),
  uncheck: (id: string, number: number) => mutate(`media/${id}/progress/${number}`, 'DELETE'),
  favorite: (id: string) => mutate(`media/${id}/favorite`, 'PUT'),
  unfavorite: (id: string) => mutate(`media/${id}/favorite`, 'DELETE'),
  /**
   * Manual date correction (ADR-0007). The only tracking call that returns a
   * value: the server merges the patch against the stored row, so what the log
   * now says is not derivable from the request alone.
   */
  setDates: async (id: string, body: LogDatesBody): Promise<LogDates> => {
    try {
      const response = await http().patch(`media/${id}/log`, { json: body });
      return LogDatesSchema.parse(await response.json());
    } catch (error) {
      throw await toError(error, `PATCH media/${id}/log`);
    }
  },
};
