import { pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './auth.js';

/**
 * Which notifications a user has read. The notifications themselves are
 * derived on read (see `@trackt/shared` notifications.ts), so this is the one
 * thing about them that has to be stored. `notification_id` is the derived
 * id, e.g. `import:<runId>`.
 */
export const notificationRead = pgTable(
  'notification_read',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    notificationId: text('notification_id').notNull(),
    readAt: timestamp('read_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.notificationId] })],
);
