import { HTTPError } from 'ky';
import { useQuery } from '@tanstack/react-query';
import {
  ApiErrorSchema,
  HomeSummarySchema,
  PicksSchema,
  PicksAnswerSchema,
  type Picks,
  trackingVerbLabel,
  type ActivityEntry,
  type HomeSummary,
  type UpNextEntry,
} from '@trackt/shared';
import { toError } from './http.js';
import { http, useIsAuthed, useViewerId } from './runtime.js';

/** Fetch the authenticated home dashboard summary. */
export async function fetchHomeSummary(): Promise<HomeSummary> {
  try {
    return HomeSummarySchema.parse(await http().get('me/home').json());
  } catch (error) {
    throw await toError(error, 'home summary');
  }
}

/** Home dashboard query — gated on an active session so it never fires signed-out. */
export function useHomeSummary() {
  const isAuthed = useIsAuthed();
  return useQuery({ queryKey: ['home'], queryFn: fetchHomeSummary, enabled: isAuthed });
}

/**
 * Identifies the *part* a one-tap check-in logged, not the title it belongs to.
 *
 * The home page marks a card done optimistically and needs to know when that
 * mark is spent. Keyed on `entry.id` alone it never was: the refetched summary
 * keeps the same media id and only advances `next`, so the card stayed
 * `✓ WATCHED` and its button stayed inert — one check-in per title per page
 * load, until a full reload built a fresh dashboard.
 *
 * Takes the two fields rather than the whole entry, so the mobile client can
 * key the same set from a queued `PartWrite`, which is all that survives a
 * write paused offline.
 */
export function upNextPartKey(entry: Pick<UpNextEntry, 'id' | 'next'>): string {
  return `${entry.id}:${entry.next}`;
}

/**
 * The verb an activity row reads as, capitalised: a check-in says 'Watched' or
 * 'Read' depending on the media kind. Shared by the home and profile feeds,
 * which differ only in casing (`.toLowerCase()` mid-sentence).
 */
export function activityVerbLabel(entry: ActivityEntry): string {
  switch (entry.verb) {
    case 'checked_in':
      return trackingVerbLabel(entry.kind);
    case 'rated':
      return 'Rated';
    case 'status':
      return 'Marked';
  }
}

/** Compact relative timestamp for activity rows: 2H, 1D, 3W. */
export function relativeTime(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 60) return `${minutes}M`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}H`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}D`;
  return `${Math.round(days / 7)}W`;
}

export function usePicks() {
  const viewer = useViewerId();
  return useQuery({
    queryKey: ['home', 'picks', viewer],
    enabled: !!viewer,
    staleTime: 300_000,
    refetchInterval: 6 * 60 * 60_000,
    queryFn: async () => PicksSchema.parse(await http().get('me/picks').json()),
  });
}

export function isPipMonthlyLimit(error: unknown) {
  return (
    error instanceof HTTPError &&
    error.response.status === 429 &&
    ApiErrorSchema.safeParse(error.data).data?.error === 'pip_monthly_limit'
  );
}

export async function askForPicks(messages: string[]) {
  return PicksAnswerSchema.parse(
    await http().post('me/picks/chat', { json: { messages }, timeout: 55000, retry: 0 }).json(),
  );
}

export function previewPicks({ shelves, preview }: Picks) {
  if (preview) return preview;
  return Array.from({ length: 4 }, (_, i) =>
    shelves
      .filter((s) => (s.type ? s.type === 'top' : !s.genre))
      .flatMap(({ items }) => (items[i] ? [items[i]] : [])),
  )
    .flat()
    .slice(0, 4);
}
