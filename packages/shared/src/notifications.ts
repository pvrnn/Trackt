import { z } from 'zod';
import { UserSummarySchema } from './friends.js';
import { MediaKindSchema } from './media.js';
import { NewsTopicSchema } from './news.js';

/**
 * The bell's panel (docs/design: every web nav, and mobile Home). Three kinds
 * and no more: news on a title you track, friends, and imports. Each one is
 * derived on read from rows the instance already keeps (friendship,
 * import_run, the catalog's news), so the only thing stored is which ids the
 * viewer has read.
 */

export const NOTIFICATION_TYPES = ['news', 'friend', 'import'] as const;
export const NotificationTypeSchema = z.enum(NOTIFICATION_TYPES);
export type NotificationType = z.infer<typeof NotificationTypeSchema>;

const NotificationBaseSchema = z.object({
  /** Stable per subject (`friend-request:<userId>`, `import:<runId>`…), so read state sticks. */
  id: z.string().min(1).max(100),
  at: z.iso.datetime(),
  read: z.boolean(),
});

export const FriendRequestNotificationSchema = NotificationBaseSchema.extend({
  kind: z.literal('friend_request'),
  user: UserSummarySchema,
  titlesInCommon: z.number().int().nonnegative(),
  /** Accepted from here or elsewhere; the row stays, settled, as `✓ FRIENDS NOW`. */
  accepted: z.boolean(),
});

export const FriendAcceptedNotificationSchema = NotificationBaseSchema.extend({
  kind: z.literal('friend_accepted'),
  user: UserSummarySchema,
});

export const ImportDoneNotificationSchema = NotificationBaseSchema.extend({
  kind: z.literal('import_done'),
  source: z.string(),
  sourceLabel: z.string(),
  matched: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  /** This source's rows still waiting in `import_match`. */
  waiting: z.number().int().nonnegative(),
});

export const ImportFailedNotificationSchema = NotificationBaseSchema.extend({
  kind: z.literal('import_failed'),
  source: z.string(),
  sourceLabel: z.string(),
  errorKind: z.string().nullable(),
});

export const NewsNotificationSchema = NotificationBaseSchema.extend({
  kind: z.literal('news'),
  article: z.object({
    slug: z.string(),
    title: z.string(),
    topic: NewsTopicSchema,
    coverUrl: z.string().nullable(),
  }),
  /** The tracked work the story is about. */
  media: z.object({
    id: z.uuid(),
    slug: z.string(),
    title: z.string(),
    kind: MediaKindSchema,
    coverUrl: z.string().nullable(),
  }),
});

export const NotificationSchema = z.discriminatedUnion('kind', [
  FriendRequestNotificationSchema,
  FriendAcceptedNotificationSchema,
  ImportDoneNotificationSchema,
  ImportFailedNotificationSchema,
  NewsNotificationSchema,
]);
export type Notification = z.infer<typeof NotificationSchema>;
export type NotificationKind = Notification['kind'];

export const NotificationListSchema = z.object({
  /** Newest first. */
  notifications: z.array(NotificationSchema),
  unread: z.number().int().nonnegative(),
});
export type NotificationList = z.infer<typeof NotificationListSchema>;

export const MarkNotificationsReadBodySchema = z.object({
  ids: z.array(z.string().min(1).max(100)).min(1).max(100),
});
export type MarkNotificationsReadBody = z.infer<typeof MarkNotificationsReadBodySchema>;

export const NOTIFICATION_TYPE_BY_KIND: Record<NotificationKind, NotificationType> = {
  friend_request: 'friend',
  friend_accepted: 'friend',
  import_done: 'import',
  import_failed: 'import',
  news: 'news',
};

/** How far back the panel reaches. A pending friend request is shown whatever its age. */
export const NOTIFICATION_WINDOW_DAYS = 30;
export const NOTIFICATION_LIMIT = 50;
