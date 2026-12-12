import type { HistoryEntry } from '@trackt/shared';

/**
 * Layout for the History timeline (`docs/design/Timeline.dc.html`): one
 * horizontal axis of days, every title a bar from start to finish, packed into
 * the first lane where it overlaps nothing. Titles still going are packed first,
 * latest start first, so they hold the lanes nearest the arrow at today. Pure and
 * unit-agnostic — the caller picks the scale and measures labels; the result is
 * plain pixel offsets.
 */

export interface TimelineOptions {
  /** Today as an ISO date; the axis ends here. */
  today: string;
  /** Horizontal scale, pixels per day. */
  pxPerDay: number;
  /** Space before the first month and after today, in pixels. */
  padStart: number;
  padEnd: number;
  /** The width a title's label needs, so the lane packer never overlaps two. */
  labelWidth: (entry: HistoryEntry, single: boolean) => number;
  /** Minimum horizontal space between two items sharing a lane. */
  laneGap?: number;
  /**
   * A title still in progress with no check-in for longer than this stops at its
   * last one instead of running to today, so a forgotten show holds no lane.
   */
  staleAfterDays?: number;
  /** Length of the fading thread drawn after a stalled title's last check-in. */
  staleTail?: number;
  /**
   * When given, lanes are packed on this narrower footprint (the bar still wins
   * if wider) and each label then widens into the room left in its lane; one
   * that cannot widen all the way is `compact`, for the caller to truncate or
   * show on hover.
   */
  compactWidth?: (entry: HistoryEntry, single: boolean) => number;
  /**
   * When given, `min` or more one-day titles on the same day become a single
   * item of `width` pixels carrying them all in `group`.
   */
  group?: { min: number; width: number };
}

export interface TimelineItem {
  entry: HistoryEntry;
  x: number;
  /** The item's whole footprint: the wider of its bar and its label. */
  width: number;
  barWidth: number;
  lane: number;
  /** Started and finished the same day: drawn as a diamond, no bar. */
  single: boolean;
  /** In progress with no finish: the bar runs to today and ends in a ring. */
  ongoing: boolean;
  /** In progress but idle past `staleAfterDays`: the bar ends at the last check-in. */
  stale: boolean;
  /** Pixels of fading thread after the bar, for a stale title. */
  tail: number;
  /** Narrower than its full label, to save a lane: `width` is the room it has. */
  compact: boolean;
  /** Every title folded into this point (`entry` is the first), or null for one title. */
  group: HistoryEntry[] | null;
  /** Inclusive span in days, start to end. */
  days: number;
  start: string;
  end: string;
  /** Logged stretches, as offsets from `x`. */
  segments: { x: number; width: number }[];
}

export interface TimelineTick {
  x: number;
  year: number;
  /** 0-based month. */
  month: number;
}

export interface TimelineLayout {
  width: number;
  lanes: number;
  items: TimelineItem[];
  ticks: TimelineTick[];
  /** One band per calendar year (the arrow's gradient restarts every January). */
  years: { year: number; x: number; width: number }[];
  todayX: number;
  /** The x of 1 January of a year, for jumping the scroll there. */
  xOfYear: (year: number) => number;
}

const DAY_MS = 86_400_000;

export function dayNumber(iso: string): number {
  return (
    Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) /
    DAY_MS
  );
}

function isoOf(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The last check-in day reached from `start` without a break longer than
 * `bridge` days. An import stamps every part on the day it ran, so a lone
 * check-in years after the start is no evidence the title ran that long.
 */
function reachFrom(entry: HistoryEntry, start: string, bridge: number): string {
  let end = start;
  for (const session of entry.sessions) {
    if (session.to <= end) continue;
    if (dayNumber(session.from) - dayNumber(end) > bridge) break;
    end = session.to;
  }
  return end;
}

export function layoutTimeline(entries: HistoryEntry[], options: TimelineOptions): TimelineLayout {
  const {
    today,
    pxPerDay,
    padStart,
    padEnd,
    labelWidth,
    laneGap = 18,
    staleAfterDays = 45,
    staleTail = 36,
    compactWidth,
    group,
  } = options;
  const tToday = dayNumber(today);
  const earliest = entries.reduce((min, entry) => {
    const start = entry.startedAt ?? entry.loggedOn;
    return start < min ? start : min;
  }, today);
  const t0 = dayNumber(`${earliest.slice(0, 7)}-01`);
  const xOf = (day: number) => padStart + (day - t0) * pxPerDay;

  const rows = entries
    .map((entry) => {
      const start = entry.startedAt ?? entry.loggedOn;
      const last = reachFrom(entry, start, staleAfterDays);
      const open = entry.finishedAt === null && entry.status === 'in_progress';
      const stale = open && tToday - dayNumber(last) > staleAfterDays;
      const end = entry.finishedAt ?? (open && !stale ? today : last);
      return { entry, start, end: end < start ? start : end, open, stale };
    })
    .sort((a, b) => a.start.localeCompare(b.start) || a.entry.id.localeCompare(b.entry.id));

  // Points sharing a day (a whole library imported with one start date) fold into one.
  const groups = new Map<string, HistoryEntry[]>();
  if (group) {
    const byDay = new Map<string, HistoryEntry[]>();
    for (const row of rows) {
      if (row.start !== row.end || (row.open && !row.stale)) continue;
      byDay.set(row.start, [...(byDay.get(row.start) ?? []), row.entry]);
    }
    for (const [day, members] of byDay) if (members.length >= group.min) groups.set(day, members);
  }
  const folded = new Set([...groups.values()].flatMap((members) => members.slice(1)));
  const visible = rows.filter((row) => !folded.has(row.entry));

  const compactOf = new Map<TimelineItem, number>();
  const items = visible.map(({ entry, start, end, open, stale }): TimelineItem => {
    const members = groups.get(start)?.[0] === entry ? groups.get(start) : undefined;
    const s = dayNumber(start);
    const e = dayNumber(end) + 1;
    const ongoing = open && !stale;
    const single = start === end && !ongoing;
    const barWidth = single ? 14 : Math.max((e - s) * pxPerDay, 4);
    const tail = stale && !single ? staleTail : 0;
    const footprint = barWidth + (ongoing ? 8 : 0) + tail;
    const width = members && group ? group.width : Math.max(footprint, labelWidth(entry, single));
    const x = xOf(s);

    // Check-ins outside the dated span (an import stamps every part on the day it
    // ran) would draw past the bar, so they are clipped to it; with nothing left
    // the whole span reads as active.
    const clipped = entry.sessions
      .map((session) => ({
        from: session.from < start ? start : session.from,
        to: session.to > end ? end : session.to,
      }))
      .filter((session) => session.from <= session.to);
    const spans = clipped.length > 0 ? clipped : [{ from: start, to: end }];
    const segments = single
      ? []
      : spans.map((span) => ({
          x: (dayNumber(span.from) - s) * pxPerDay,
          width: (dayNumber(span.to) + 1 - dayNumber(span.from)) * pxPerDay,
        }));

    const item: TimelineItem = {
      entry,
      x,
      width,
      barWidth,
      lane: 0,
      single,
      ongoing,
      stale,
      tail,
      compact: false,
      group: members ?? null,
      days: Math.round(e - s),
      start,
      end,
      segments,
    };
    if (compactWidth && !members) {
      const narrow = Math.max(footprint, compactWidth(entry, single));
      if (narrow < width) compactOf.set(item, narrow);
    }
    return item;
  });

  // Lanes are packed on each item's narrow footprint when there is one, then every
  // label widens into whatever room its lane leaves before the next item.
  const full = new Map(items.map((item) => [item, item.width]));
  for (const [item, narrow] of compactOf) item.width = narrow;
  const lanes: TimelineItem[][] = [];
  const place = (item: TimelineItem) => {
    const right = item.x + item.width;
    let lane = lanes.findIndex((placed) =>
      placed.every(
        (other) => right + laneGap <= other.x || other.x + other.width + laneGap <= item.x,
      ),
    );
    if (lane < 0) lane = lanes.push([]) - 1;
    lanes[lane]!.push(item);
    item.lane = lane;
  };
  items
    .filter((item) => item.ongoing)
    .sort((a, b) => b.x - a.x)
    .forEach(place);
  items.filter((item) => !item.ongoing).forEach(place);
  for (const placed of lanes) {
    placed.sort((a, b) => a.x - b.x);
    placed.forEach((item, i) => {
      if (!compactOf.has(item)) return;
      const next = placed[i + 1];
      const room = next ? next.x - laneGap - item.x : Infinity;
      item.width = Math.max(item.width, Math.min(full.get(item)!, room));
      item.compact = item.width < full.get(item)!;
    });
  }

  const ticks: TimelineTick[] = [];
  const firstYear = Number(isoOf(t0).slice(0, 4));
  const lastYear = Number(today.slice(0, 4));
  for (let year = firstYear; year <= lastYear; year++) {
    for (let month = 0; month < 12; month++) {
      const day = Date.UTC(year, month, 1) / DAY_MS;
      if (day < t0) continue;
      if (day > tToday) break;
      ticks.push({ x: xOf(day), year, month });
    }
  }

  const years: TimelineLayout['years'] = [];
  for (let year = firstYear; year <= lastYear; year++) {
    const a = xOf(Date.UTC(year, 0, 1) / DAY_MS);
    const b = xOf(Date.UTC(year + 1, 0, 1) / DAY_MS);
    years.push({ year, x: a, width: b - a });
  }

  const todayX = xOf(tToday + 1);
  return {
    width: Math.max(todayX + padEnd, ...items.map((item) => item.x + item.width + 12)),
    lanes: Math.max(lanes.length, 1),
    items,
    ticks,
    years,
    todayX,
    xOfYear: (year) => xOf(Date.UTC(year, 0, 1) / DAY_MS),
  };
}
