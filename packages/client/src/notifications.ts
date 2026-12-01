import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  NOTIFICATION_TYPE_BY_KIND,
  NotificationListSchema,
  type Notification,
  type NotificationList,
  type NotificationType,
} from '@trackt/shared';
import { toError } from './http.js';
import { http, useIsAuthed } from './runtime.js';

/**
 * The bell: one list for the web panel and the mobile screen. Read state is
 * patched into the cache before the write lands, so a row goes quiet on the
 * tap rather than a round trip later.
 */

export const notificationsKey = ['notifications'] as const;

/** The bell is on every page; a minute is as fresh as anything in it needs to be. */
const POLL_MS = 60_000;

export async function fetchNotifications(): Promise<NotificationList> {
  try {
    return NotificationListSchema.parse(await http().get('me/notifications').json());
  } catch (error) {
    throw await toError(error, 'notifications');
  }
}

export function useNotifications() {
  const isAuthed = useIsAuthed();
  return useQuery({
    queryKey: notificationsKey,
    queryFn: fetchNotifications,
    enabled: isAuthed,
    refetchInterval: (query) => (query.state.status === 'error' ? false : POLL_MS),
  });
}

export const notificationsApi = {
  markRead: async (ids: readonly string[]) => {
    try {
      await http().post('me/notifications/read', { json: { ids } });
    } catch (error) {
      throw await toError(error, 'mark notifications read');
    }
  },
};

export function markReadInList(list: NotificationList, ids: readonly string[]): NotificationList {
  const marking = new Set(ids);
  const notifications = list.notifications.map((item) =>
    marking.has(item.id) && !item.read ? { ...item, read: true } : item,
  );
  return { notifications, unread: notifications.filter((item) => !item.read).length };
}

/** Pass the ids to mark; "mark all read" passes every unread id in the list. */
export function useMarkNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: readonly string[]) => notificationsApi.markRead(ids),
    onMutate: async (ids) => {
      await queryClient.cancelQueries({ queryKey: notificationsKey });
      const previous = queryClient.getQueryData<NotificationList>(notificationsKey);
      if (previous) queryClient.setQueryData(notificationsKey, markReadInList(previous, ids));
      return { previous };
    },
    onError: (_error, _ids, context) => {
      if (context?.previous) queryClient.setQueryData(notificationsKey, context.previous);
    },
  });
}

export function unreadIds(list: NotificationList | undefined): string[] {
  return list?.notifications.filter((item) => !item.read).map((item) => item.id) ?? [];
}

export function notificationType(item: Notification): NotificationType {
  return NOTIFICATION_TYPE_BY_KIND[item.kind];
}

export const NOTIFICATION_GROUPS = ['today', 'week', 'earlier'] as const;
export type NotificationGroup = (typeof NOTIFICATION_GROUPS)[number];

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** TODAY, THIS WEEK (the six days before), EARLIER — in the reader's own day. */
export function notificationGroup(at: string, now: Date): NotificationGroup {
  const day = startOfDay(new Date(at));
  const today = startOfDay(now);
  if (day >= today) return 'today';
  if (day >= today - 6 * 86_400_000) return 'week';
  return 'earlier';
}

export function groupNotifications<T extends { at: string }>(
  items: readonly T[],
  now: Date,
): { group: NotificationGroup; items: T[] }[] {
  return NOTIFICATION_GROUPS.map((group) => ({
    group,
    items: items.filter((item) => notificationGroup(item.at, now) === group),
  })).filter((entry) => entry.items.length > 0);
}

/**
 * How old a row is, as the design writes it: `NOW`, `12 MIN AGO`, `3 H AGO`,
 * `YESTERDAY`, a weekday within the week, then a date. Each app words it.
 */
export type NotificationAge =
  | { unit: 'now' }
  | { unit: 'minutes'; count: number }
  | { unit: 'hours'; count: number }
  | { unit: 'yesterday' }
  | { unit: 'weekday'; date: Date }
  | { unit: 'date'; date: Date };

export function notificationAge(at: string, now: Date): NotificationAge {
  const date = new Date(at);
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (days <= 0) {
    if (minutes < 1) return { unit: 'now' };
    if (minutes < 60) return { unit: 'minutes', count: minutes };
    return { unit: 'hours', count: Math.floor(minutes / 60) };
  }
  if (days === 1) return { unit: 'yesterday' };
  if (days < 7) return { unit: 'weekday', date };
  return { unit: 'date', date };
}

/**
 * A news row is one sentence with the work's name in bold. Headlines usually
 * name the work already; when one doesn't, the name leads.
 */
export function emphasizeTitle(
  text: string,
  title: string,
): { pre: string; strong: string; post: string } {
  const at = text.toLocaleLowerCase().indexOf(title.toLocaleLowerCase());
  if (title.length === 0 || at === -1) return { pre: '', strong: title, post: `: ${text}` };
  return {
    pre: text.slice(0, at),
    strong: text.slice(at, at + title.length),
    post: text.slice(at + title.length),
  };
}
